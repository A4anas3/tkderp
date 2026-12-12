import uuid
import re
import json
import calendar
import logging
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional, Union
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_, desc
from sqlalchemy.orm import selectinload

from app.core.cache import (
    TTL_LONG,
    TTL_MEDIUM,
    cache_get,
    cache_set,
    invalidate_expense_and_salary_cache,
    make_cache_key,
)
from app.database.session import get_db
from app.core.dependencies import require_staff, require_cashier_or_admin, require_admin
from app.database.models import ExpenseCategory, Expense, SalaryRecord, User, AuditLog, Teacher, TeacherAttendance
from app.modules.expenses.schemas import (
    ExpenseCategoryCreate, ExpenseCategoryResponse,
    ExpenseCreate, ExpenseUpdate, ExpenseResponse, ExpensePageResponse,
    SalaryRecordCreate, SalaryRecordUpdate, SalaryRecordResponse, SalaryPageResponse, PaySalaryRequest,
    SalaryFilterStaffOption, SalaryFilterOptionsResponse, SalarySlipResponse,
    resolve_paid_leave_split,
)
from app.common.pagination import PaginationParams, PageResponse

router = APIRouter(prefix="/api/expenses", tags=["Expenses & Salaries"])
logger = logging.getLogger("app.expenses")

