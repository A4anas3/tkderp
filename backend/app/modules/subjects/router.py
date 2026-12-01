import uuid
import random
import re
import json
import logging
from typing import Optional, Any, Dict
from decimal import Decimal
from datetime import date, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_, and_, desc, case

from app.core.cache import TTL_LONG, TTL_MEDIUM, cache_get, cache_set, invalidate_subject_cache, make_cache_key, user_scope
from app.database.session import get_db
from app.core.dependencies import require_staff, require_admin
from app.database.models import Subject, User, Teacher, Batch, AuditLog
from app.modules.admissions.models import Admission, AdmissionItem
from app.modules.students.models import Student
from app.common.active_student import today_kolkata, active_student_subject_filter
from app.common.active_lines import compute_days_remaining_for_periods
from app.common.teacher_scope import (
    is_teacher_user,
    resolve_teacher_for_user,
    active_teacher_student_item_filter,
)
from app.modules.reports.ledger_queries import get_item_allocated_collected_map
from app.common.calculations import evaluate_student_rolling_cycle
from app.modules.subjects.schemas import SubjectCreate, SubjectUpdate, SubjectResponse
from app.common.pagination import PaginationParams, PageResponse

router = APIRouter(prefix="/api/subjects", tags=["Subjects"])
logger = logging.getLogger("app.subjects")


def _serialize_subject_for_user(subject: Subject, teacher_mode: bool) -> SubjectResponse:
    """Serialize a Subject ORM row, stripping fee/discount fields for teacher-role callers."""
    resp = SubjectResponse.model_validate(subject)
    if teacher_mode:
        return resp.model_copy(update={"default_fee": None, "default_discount_percentage": None})
    return resp


@router.get("", response_model=PageResponse[SubjectResponse])
async def list_subjects(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    search: Optional[str] = None,
    status_filter: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_staff)
):
    teacher_mode = is_teacher_user(current_user)
    cache_key = make_cache_key(
        "subjects", "list", user_scope(current_user),
        page=page, page_size=page_size, search=search, status_filter=status_filter,
    )
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached

    query = select(Subject)
    count_query = select(func.count(Subject.id))

    if search:
        search_pattern = f"%{search.strip()}%"
        filter_clause = or_(
            Subject.name.ilike(search_pattern),
            Subject.subject_code.ilike(search_pattern),
            Subject.class_category.ilike(search_pattern),
            Subject.teacher_name_snapshot.ilike(search_pattern),
            Subject.hall_number.ilike(search_pattern)
        )
        query = query.where(filter_clause)
        count_query = count_query.where(filter_clause)

    if status_filter:
        query = query.where(Subject.status == status_filter)
        count_query = count_query.where(Subject.status == status_filter)

    if teacher_mode:
        teacher = await resolve_teacher_for_user(db, current_user)
        if not teacher:
            resp = PageResponse.create(items=[], total=0, params=PaginationParams(page=page, page_size=page_size))
            await cache_set(cache_key, resp, ttl=TTL_LONG, model=PageResponse[SubjectResponse])
            return resp
        query = query.where(Subject.teacher_id == teacher.id)
        count_query = count_query.where(Subject.teacher_id == teacher.id)

    total_result = await db.execute(count_query)
    total = total_result.scalar_one()

    offset = (page - 1) * page_size
    query = query.order_by(Subject.name.asc()).offset(offset).limit(page_size)
    items_result = await db.execute(query)
    items = [_serialize_subject_for_user(s, teacher_mode) for s in items_result.scalars().all()]

    resp = PageResponse.create(items=items, total=total, params=PaginationParams(page=page, page_size=page_size))
    await cache_set(cache_key, resp, ttl=TTL_LONG, model=PageResponse[SubjectResponse])
    return resp

@router.get("/all", response_model=list[SubjectResponse])
async def get_all_active_subjects(
    all_institute: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_staff)
):
    teacher_mode = is_teacher_user(current_user)
    cache_key = make_cache_key("subjects", "all", user_scope(current_user), all_institute=all_institute)
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached
    query = select(Subject).where(Subject.status == "ACTIVE")
    if teacher_mode:
        teacher = await resolve_teacher_for_user(db, current_user)
        if not teacher:
            await cache_set(cache_key, [], ttl=TTL_LONG, model=list[SubjectResponse])
            return []
        query = query.where(Subject.teacher_id == teacher.id)

    result = await db.execute(query.order_by(Subject.name.asc()))
    items = [_serialize_subject_for_user(s, teacher_mode) for s in result.scalars().all()]
    await cache_set(cache_key, items, ttl=TTL_LONG, model=list[SubjectResponse])
    return items

async def generate_unique_subject_code(name: str, db: AsyncSession) -> str:
    """
    Generate an internal unique subject code from the first 4 characters
    of the subject name + random digits (e.g. MATH-4821 or CHEM-7193).
    """
    clean = re.sub(r"[^A-Za-z0-9]", "", name).upper()
    prefix = clean[:4] if len(clean) >= 4 else (clean + "SUBJ")[:4]

    for _ in range(100):
        rand_num = random.randint(1000, 9999)
        candidate = f"{prefix}-{rand_num}"
        existing = await db.execute(select(Subject).where(Subject.subject_code == candidate))
        if not existing.scalar_one_or_none():
            return candidate

    return f"{prefix}-{uuid.uuid4().hex[:6].upper()}"