# --- Categories ---
@router.get("/categories", response_model=Union[PageResponse[ExpenseCategoryResponse], list[ExpenseCategoryResponse]])
async def list_expense_categories(
    page: Optional[int] = Query(None, ge=1),
    page_size: Optional[int] = Query(None, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    if page is not None:
        ps = page_size or 50
        cache_key = make_cache_key("expenses", "categories", page=page, page_size=ps)
        hit, cached = await cache_get(cache_key)
        if hit:
            return cached
        total = (await db.execute(select(func.count(ExpenseCategory.id)))).scalar_one()
        result = await db.execute(
            select(ExpenseCategory)
            .order_by(ExpenseCategory.name.asc())
            .offset((page - 1) * ps)
            .limit(ps)
        )
        items = result.scalars().all()
        resp = PageResponse.create(items=items, total=total, params=PaginationParams(page=page, page_size=ps))
        await cache_set(cache_key, resp, ttl=TTL_LONG, model=PageResponse[ExpenseCategoryResponse])
        return resp

    cache_key = "erp:expenses:categories"
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached
    result = await db.execute(select(ExpenseCategory).order_by(ExpenseCategory.name.asc()))
    items = result.scalars().all()
    await cache_set(cache_key, items, ttl=TTL_LONG, model=list[ExpenseCategoryResponse])
    return items

@router.post("/categories", response_model=ExpenseCategoryResponse, status_code=status.HTTP_201_CREATED)
async def create_expense_category(
    payload: ExpenseCategoryCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    existing = await db.execute(select(ExpenseCategory).where(ExpenseCategory.name.ilike(payload.name.strip())))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Category with this name already exists")

    cat = ExpenseCategory(
        name=payload.name.strip(),
        description=payload.description,
        is_active=payload.is_active
    )
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    resp = ExpenseCategoryResponse.model_validate(cat)
    cat_id_val = cat.id
    cat_name_val = cat.name
    try:
        db.add(
            AuditLog(
                user_id=current_user.id,
                action="EXPENSE_CATEGORY_CREATED",
                entity_type="EXPENSE_CATEGORY",
                entity_id=cat_id_val,
                details=json.dumps({
                    "category_id": str(cat_id_val),
                    "name": cat_name_val,
                }),
            )
        )
        await db.commit()
    except Exception:
        logger.exception("Failed to write audit log for EXPENSE_CATEGORY_CREATED")
        try:
            await db.rollback()
        except Exception:
            logger.exception("Failed to rollback session after EXPENSE_CATEGORY_CREATED audit failure")
    await invalidate_expense_and_salary_cache()
    return resp

# --- Daily Expenses ---
@router.get("", response_model=ExpensePageResponse)
async def list_expenses(
    page: int = Query(1, ge=1),
    page_size: int = Query(15, ge=1, le=100),
    search: Optional[str] = None,
    category_id: Optional[uuid.UUID] = None,
    payment_mode: Optional[str] = None,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    cache_key = make_cache_key(
        "expenses", "list",
        page=page, page_size=page_size, search=search,
        category_id=category_id, payment_mode=payment_mode,
        from_date=from_date, to_date=to_date,
    )
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached
    conditions = [Expense.is_deleted.is_(False)]

    if search and search.strip():
        search_pattern = f"%{search.strip()}%"
        conditions.append(
            or_(
                Expense.title.ilike(search_pattern),
                Expense.transaction_reference.ilike(search_pattern)
            )
        )

    if category_id:
        conditions.append(Expense.category_id == category_id)

    if payment_mode and payment_mode.strip() and payment_mode.strip().upper() != "ALL":
        mode_val = payment_mode.strip().upper()
        conditions.append(func.upper(Expense.payment_mode) == mode_val)

    if from_date:
        conditions.append(Expense.expense_date >= from_date)

    if to_date:
        conditions.append(Expense.expense_date <= to_date)

    total_result = await db.execute(select(func.count(Expense.id)).where(*conditions))
    total = total_result.scalar_one()

    sum_result = await db.execute(
        select(func.coalesce(func.sum(Expense.amount), Decimal("0.00"))).where(*conditions)
    )
    total_amount = sum_result.scalar_one()

    offset = (page - 1) * page_size
    query = (
        select(Expense)
        .options(selectinload(Expense.category))
        .where(*conditions)
        .order_by(desc(Expense.expense_date), desc(Expense.created_at))
        .offset(offset)
        .limit(page_size)
    )
    items_result = await db.execute(query)
    expenses = items_result.scalars().all()

    response_items = [
        ExpenseResponse(
            id=exp.id,
            category_id=exp.category_id,
            category_name=exp.category.name if exp.category else None,
            title=exp.title,
            amount=exp.amount,
            expense_date=exp.expense_date,
            payment_mode=exp.payment_mode,
            transaction_reference=exp.transaction_reference,
            notes=exp.notes,
            added_by=exp.added_by
        )
        for exp in expenses
    ]

    total_pages = (total + page_size - 1) // page_size if total > 0 else 0
    resp = ExpensePageResponse(
        items=response_items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
        total_amount=total_amount,
    )
    await cache_set(cache_key, resp, ttl=TTL_MEDIUM, model=ExpensePageResponse)
    return resp

@router.post("", response_model=ExpenseResponse, status_code=status.HTTP_201_CREATED)
async def create_expense(
    payload: ExpenseCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    # Verify category
    c_res = await db.execute(select(ExpenseCategory).where(ExpenseCategory.id == payload.category_id))
    cat = c_res.scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=404, detail="Expense category not found")

    expense = Expense(
        category_id=payload.category_id,
        title=payload.title,
        amount=payload.amount,
        expense_date=payload.expense_date,
        payment_mode=payload.payment_mode,
        transaction_reference=payload.transaction_reference,
        notes=payload.notes,
        added_by=current_user.id
    )
    db.add(expense)
    await db.flush()

    audit = AuditLog(
        user_id=current_user.id,
        action="EXPENSE_CREATED",
        entity_type="EXPENSE",
        entity_id=expense.id,
        details=json.dumps({
            "title": expense.title,
            "category": cat.name,
            "amount": float(expense.amount),
            "expense_date": str(expense.expense_date),
            "payment_mode": expense.payment_mode,
            "transaction_reference": expense.transaction_reference,
            "notes": expense.notes
        })
    )
    db.add(audit)
    await db.commit()
    await db.refresh(expense)
    await invalidate_expense_and_salary_cache()

    return ExpenseResponse(
        id=expense.id,
        category_id=expense.category_id,
        category_name=cat.name,
        title=expense.title,
        amount=expense.amount,
        expense_date=expense.expense_date,
        payment_mode=expense.payment_mode,
        transaction_reference=expense.transaction_reference,
        notes=expense.notes,
        added_by=expense.added_by
    )


VALID_EXPENSE_PAYMENT_MODES = {"CASH", "UPI", "BANK_TRANSFER", "CARD", "OTHER"}


@router.patch("/{expense_id}", response_model=ExpenseResponse)
async def update_expense(
    expense_id: uuid.UUID,
    payload: ExpenseUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin),
):
    if not payload.edit_reason or not payload.edit_reason.strip():
        raise HTTPException(status_code=400, detail="edit_reason is required")
    clean_reason = payload.edit_reason.strip()

    res = await db.execute(
        select(Expense)
        .options(selectinload(Expense.category))
        .where(Expense.id == expense_id, Expense.is_deleted.is_(False))
    )
    expense = res.scalar_one_or_none()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")

    provided = payload.model_fields_set
    changes: dict[str, dict] = {}
    category_name = expense.category.name if expense.category else None

    if "category_id" in provided:
        if payload.category_id is None:
            raise HTTPException(status_code=400, detail="category_id cannot be null")
        c_res = await db.execute(
            select(ExpenseCategory).where(ExpenseCategory.id == payload.category_id)
        )
        new_cat = c_res.scalar_one_or_none()
        if not new_cat:
            raise HTTPException(status_code=404, detail="Expense category not found")
        if payload.category_id != expense.category_id:
            changes["category_id"] = {
                "old": str(expense.category_id),
                "new": str(payload.category_id),
            }
            changes["category_name"] = {
                "old": category_name,
                "new": new_cat.name,
            }
            expense.category_id = payload.category_id
            expense.category = new_cat
            category_name = new_cat.name

    if "title" in provided:
        if payload.title is None or len(payload.title.strip()) < 2 or len(payload.title.strip()) > 200:
            raise HTTPException(status_code=400, detail="Title must be between 2 and 200 characters")
        clean_title = payload.title.strip()
        if clean_title != expense.title:
            changes["title"] = {"old": expense.title, "new": clean_title}
            expense.title = clean_title

    if "amount" in provided:
        if payload.amount is None or payload.amount <= Decimal("0"):
            raise HTTPException(status_code=400, detail="Amount must be greater than 0")
        old_amt = Decimal(str(expense.amount)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        new_amt = Decimal(str(payload.amount)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if new_amt != old_amt:
            changes["amount"] = {"old": float(old_amt), "new": float(new_amt)}
            expense.amount = new_amt

    if "expense_date" in provided:
        if payload.expense_date is None:
            raise HTTPException(status_code=400, detail="expense_date cannot be null")
        if payload.expense_date != expense.expense_date:
            changes["expense_date"] = {
                "old": str(expense.expense_date),
                "new": str(payload.expense_date),
            }
            expense.expense_date = payload.expense_date

    if "payment_mode" in provided:
        if payload.payment_mode is None:
            raise HTTPException(status_code=400, detail="payment_mode cannot be null")
        clean_mode = payload.payment_mode.strip().upper()
        if clean_mode not in VALID_EXPENSE_PAYMENT_MODES:
            raise HTTPException(
                status_code=400,
                detail="Invalid payment_mode. Must be one of CASH, UPI, BANK_TRANSFER, CARD, OTHER",
            )
        if clean_mode != expense.payment_mode:
            changes["payment_mode"] = {"old": expense.payment_mode, "new": clean_mode}
            expense.payment_mode = clean_mode

    if "transaction_reference" in provided:
        clean_ref = (
            payload.transaction_reference.strip()
            if isinstance(payload.transaction_reference, str)
            else None
        )
        if clean_ref == "":
            clean_ref = None
        if clean_ref is not None and len(clean_ref) > 100:
            raise HTTPException(status_code=400, detail="transaction_reference cannot exceed 100 characters")
        if clean_ref != expense.transaction_reference:
            changes["transaction_reference"] = {
                "old": expense.transaction_reference,
                "new": clean_ref,
            }
            expense.transaction_reference = clean_ref

    if "notes" in provided:
        clean_notes = payload.notes.strip() if isinstance(payload.notes, str) else None
        if clean_notes == "":
            clean_notes = None
        if clean_notes != expense.notes:
            changes["notes"] = {"old": expense.notes, "new": clean_notes}
            expense.notes = clean_notes

    audit = AuditLog(
        user_id=current_user.id,
        action="EXPENSE_EDITED",
        entity_type="EXPENSE",
        entity_id=expense.id,
        details=json.dumps({
            "expense_id": str(expense.id),
            "title": expense.title,
            "edited_by": current_user.full_name or current_user.email,
            "edited_by_id": str(current_user.id),
            "edited_at": datetime.now(timezone.utc).isoformat(),
            "edit_reason": clean_reason,
            "changes": changes,
        }),
    )
    db.add(audit)
    await db.commit()
    await db.refresh(expense)
    await invalidate_expense_and_salary_cache()

    return ExpenseResponse(
        id=expense.id,
        category_id=expense.category_id,
        category_name=category_name,
        title=expense.title,
        amount=expense.amount,
        expense_date=expense.expense_date,
        payment_mode=expense.payment_mode,
        transaction_reference=expense.transaction_reference,
        notes=expense.notes,
        added_by=expense.added_by,
    )


@router.delete("/{expense_id}", status_code=status.HTTP_200_OK)
async def delete_expense(
    expense_id: uuid.UUID,
    reason: Optional[str] = Query(None, max_length=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin),
):
    """Soft-delete an expense while preserving a full snapshot in the audit log."""
    res = await db.execute(
        select(Expense)
        .options(selectinload(Expense.category))
        .where(Expense.id == expense_id, Expense.is_deleted.is_(False))
    )
    expense = res.scalar_one_or_none()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")

    deleted_at = datetime.now(timezone.utc)
    category_name = expense.category.name if expense.category else None
    clean_reason = reason.strip() if isinstance(reason, str) and reason.strip() else None

    expense.is_deleted = True
    expense.deleted_at = deleted_at
    expense.deleted_by = current_user.id

    details_payload = {
        "expense_id": str(expense.id),
        "title": expense.title,
        "category_id": str(expense.category_id),
        "category": category_name,
        "amount": float(expense.amount),
        "expense_date": str(expense.expense_date),
        "payment_mode": expense.payment_mode,
        "transaction_reference": expense.transaction_reference,
        "notes": expense.notes,
        "added_by": str(expense.added_by) if expense.added_by else None,
        "deleted_by": current_user.full_name or current_user.email,
        "deleted_by_id": str(current_user.id),
        "deleted_by_email": current_user.email,
        "deleted_at": deleted_at.isoformat(),
    }
    if clean_reason:
        details_payload["delete_reason"] = clean_reason

    audit = AuditLog(
        user_id=current_user.id,
        action="EXPENSE_DELETED",
        entity_type="EXPENSE",
        entity_id=expense.id,
        details=json.dumps(details_payload),
    )
    db.add(audit)
    await db.commit()
    await invalidate_expense_and_salary_cache()

    return {
        "message": "Expense deleted",
        "id": str(expense.id),
        "deleted_at": deleted_at.isoformat(),
    }

async def _get_teacher_attendance_counts(
    db: AsyncSession, teacher_id: uuid.UUID, month_year: str
) -> tuple[int, int, int]:
    """Return (absent_count, paid_leave_count, leave_count) for a teacher and month."""
    rows = (
        await db.execute(
            select(TeacherAttendance.status, func.count(TeacherAttendance.id))
            .where(
                TeacherAttendance.teacher_id == teacher_id,
                TeacherAttendance.month_year == month_year,
            )
            .group_by(TeacherAttendance.status)
        )
    ).all()
    counts = {"ABSENT": 0, "PAID_LEAVE": 0, "LEAVE": 0}
    for st, cnt in rows:
        key = (st or "ABSENT").strip().upper()
        counts[key if key in counts else "ABSENT"] += int(cnt or 0)
    return counts["ABSENT"], counts["PAID_LEAVE"], counts["LEAVE"]


def _build_salary_record_response(
    record: SalaryRecord,
    employee_id: Optional[uuid.UUID],
    abs_count: Optional[int],
    att_paid_leave_count: Optional[int],
    leave_count: Optional[int],
) -> SalaryRecordResponse:
    """Build SalaryRecordResponse with final paid-leave total and attendance/admin split."""
    final_pl, att_pl, admin_pl = resolve_paid_leave_split(
        record.paid_leave_days_count, att_paid_leave_count
    )
    return SalaryRecordResponse(
        id=record.id,
        employee_id=employee_id,
        employee_type=record.employee_type,
        employee_name_snapshot=record.employee_name_snapshot,
        month_year=record.month_year,
        salary_amount=record.salary_amount,
        due_date=record.due_date,
        paid_amount=record.paid_amount,
        status=record.status,
        payment_date=record.payment_date,
        payment_mode=record.payment_mode,
        notes=record.notes,
        absent_days_count=abs_count,
        paid_leave_days_count=final_pl,
        attendance_paid_leave_days_count=att_pl,
        admin_added_paid_leave_days_count=admin_pl,
        leave_days_count=leave_count,
        base_salary=record.base_salary,
        holidays_count=record.holidays_count or 0,
    )


# --- Salary Records ---
@router.get("/salaries/filters", response_model=SalaryFilterOptionsResponse)
async def get_salary_filter_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    cache_key = "erp:expenses:salary_filters"
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached
    teachers_res = await db.execute(select(Teacher).order_by(Teacher.name.asc()))
    all_teachers = teachers_res.scalars().all()

    staff_map: dict[str, SalaryFilterStaffOption] = {}
    seen_teacher_ids: set[uuid.UUID] = set()
    teacher_names_lower: set[str] = set()

    for t in all_teachers:
        seen_teacher_ids.add(t.id)
        norm_name = t.name.strip().lower()
        teacher_names_lower.add(norm_name)
        key = f"id:{t.id}"
        staff_map[key] = SalaryFilterStaffOption(
            key=key,
            label=f"{t.name} (Faculty)",
            employee_id=t.id,
            employee_name=t.name,
            employee_type="TEACHER",
        )

    sal_emp_res = await db.execute(
        select(
            SalaryRecord.employee_id,
            SalaryRecord.employee_name_snapshot,
            SalaryRecord.employee_type,
        )
        .where(SalaryRecord.is_deleted.is_(False))
        .distinct()
    )
    for emp_id, emp_name, emp_type in sal_emp_res.all():
        clean_name = (emp_name or "").strip()
        if not clean_name:
            continue
        if emp_id and emp_id in seen_teacher_ids:
            continue
        if emp_id is None and clean_name.lower() in teacher_names_lower:
            continue
        if emp_id:
            map_key = f"id:{emp_id}"
            seen_teacher_ids.add(emp_id)
        else:
            map_key = f"name:{clean_name.lower()}"
        if map_key not in staff_map:
            role_label = "Faculty" if emp_type == "TEACHER" else "Staff"
            staff_map[map_key] = SalaryFilterStaffOption(
                key=f"id:{emp_id}" if emp_id else f"name:{clean_name}",
                label=f"{clean_name} ({role_label})",
                employee_id=emp_id,
                employee_name=clean_name,
                employee_type=emp_type,
            )

    staff_options = sorted(staff_map.values(), key=lambda x: x.employee_name.lower())

    months_res = await db.execute(
        select(SalaryRecord.month_year)
        .where(SalaryRecord.is_deleted.is_(False))
        .distinct()
        .order_by(desc(SalaryRecord.month_year))
    )
    months = [m for m in months_res.scalars().all() if m]

    resp = SalaryFilterOptionsResponse(staff=staff_options, months=months)
    await cache_set(cache_key, resp, ttl=TTL_LONG, model=SalaryFilterOptionsResponse)
    return resp

@router.get("/salaries", response_model=SalaryPageResponse)
async def list_salary_records(
    page: int = Query(1, ge=1),
    page_size: int = Query(15, ge=1, le=100),
    month_year: Optional[str] = None,
    status_filter: Optional[str] = None,
    status: Optional[str] = None,
    employee_id: Optional[uuid.UUID] = None,
    employee_name: Optional[str] = None,
    search: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    cache_key = make_cache_key(
        "expenses", "salaries",
        page=page, page_size=page_size, month_year=month_year,
        status_filter=status_filter, status=status,
        employee_id=employee_id, employee_name=employee_name, search=search,
    )
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached
    conditions = [SalaryRecord.is_deleted.is_(False)]

    if search and search.strip():
        search_pattern = f"%{search.strip()}%"
        conditions.append(SalaryRecord.employee_name_snapshot.ilike(search_pattern))

    if month_year and month_year.strip() and month_year.strip().upper() != "ALL":
        conditions.append(SalaryRecord.month_year == month_year.strip())

    eff_status = (status_filter or status or "").strip().upper()
    if eff_status and eff_status != "ALL":
        conditions.append(func.upper(SalaryRecord.status) == eff_status)

    if employee_id:
        t_name = (await db.execute(select(Teacher.name).where(Teacher.id == employee_id))).scalar_one_or_none()
        if t_name:
            emp_clause = or_(
                SalaryRecord.employee_id == employee_id,
                SalaryRecord.employee_name_snapshot.ilike(t_name.strip())
            )
        else:
            emp_clause = (SalaryRecord.employee_id == employee_id)
        conditions.append(emp_clause)

    if employee_name and employee_name.strip():
        name_clause = func.lower(func.trim(SalaryRecord.employee_name_snapshot)) == employee_name.strip().lower()
        conditions.append(name_clause)

    total_result = await db.execute(select(func.count(SalaryRecord.id)).where(*conditions))
    total = total_result.scalar_one()

    sum_result = await db.execute(
        select(
            func.coalesce(func.sum(SalaryRecord.paid_amount), Decimal("0.00")),
            func.coalesce(func.sum(SalaryRecord.salary_amount), Decimal("0.00")),
        ).where(*conditions)
    )
    total_paid_amount, total_salary_amount = sum_result.one()

    offset = (page - 1) * page_size
    query = (
        select(SalaryRecord)
        .where(*conditions)
        .order_by(desc(SalaryRecord.month_year), desc(SalaryRecord.created_at), desc(SalaryRecord.due_date))
        .offset(offset)
        .limit(page_size)
    )
    items_result = await db.execute(query)
    items = items_result.scalars().all()

    # Look up absent counts for teacher records
    teachers_res = await db.execute(select(Teacher))
    all_teachers = teachers_res.scalars().all()
    teacher_name_to_id = {t.name.lower().strip(): t.id for t in all_teachers}

    pairs = set()
    for s in items:
        tid = s.employee_id or teacher_name_to_id.get(s.employee_name_snapshot.lower().strip())
        if tid:
            pairs.add((tid, s.month_year))

    attendance_map = {}
    for tid, my in pairs:
        attendance_map[(tid, my)] = await _get_teacher_attendance_counts(db, tid, my)

    response_items = []
    for s in items:
        tid = s.employee_id or teacher_name_to_id.get(s.employee_name_snapshot.lower().strip())
        counts = attendance_map.get((tid, s.month_year)) if tid else None
        abs_count, att_paid_leave_count, leave_count = counts if counts else (None, None, None)
        response_items.append(
            _build_salary_record_response(
                s, s.employee_id or tid, abs_count, att_paid_leave_count, leave_count
            )
        )

    total_pages = (total + page_size - 1) // page_size if total > 0 else 0
    resp = SalaryPageResponse(
        items=response_items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
        total_amount=total_paid_amount,
        total_paid_amount=total_paid_amount,
        total_salary_amount=total_salary_amount,
    )
    await cache_set(cache_key, resp, ttl=TTL_MEDIUM, model=SalaryPageResponse)
    return resp

@router.post("/salaries", response_model=SalaryRecordResponse, status_code=status.HTTP_201_CREATED)
async def create_salary_record(
    payload: SalaryRecordCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    emp_id = payload.employee_id
    if not emp_id and payload.employee_type == "TEACHER":
        t_res = await db.execute(select(Teacher.id).where(Teacher.name.ilike(payload.employee_name_snapshot.strip())))
        emp_id = t_res.scalar_one_or_none()

    record = SalaryRecord(
        employee_id=emp_id,
        employee_type=payload.employee_type,
        employee_name_snapshot=payload.employee_name_snapshot,
        month_year=payload.month_year,
        salary_amount=payload.salary_amount,
        due_date=payload.due_date,
        paid_amount=Decimal("0.00"),
        status="PENDING",
        notes=payload.notes,
        base_salary=payload.base_salary,
        holidays_count=payload.holidays_count or 0,
        paid_leave_days_count=payload.paid_leave_days_count,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    await invalidate_expense_and_salary_cache()

    abs_count = None
    att_paid_leave_count = None
    leave_count = None
    tid = record.employee_id
    if not tid and record.employee_type == "TEACHER":
        t_res = await db.execute(select(Teacher.id).where(Teacher.name.ilike(record.employee_name_snapshot.strip())))
        tid = t_res.scalar_one_or_none()
    if tid:
        abs_count, att_paid_leave_count, leave_count = await _get_teacher_attendance_counts(db, tid, record.month_year)

    record_id_val = record.id
    teacher_id_val = str(tid) if tid else (str(record.employee_id) if record.employee_id else None)
    month_year_val = record.month_year
    amount_val = str(record.salary_amount)
    paid_leave_val = record.paid_leave_days_count
    resp = _build_salary_record_response(
        record, record.employee_id, abs_count, att_paid_leave_count, leave_count
    )
    try:
        db.add(
            AuditLog(
                user_id=current_user.id,
                action="SALARY_RECORD_CREATED",
                entity_type="SALARY_RECORD",
                entity_id=record_id_val,
                details=json.dumps({
                    "record_id": str(record_id_val),
                    "teacher_id": teacher_id_val,
                    "month_year": month_year_val,
                    "amount": amount_val,
                    "paid_leave_days_count": paid_leave_val,
                }),
            )
        )
        await db.commit()
    except Exception:
        logger.exception("Failed to write audit log for SALARY_RECORD_CREATED")
        try:
            await db.rollback()
        except Exception:
            logger.exception("Failed to rollback session after SALARY_RECORD_CREATED audit failure")
    return resp

@router.post("/salaries/{record_id}/pay", response_model=SalaryRecordResponse)
async def pay_salary(
    record_id: uuid.UUID,
    payload: PaySalaryRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    res = await db.execute(
        select(SalaryRecord).where(
            SalaryRecord.id == record_id,
            SalaryRecord.is_deleted.is_(False),
        )
    )
    record = res.scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=404, detail="Salary record not found")

    new_paid = record.paid_amount + payload.paid_amount
    record.paid_amount = new_paid
    record.payment_date = payload.payment_date
    record.payment_mode = payload.payment_mode
    if payload.notes:
        record.notes = f"{record.notes or ''}\n{payload.notes}".strip()
    if payload.paid_leave_days_count is not None:
        record.paid_leave_days_count = payload.paid_leave_days_count

    if new_paid >= record.salary_amount:
        record.status = "PAID"
    else:
        record.status = "PARTIALLY_PAID"

    audit = AuditLog(
        user_id=current_user.id,
        action="SALARY_PAID",
        entity_type="SALARY",
        entity_id=record.id,
        details=json.dumps({
            "record_id": str(record.id),
            "employee_name": record.employee_name_snapshot,
            "employee_type": record.employee_type,
            "month_year": record.month_year,
            "paid_amount": float(payload.paid_amount),
            "payment_date": str(payload.payment_date),
            "payment_mode": payload.payment_mode,
            "status": record.status,
            "paid_leave_days_count": record.paid_leave_days_count,
            "notes": payload.notes
        })
    )
    db.add(audit)

    await db.commit()
    await db.refresh(record)
    await invalidate_expense_and_salary_cache()

    abs_count = None
    att_paid_leave_count = None
    leave_count = None
    tid = record.employee_id
    if not tid and record.employee_type == "TEACHER":
        t_res = await db.execute(select(Teacher.id).where(Teacher.name.ilike(record.employee_name_snapshot.strip())))
        tid = t_res.scalar_one_or_none()
    if tid:
        abs_count, att_paid_leave_count, leave_count = await _get_teacher_attendance_counts(db, tid, record.month_year)

    return _build_salary_record_response(
        record, record.employee_id, abs_count, att_paid_leave_count, leave_count
    )


@router.patch("/salaries/{record_id}", response_model=SalaryRecordResponse)
async def update_salary_record(
    record_id: uuid.UUID,
    payload: SalaryRecordUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin),
):
    """Full edit of an existing salary/payroll entry with mandatory audit reason."""
    if not payload.edit_reason or not payload.edit_reason.strip():
        raise HTTPException(status_code=400, detail="edit_reason is required")
    clean_reason = payload.edit_reason.strip()

    res = await db.execute(
        select(SalaryRecord).where(
            SalaryRecord.id == record_id,
            SalaryRecord.is_deleted.is_(False),
        )
    )
    record = res.scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=404, detail="Salary record not found")

    provided = payload.model_fields_set
    changes: dict[str, dict] = {}

    def _q(val: Decimal) -> Decimal:
        return Decimal(str(val)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    target_salary = _q(record.salary_amount)
    if "salary_amount" in provided:
        if payload.salary_amount is None or payload.salary_amount < Decimal("0"):
            raise HTTPException(
                status_code=400,
                detail="salary_amount must be greater than or equal to 0",
            )
        target_salary = _q(payload.salary_amount)

    target_paid = _q(record.paid_amount)
    if "paid_amount" in provided:
        if payload.paid_amount is None or payload.paid_amount < Decimal("0"):
            raise HTTPException(
                status_code=400,
                detail="paid_amount must be greater than or equal to 0",
            )
        target_paid = _q(payload.paid_amount)

    if target_paid > target_salary:
        raise HTTPException(
            status_code=400,
            detail="paid_amount cannot exceed salary_amount",
        )

    old_salary = _q(record.salary_amount)
    if target_salary != old_salary:
        changes["salary_amount"] = {"old": float(old_salary), "new": float(target_salary)}
        record.salary_amount = target_salary

    old_paid = _q(record.paid_amount)
    if target_paid != old_paid:
        changes["paid_amount"] = {"old": float(old_paid), "new": float(target_paid)}
        record.paid_amount = target_paid

    if "base_salary" in provided:
        old_base = _q(record.base_salary) if record.base_salary is not None else None
        if payload.base_salary is None:
            if old_base is not None:
                changes["base_salary"] = {"old": float(old_base), "new": None}
                record.base_salary = None
        else:
            if payload.base_salary < Decimal("0"):
                raise HTTPException(
                    status_code=400,
                    detail="base_salary must be greater than or equal to 0",
                )
            new_base = _q(payload.base_salary)
            if new_base != old_base:
                changes["base_salary"] = {
                    "old": float(old_base) if old_base is not None else None,
                    "new": float(new_base),
                }
                record.base_salary = new_base

    if "due_date" in provided:
        if payload.due_date is None:
            raise HTTPException(status_code=400, detail="due_date cannot be null")
        if payload.due_date != record.due_date:
            changes["due_date"] = {
                "old": str(record.due_date),
                "new": str(payload.due_date),
            }
            record.due_date = payload.due_date

    if "payment_date" in provided:
        if payload.payment_date != record.payment_date:
            changes["payment_date"] = {
                "old": str(record.payment_date) if record.payment_date else None,
                "new": str(payload.payment_date) if payload.payment_date else None,
            }
            record.payment_date = payload.payment_date

    if "payment_mode" in provided:
        if payload.payment_mode is None:
            if record.payment_mode is not None:
                if target_paid > Decimal("0.00"):
                    raise HTTPException(
                        status_code=400,
                        detail="payment_mode cannot be null when paid_amount is greater than 0",
                    )
                changes["payment_mode"] = {"old": record.payment_mode, "new": None}
                record.payment_mode = None
        else:
            clean_mode = payload.payment_mode.strip().upper()
            if clean_mode not in VALID_EXPENSE_PAYMENT_MODES:
                raise HTTPException(
                    status_code=400,
                    detail="Invalid payment_mode. Must be one of CASH, UPI, BANK_TRANSFER, CARD, OTHER",
                )
            if clean_mode != record.payment_mode:
                changes["payment_mode"] = {"old": record.payment_mode, "new": clean_mode}
                record.payment_mode = clean_mode

    if "month_year" in provided:
        if payload.month_year is None:
            raise HTTPException(status_code=400, detail="month_year cannot be null")
        clean_month = payload.month_year.strip()
        if not re.fullmatch(r"\d{4}-\d{2}", clean_month):
            raise HTTPException(status_code=400, detail="month_year must match YYYY-MM format")
        month_num = int(clean_month.split("-")[1])
        if month_num < 1 or month_num > 12:
            raise HTTPException(status_code=400, detail="month_year month must be between 01 and 12")
        if clean_month != record.month_year:
            changes["month_year"] = {"old": record.month_year, "new": clean_month}
            record.month_year = clean_month

    if "notes" in provided:
        clean_notes = payload.notes.strip() if isinstance(payload.notes, str) else None
        if clean_notes == "":
            clean_notes = None
        if clean_notes != record.notes:
            changes["notes"] = {"old": record.notes, "new": clean_notes}
            record.notes = clean_notes

    if target_paid >= target_salary:
        new_status = "PAID"
    elif target_paid > Decimal("0.00"):
        new_status = "PARTIALLY_PAID"
    else:
        new_status = "PENDING"

    if new_status != record.status:
        changes["status"] = {"old": record.status, "new": new_status}
        record.status = new_status

    audit = AuditLog(
        user_id=current_user.id,
        action="SALARY_EDITED",
        entity_type="SALARY_RECORD",
        entity_id=record.id,
        details=json.dumps({
            "record_id": str(record.id),
            "employee_id": str(record.employee_id) if record.employee_id else None,
            "employee_name": record.employee_name_snapshot,
            "employee_type": record.employee_type,
            "month_year": record.month_year,
            "edited_by": current_user.full_name or current_user.email,
            "edited_by_id": str(current_user.id),
            "edited_at": datetime.now(timezone.utc).isoformat(),
            "edit_reason": clean_reason,
            "changes": changes,
        }),
    )
    db.add(audit)
    await db.commit()
    await db.refresh(record)
    await invalidate_expense_and_salary_cache()

    abs_count = None
    att_paid_leave_count = None
    leave_count = None
    tid = record.employee_id
    if not tid and record.employee_type == "TEACHER":
        t_res = await db.execute(
            select(Teacher.id).where(Teacher.name.ilike(record.employee_name_snapshot.strip()))
        )
        tid = t_res.scalar_one_or_none()
    if tid:
        abs_count, att_paid_leave_count, leave_count = await _get_teacher_attendance_counts(
            db, tid, record.month_year
        )

    return _build_salary_record_response(
        record, record.employee_id, abs_count, att_paid_leave_count, leave_count
    )


@router.delete("/salaries/{record_id}", status_code=status.HTTP_200_OK)
async def delete_salary_record(
    record_id: uuid.UUID,
    reason: Optional[str] = Query(None, max_length=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin),
):
    """Soft-delete a salary/payroll record while preserving a full snapshot in the audit log."""
    res = await db.execute(
        select(SalaryRecord).where(
            SalaryRecord.id == record_id,
            SalaryRecord.is_deleted.is_(False),
        )
    )
    record = res.scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=404, detail="Salary record not found")

    deleted_at = datetime.now(timezone.utc)
    clean_reason = reason.strip() if isinstance(reason, str) and reason.strip() else None

    record.is_deleted = True
    record.deleted_at = deleted_at
    record.deleted_by = current_user.id

    details_payload = {
        "record_id": str(record.id),
        "employee_id": str(record.employee_id) if record.employee_id else None,
        "employee_name": record.employee_name_snapshot,
        "employee_type": record.employee_type,
        "month_year": record.month_year,
        "base_salary": float(record.base_salary) if record.base_salary is not None else None,
        "salary_amount": float(record.salary_amount),
        "paid_amount": float(record.paid_amount),
        "due_date": str(record.due_date),
        "payment_date": str(record.payment_date) if record.payment_date else None,
        "payment_mode": record.payment_mode,
        "status": record.status,
        "holidays_count": record.holidays_count,
        "paid_leave_days_count": record.paid_leave_days_count,
        "notes": record.notes,
        "deleted_by": current_user.full_name or current_user.email,
        "deleted_by_id": str(current_user.id),
        "deleted_by_email": current_user.email,
        "deleted_at": deleted_at.isoformat(),
    }
    if clean_reason:
        details_payload["delete_reason"] = clean_reason

    audit = AuditLog(
        user_id=current_user.id,
        action="SALARY_DELETED",
        entity_type="SALARY_RECORD",
        entity_id=record.id,
        details=json.dumps(details_payload),
    )
    db.add(audit)
    await db.commit()
    await invalidate_expense_and_salary_cache()

    return {
        "message": "Salary record deleted",
        "id": str(record.id),
        "deleted_at": deleted_at.isoformat(),
    }


def _parse_month_info(month_year: str) -> tuple[str, int]:
    """Return human-readable month label (e.g. 'November 2026') and real calendar day count."""
    try:
        parts = month_year.strip().split("-")
        year = int(parts[0])
        month = int(parts[1])
        days_in_month = calendar.monthrange(year, month)[1]
        label = date(year, month, 1).strftime("%B %Y")
        return label, days_in_month
    except (ValueError, IndexError):
        return month_year, 30


@router.get("/salaries/{record_id}/slip", response_model=SalarySlipResponse)
async def get_salary_slip(
    record_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_cashier_or_admin)
):
    """Build printable salary slip data from an existing salary/payroll record."""
    cache_key = make_cache_key("expenses", "salary_slip", record_id)
    hit, cached = await cache_get(cache_key)
    if hit:
        return cached

    res = await db.execute(
        select(SalaryRecord).where(
            SalaryRecord.id == record_id,
            SalaryRecord.is_deleted.is_(False),
        )
    )
    record = res.scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=404, detail="Salary record not found")

    teacher = None
    if record.employee_id:
        t_res = await db.execute(select(Teacher).where(Teacher.id == record.employee_id))
        teacher = t_res.scalar_one_or_none()
    if not teacher and record.employee_type == "TEACHER" and record.employee_name_snapshot:
        t_res = await db.execute(
            select(Teacher).where(Teacher.name.ilike(record.employee_name_snapshot.strip()))
        )
        teacher = t_res.scalars().first()

    tid = record.employee_id or (teacher.id if teacher else None)
    abs_count: Optional[int] = None
    att_paid_leave_count: Optional[int] = None
    leave_count: Optional[int] = None
    if tid:
        abs_count, att_paid_leave_count, leave_count = await _get_teacher_attendance_counts(db, tid, record.month_year)
    final_paid_leave, att_paid_leave, admin_added_paid_leave = resolve_paid_leave_split(
        record.paid_leave_days_count, att_paid_leave_count
    )

    disbursed_by: Optional[str] = None
    audit_res = await db.execute(
        select(User.full_name)
        .select_from(AuditLog)
        .join(User, AuditLog.user_id == User.id)
        .where(AuditLog.entity_type == "SALARY", AuditLog.entity_id == record.id)
        .order_by(desc(AuditLog.created_at))
        .limit(1)
    )
    disbursed_by = audit_res.scalar_one_or_none()

    month_label, calendar_days = _parse_month_info(record.month_year)
    slip_number = f"SAL-{record.month_year.replace('-', '')}-{str(record.id)[:8].upper()}"
    balance_due = max(Decimal("0.00"), record.salary_amount - record.paid_amount)

    resp = SalarySlipResponse(
        id=record.id,
        slip_number=slip_number,
        employee_id=tid,
        employee_type=record.employee_type,
        employee_name=record.employee_name_snapshot,
        employee_code=teacher.teacher_code if teacher else None,
        employee_mobile=teacher.mobile if teacher else None,
        employee_email=teacher.email if teacher else None,
        employee_qualification=teacher.qualification if teacher else None,
        employee_specialization=teacher.specialization if teacher else None,
        month_year=record.month_year,
        month_label=month_label,
        base_salary=record.base_salary,
        salary_amount=record.salary_amount,
        paid_amount=record.paid_amount,
        balance_due=balance_due,
        payment_mode=record.payment_mode,
        payment_date=record.payment_date,
        due_date=record.due_date,
        status=record.status,
        absent_days_count=abs_count,
        paid_leave_days_count=final_paid_leave,
        attendance_paid_leave_days_count=att_paid_leave,
        admin_added_paid_leave_days_count=admin_added_paid_leave,
        leave_days_count=leave_count,
        holidays_count=record.holidays_count or 0,
        calendar_days=calendar_days,
        notes=record.notes,
        disbursed_by=disbursed_by,
        created_at=record.created_at,
    )
    await cache_set(cache_key, resp, ttl=TTL_MEDIUM, model=SalarySlipResponse)
    return resp