@router.post("", response_model=SubjectResponse, status_code=status.HTTP_201_CREATED)
async def create_subject(
    payload: SubjectCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    req_code = payload.subject_code or payload.code
    if req_code and req_code.strip():
        code = req_code.strip().upper()
        existing = await db.execute(select(Subject).where(Subject.subject_code == code))
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Subject code already exists")
    else:
        code = await generate_unique_subject_code(payload.name, db)

    teacher_name = payload.teacher_name_snapshot
    teacher_id = payload.teacher_id
    if teacher_id:
        t_res = await db.execute(select(Teacher).where(Teacher.id == teacher_id))
        t = t_res.scalar_one_or_none()
        if not t:
            raise HTTPException(status_code=400, detail="Teacher not found")
        if t.status != "ACTIVE":
            raise HTTPException(status_code=400, detail="Cannot assign an inactive teacher to a subject")
        teacher_name = t.name
    elif payload.teacher_name_snapshot or payload.teacher_name or payload.teacher:
        req_name = payload.teacher_name_snapshot or payload.teacher_name or payload.teacher
        t_res = await db.execute(select(Teacher).where(Teacher.name == req_name))
        t = t_res.scalar_one_or_none()
        if t:
            teacher_id = t.id
            teacher_name = t.name
        else:
            teacher_name = req_name
    else:
        # Auto-assign active teacher so subject always has an assigned faculty
        t_res = await db.execute(select(Teacher).where(Teacher.status == "ACTIVE").limit(1))
        t = t_res.scalar_one_or_none()
        if t:
            teacher_id = t.id
            teacher_name = t.name

    subject = Subject(
        subject_code=code,
        name=payload.name,
        description=payload.description,
        default_fee=payload.default_fee,
        teacher_id=teacher_id,
        teacher_name_snapshot=teacher_name,
        hall_number=payload.hall_number or "Main Hall",
        schedule=payload.schedule or payload.timing,
        class_category=payload.class_category or "General",
        default_discount_percentage=payload.default_discount_percentage if payload.default_discount_percentage is not None else Decimal("10.00"),
        status=payload.status
    )
    db.add(subject)
    await db.commit()
    await db.refresh(subject)
    resp = SubjectResponse.model_validate(subject)
    try:
        db.add(
            AuditLog(
                user_id=current_user.id,
                action="SUBJECT_CREATED",
                entity_type="SUBJECT",
                entity_id=subject.id,
                details=json.dumps({
                    "subject_code": subject.subject_code,
                    "name": subject.name,
                    "teacher_id": str(subject.teacher_id) if subject.teacher_id else None,
                    "teacher_name_snapshot": subject.teacher_name_snapshot,
                }),
            )
        )
        await db.commit()
    except Exception:
        logger.exception("Failed to write audit log for SUBJECT_CREATED")
        try:
            await db.rollback()
        except Exception:
            logger.exception("Failed to rollback session after SUBJECT_CREATED audit failure")
    await invalidate_subject_cache()
    return resp

@router.get("/{subject_id}/roster")
async def get_subject_roster(
    subject_id: str,
    page: int = Query(1, ge=1),
    page_size: int = Query(15, ge=1, le=100),
    search: Optional[str] = Query(None),
    status_filter: Optional[str] = Query("ALL"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_staff)
):
    cache_key = make_cache_key(
        "subjects", "roster", subject_id, user_scope(current_user),
        page=page, page_size=page_size, search=search, status_filter=status_filter,
    )
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached
    today = today_kolkata()
    is_green_card = subject_id.upper() in ("GREEN-CARD", "GREEN-CARD-ALL-ACCESS", "GREEN_CARD")
    teacher_mode = is_teacher_user(current_user)

    if is_green_card:
        if teacher_mode:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: you are not assigned to this subject",
            )
        base_filter = and_(AdmissionItem.item_type == "GREEN_CARD", Admission.status != "CANCELLED")
    else:
        try:
            s_uuid = uuid.UUID(subject_id)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid subject ID")
        if teacher_mode:
            subj = (await db.execute(select(Subject).where(Subject.id == s_uuid))).scalar_one_or_none()
            if not subj:
                raise HTTPException(status_code=404, detail="Subject not found")
            teacher = await resolve_teacher_for_user(db, current_user)
            if not teacher or subj.teacher_id != teacher.id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Access denied: you are not assigned to this subject",
                )
        base_filter = and_(AdmissionItem.subject_id == s_uuid, Admission.status != "CANCELLED")

    if teacher_mode:
        base_filter = and_(base_filter, Student.status == "ACTIVE", active_teacher_student_item_filter(today))

    active_cond = active_student_subject_filter(AdmissionItem, Admission, today)
    end_col = func.coalesce(AdmissionItem.valid_to, Admission.valid_to, Admission.admission_date + 30)
    start_col = func.coalesce(AdmissionItem.valid_from, Admission.valid_from, Admission.admission_date)

    # 1. Cohort metrics
    metrics_stmt = (
        select(
            func.count(AdmissionItem.id),
            func.count(case((active_cond, 1), else_=None)),
            func.count(case((and_(Admission.status == "ACTIVE", or_(AdmissionItem.valid_to < today, AdmissionItem.status == "EXPIRED")), 1), else_=None)),
            func.count(case((or_(Admission.status.in_(["CANCELLED", "REVOKED"]), AdmissionItem.status.in_(["CANCELLED", "REVOKED", "DISCONTINUED"])), 1), else_=None)),
            func.count(func.distinct(Admission.student_id))
        )
        .join(Admission, AdmissionItem.admission_id == Admission.id)
        .join(Student, Admission.student_id == Student.id)
        .where(base_filter)
    )
    m_row = (await db.execute(metrics_stmt)).one()
    total_enr, active_enr, inactive_enr, cancelled_enr, uniq_stu = m_row

    # 2. Base query
    q_items = (
        select(AdmissionItem, Admission, Student, Batch)
        .join(Admission, AdmissionItem.admission_id == Admission.id)
        .join(Student, Admission.student_id == Student.id)
        .outerjoin(Batch, AdmissionItem.batch_id == Batch.id)
        .where(base_filter)
    )
    q_count = (
        select(func.count(AdmissionItem.id))
        .join(Admission, AdmissionItem.admission_id == Admission.id)
        .join(Student, Admission.student_id == Student.id)
        .outerjoin(Batch, AdmissionItem.batch_id == Batch.id)
        .where(base_filter)
    )

    if status_filter == "ACTIVE":
        q_items = q_items.where(active_cond)
        q_count = q_count.where(active_cond)
    elif status_filter in ("INACTIVE", "EXPIRED"):
        status_cond = and_(Admission.status == "ACTIVE", end_col < today)
        q_items = q_items.where(status_cond)
        q_count = q_count.where(status_cond)
    elif status_filter in ("CANCELLED", "REVOKED"):
        status_cond = Admission.status.in_(["CANCELLED", "REVOKED"])
        q_items = q_items.where(status_cond)
        q_count = q_count.where(status_cond)

    if search and search.strip():
        pat = f"%{search.strip()}%"
        if teacher_mode:
            search_clause = or_(
                Student.name.ilike(pat),
                AdmissionItem.teacher_name_snapshot.ilike(pat),
            )
        else:
            search_clause = or_(
                Student.name.ilike(pat),
                Student.student_code.ilike(pat),
                Student.mobile.ilike(pat),
                AdmissionItem.teacher_name_snapshot.ilike(pat),
                Admission.admission_number.ilike(pat),
            )
        q_items = q_items.where(search_clause)
        q_count = q_count.where(search_clause)

    total_filtered = (await db.execute(q_count)).scalar() or 0
    total_pages = max(1, (total_filtered + page_size - 1) // page_size) if total_filtered > 0 else 1

    offset = (page - 1) * page_size
    q_items = q_items.order_by(start_col.desc(), desc(AdmissionItem.created_at)).offset(offset).limit(page_size)
    rows = (await db.execute(q_items)).all()

    item_ids = [itm.id for itm, adm, stu, bch in rows]
    collected_map = {} if teacher_mode else await get_item_allocated_collected_map(db, item_ids)

    # Preload all active validity periods per student for this subject so multi-cycle
    # remaining days exclude any gap days between disjoint cycles.
    stu_ids = list({stu.id for _, _, stu, _ in rows})
    active_periods_by_student: Dict[uuid.UUID, list] = {}
    if stu_ids:
        subj_cond = (
            AdmissionItem.item_type == "GREEN_CARD"
            if is_green_card
            else AdmissionItem.subject_id == s_uuid
        )
        active_periods_stmt = (
            select(AdmissionItem, Admission)
            .join(Admission, AdmissionItem.admission_id == Admission.id)
            .where(
                Admission.student_id.in_(stu_ids),
                subj_cond,
                Admission.status == "ACTIVE",
                func.coalesce(Admission.access_status, "ACTIVE") == "ACTIVE",
                func.coalesce(Admission.document_status, "VALID") == "VALID",
                AdmissionItem.status == "ACTIVE",
                func.coalesce(AdmissionItem.access_status, "ACTIVE") == "ACTIVE",
                end_col >= today,
            )
            .order_by(start_col.asc(), AdmissionItem.created_at.asc())
        )
        ap_rows = (await db.execute(active_periods_stmt)).all()
        for ap_itm, ap_adm in ap_rows:
            p_from = ap_itm.valid_from or ap_adm.valid_from or ap_adm.admission_date
            p_to = ap_itm.valid_to or ap_adm.valid_to or (p_from + timedelta(days=30))
            active_periods_by_student.setdefault(ap_adm.student_id, []).append((p_from, p_to))

    items = []
    for itm, adm, stu, bch in rows:
        itm_coll = collected_map.get(itm.id, Decimal("0.00"))
        is_line_cancelled = (
            adm.status in ("CANCELLED", "REVOKED", "DISCONTINUED")
            or getattr(adm, "document_status", "VALID") == "VOID"
            or getattr(itm, "status", "ACTIVE") in ("CANCELLED", "REVOKED", "DISCONTINUED")
            or getattr(itm, "access_status", "ACTIVE") in ("CANCELLED", "REVOKED", "DISCONTINUED")
        )
        c_info = evaluate_student_rolling_cycle(
            valid_from=itm.valid_from,
            valid_to=itm.valid_to,
            admission_date=adm.admission_date,
            balance_due=Decimal("0.00") if teacher_mode else itm.balance_due,
            net_price=Decimal("0.00") if teacher_mode else itm.net_price,
            amount_collected=Decimal("0.00") if teacher_mode else itm_coll,
            is_cancelled=is_line_cancelled,
        )
        row_end = itm.valid_to or adm.valid_to or ((itm.valid_from or adm.valid_from or adm.admission_date) + timedelta(days=30))
        stu_periods = active_periods_by_student.get(stu.id, [])
        if not is_line_cancelled and row_end >= today and len(stu_periods) > 1:
            multi_days = compute_days_remaining_for_periods(stu_periods, today)
            c_info["validity_periods"] = [
                {
                    "valid_from": pf.isoformat() if pf else None,
                    "valid_to": pt.isoformat() if pt else None,
                }
                for pf, pt in stu_periods
            ]
            if multi_days is not None:
                c_info["days_remaining"] = multi_days
                if multi_days <= 5:
                    c_info["cycle_status"] = "DUE_SOON"
                    c_info["status_label"] = "Expiring Soon"
                    c_info["badge_variant"] = "warning"
                else:
                    c_info["cycle_status"] = "ACTIVE"
                    c_info["status_label"] = "Active"
                    c_info["badge_variant"] = "success"
                c_info["status_subtext"] = f"{multi_days}d remaining across {len(stu_periods)} cycles"
        if teacher_mode:
            c_info["payment_status"] = "HIDDEN"
            items.append({
                "item_id": str(itm.id),
                "admission_date": str(adm.admission_date),
                "student_name": stu.name,
                "father_name": stu.father_name or "",
                "photo_url": stu.photo_url,
                "batch_id": str(bch.id) if bch else None,
                "batch_name": bch.name if bch else (itm.item_name_snapshot or "Direct Subject"),
                "teacher_id": str(itm.teacher_id) if itm.teacher_id else (str(bch.teacher_id) if bch and bch.teacher_id else None),
                "teacher_name": itm.teacher_name_snapshot or (bch.teacher_name_snapshot if bch else "Faculty"),
                "hall_number": itm.hall_number_snapshot or (bch.hall_number if bch else "Main"),
                **c_info
            })
        else:
            items.append({
                "item_id": str(itm.id),
                "admission_id": str(adm.id),
                "admission_number": adm.admission_number,
                "admission_date": str(adm.admission_date),
                "student_id": str(stu.id),
                "student_code": stu.student_code,
                "student_name": stu.name,
                "mobile": stu.mobile or "",
                "father_name": stu.father_name or "",
                "photo_url": stu.photo_url,
                "batch_id": str(bch.id) if bch else None,
                "batch_name": bch.name if bch else (itm.item_name_snapshot or "Direct Subject"),
                "teacher_id": str(itm.teacher_id) if itm.teacher_id else (str(bch.teacher_id) if bch and bch.teacher_id else None),
                "teacher_name": itm.teacher_name_snapshot or (bch.teacher_name_snapshot if bch else "Faculty"),
                "hall_number": itm.hall_number_snapshot or (bch.hall_number if bch else "Main"),
                **c_info
            })

    resp = {
        "items": items,
        "total": total_filtered,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "metrics": {
            "total_enrollments": total_enr or 0,
            "active_enrollments": active_enr or 0,
            "inactive_enrollments": inactive_enr or 0,
            "cancelled_enrollments": cancelled_enr or 0,
            "unique_students_count": uniq_stu or 0
        }
    }
    await cache_set(cache_key, resp, ttl=TTL_MEDIUM)
    return resp

@router.get("/{subject_id}", response_model=SubjectResponse)
async def get_subject(
    subject_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_staff)
):
    teacher_mode = is_teacher_user(current_user)
    cache_key = make_cache_key("subjects", "detail", subject_id, user_scope(current_user))
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached
    res = await db.execute(select(Subject).where(Subject.id == subject_id))
    subject = res.scalar_one_or_none()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found")
    if teacher_mode:
        teacher = await resolve_teacher_for_user(db, current_user)
        if not teacher or subject.teacher_id != teacher.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: you are not assigned to this subject",
            )
    resp = _serialize_subject_for_user(subject, teacher_mode)
    await cache_set(cache_key, resp, ttl=TTL_LONG, model=SubjectResponse)
    return resp

@router.put("/{subject_id}", response_model=SubjectResponse)
async def update_subject(
    subject_id: uuid.UUID,
    payload: SubjectUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    res = await db.execute(select(Subject).where(Subject.id == subject_id))
    subject = res.scalar_one_or_none()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found")

    update_data = payload.model_dump(exclude_unset=True)
    if "code" in update_data and "subject_code" not in update_data:
        update_data["subject_code"] = update_data.pop("code")
    elif "code" in update_data:
        update_data.pop("code")

    if "timing" in update_data and "schedule" not in update_data:
        update_data["schedule"] = update_data.pop("timing")
    elif "timing" in update_data:
        update_data.pop("timing")

    if "teacher" in update_data and "teacher_name_snapshot" not in update_data:
        update_data["teacher_name_snapshot"] = update_data.pop("teacher")
    elif "teacher" in update_data:
        update_data.pop("teacher")

    if "teacher_name" in update_data and "teacher_name_snapshot" not in update_data:
        update_data["teacher_name_snapshot"] = update_data.pop("teacher_name")
    elif "teacher_name" in update_data:
        update_data.pop("teacher_name")

    old_values = {
        field: getattr(subject, field, None)
        for field in set(update_data.keys()) | {"teacher_name_snapshot"}
    }

    if "teacher_id" in update_data:
        if update_data["teacher_id"]:
            t_res = await db.execute(select(Teacher).where(Teacher.id == update_data["teacher_id"]))
            t = t_res.scalar_one_or_none()
            if not t:
                raise HTTPException(status_code=400, detail="Teacher not found")
            if t.id != subject.teacher_id and t.status != "ACTIVE":
                raise HTTPException(status_code=400, detail="Cannot assign an inactive teacher to a subject")
            subject.teacher_name_snapshot = t.name
        else:
            subject.teacher_name_snapshot = None

    for field, val in update_data.items():
        setattr(subject, field, val)

    changed_fields = {}
    for field, old_val in old_values.items():
        new_val = getattr(subject, field, None)
        if old_val != new_val:
            changed_fields[field] = {
                "old": str(old_val) if old_val is not None else None,
                "new": str(new_val) if new_val is not None else None,
            }

    await db.commit()
    await db.refresh(subject)
    resp = SubjectResponse.model_validate(subject)
    subject_id_val = subject.id
    subject_code_val = subject.subject_code
    try:
        db.add(
            AuditLog(
                user_id=current_user.id,
                action="SUBJECT_UPDATED",
                entity_type="SUBJECT",
                entity_id=subject_id_val,
                details=json.dumps({
                    "subject_id": str(subject_id_val),
                    "subject_code": subject_code_val,
                    "changed_fields": changed_fields,
                }),
            )
        )
        await db.commit()
    except Exception:
        logger.exception("Failed to write audit log for SUBJECT_UPDATED")
        try:
            await db.rollback()
        except Exception:
            logger.exception("Failed to rollback session after SUBJECT_UPDATED audit failure")
    await invalidate_subject_cache()
    return resp
