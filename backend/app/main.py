import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, Depends, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.database.session import get_db
from app.core.dependencies import require_cashier_or_admin

from app.core.config import settings
from app.core.redis import close_redis
from app.modules.auth.router import router as auth_router
from app.modules.users.router import router as users_router
from app.modules.teachers.router import router as teachers_router
from app.modules.students.router import router as students_router
from app.modules.enquiries.router import router as enquiries_router
from app.modules.subjects.router import router as subjects_router
from app.modules.batches.router import router as batches_router, get_batches_active_summary
from app.modules.green_card.router import router as green_card_router
from app.modules.admissions.router import router as admissions_router
from app.modules.payments.router import router as payments_router
from app.modules.expenses.router import router as expenses_router
from app.modules.reports.router import router as reports_router
from app.modules.dashboard.router import router as dashboard_router
from app.modules.assessments.router import router as assessments_router
from app.modules.enrollments.router import router as enrollments_router
from app.modules.audit.router import router as audit_router
from app.modules.verification.router import router as verification_router
from app.modules.reminders.router import router as reminders_router
from app.modules.renewals.router import router as renewals_router
from app.modules.settings.router import router as settings_router, public_router as settings_public_router
from app.modules.uploads.router import router as uploads_router
from app.database.session import engine
from app.database.models import Base

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from app.services.daily_jobs import refresh_statuses

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ensure uploads directory exists
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)

    # Ensure all tables (including reminder_queue) are created
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        from sqlalchemy import text
        try:
            await conn.execute(text("ALTER TABLE reminder_queue ADD COLUMN IF NOT EXISTS subject_id uuid REFERENCES subjects(id) ON DELETE SET NULL;"))
            await conn.execute(text("ALTER TABLE reminder_queue ADD COLUMN IF NOT EXISTS batch_id uuid REFERENCES batches(id) ON DELETE SET NULL;"))
            await conn.execute(text("ALTER TABLE reminder_queue ADD COLUMN IF NOT EXISTS due_date date;"))
            await conn.execute(text("ALTER TABLE reminder_queue ADD COLUMN IF NOT EXISTS error_reason text;"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_reminder_queue_subject_id ON reminder_queue(subject_id);"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_reminder_queue_batch_id ON reminder_queue(batch_id);"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_reminder_queue_due_date ON reminder_queue(due_date);"))
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS teacher_attendance (
                    id UUID PRIMARY KEY,
                    teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                    date DATE NOT NULL,
                    month_year VARCHAR(7) NOT NULL,
                    status VARCHAR(20) NOT NULL DEFAULT 'ABSENT',
                    reason TEXT,
                    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
                    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                );
            """))
            await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_teacher_attendance_teacher_date ON teacher_attendance(teacher_id, date);"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_teacher_attendance_teacher_month ON teacher_attendance(teacher_id, month_year);"))
            await conn.execute(text("ALTER TABLE admissions ADD COLUMN IF NOT EXISTS gst_number VARCHAR(50);"))
            await conn.execute(text("""
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM pg_constraint WHERE conname = 'uq_students_mobile'
                    ) THEN
                        ALTER TABLE students ADD CONSTRAINT uq_students_mobile UNIQUE (mobile);
                    END IF;
                    IF NOT EXISTS (
                        SELECT 1 FROM pg_constraint WHERE conname = 'uq_students_student_code'
                    ) THEN
                        ALTER TABLE students ADD CONSTRAINT uq_students_student_code UNIQUE (student_code);
                    END IF;
                END $$;
            """))
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS institute_settings (
                    id UUID PRIMARY KEY,
                    key VARCHAR(50) UNIQUE NOT NULL DEFAULT 'institute_profile',
                    gstin VARCHAR(50) NOT NULL DEFAULT '09AAACT1234F1Z5',
                    gst_rate NUMERIC(6, 2) NOT NULL DEFAULT 18.00,
                    institute_name VARCHAR(200) NOT NULL DEFAULT 'THAKURDWARA COACHING INSTITUTE',
                    address VARCHAR(300) NOT NULL DEFAULT 'Civil Lines Road, Thakurdwara, UP - 244601',
                    phone VARCHAR(50) NOT NULL DEFAULT '+91 98765 43210',
                    email VARCHAR(100) NOT NULL DEFAULT 'accounts@thakurdwara.edu.in',
                    logo_url VARCHAR(500),
                    govt_regd_no VARCHAR(100),
                    iso_certification VARCHAR(150),
                    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
                    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
                    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                );
            """))
            await conn.execute(text("ALTER TABLE institute_settings ADD COLUMN IF NOT EXISTS logo_url VARCHAR(500);"))
            await conn.execute(text("ALTER TABLE institute_settings ADD COLUMN IF NOT EXISTS govt_regd_no VARCHAR(100);"))
            await conn.execute(text("ALTER TABLE institute_settings ADD COLUMN IF NOT EXISTS iso_certification VARCHAR(150);"))
            await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(30);"))
            await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_phone ON users(phone);"))
            await conn.execute(text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS paid_leave_days_count INTEGER;"))
            await conn.execute(text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;"))
            await conn.execute(text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;"))
            await conn.execute(text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_expenses_is_deleted ON expenses(is_deleted);"))
            await conn.execute(text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;"))
            await conn.execute(text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;"))
            await conn.execute(text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_salary_records_is_deleted ON salary_records(is_deleted);"))
        except Exception:
            pass
    
    # Initialize and start APScheduler for daily 00:05 IST status refresh
    scheduler = AsyncIOScheduler()
    scheduler.add_job(
        refresh_statuses,
        trigger=CronTrigger(hour=0, minute=5, timezone="Asia/Kolkata"),
        id="daily_refresh_statuses",
        replace_existing=True
    )
    scheduler.start()
    
    try:
        yield
    finally:
        scheduler.shutdown(wait=False)
        await close_redis()

_docs_enabled = settings.ENV.strip().lower() in {"development", "dev", "local"}

app = FastAPI(
    title="Thakurdwara Coaching ERP API",
    description="Backend API for Thakurdwara Coaching Institute Management System",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
)

# CORS configuration — restrict to configured frontend origins (no wildcard)
_allowed_origins = [
    origin.strip().rstrip("/")
    for origin in settings.BACKEND_CORS_ORIGINS
    if origin and origin.strip() != "*"
] or ["http://100.85.230.18:5173"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=False,  # Bearer token auth uses the Authorization header, not cookies
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With"],
)

SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'self'; frame-ancestors 'self';",
    "X-Frame-Options": "SAMEORIGIN",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer-when-downgrade",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "same-origin",
}


def _strip_uvicorn_server_header(send: Send) -> None:
    """
    Strip Uvicorn's default `Server: uvicorn` header from the per-request
    protocol cycle so it is not prepended after `http.response.start`.
    """
    visited: set[int] = set()
    queue: list[object] = [send]
    while queue:
        obj = queue.pop()
        obj_id = id(obj)
        if obj_id in visited:
            continue
        visited.add(obj_id)

        owner = getattr(obj, "__self__", None)
        if owner is not None:
            default_headers = getattr(owner, "default_headers", None)
            if isinstance(default_headers, list):
                owner.default_headers = [
                    item for item in default_headers if item[0].lower() != b"server"
                ]

        closure = getattr(obj, "__closure__", None)
        if closure:
            for cell in closure:
                try:
                    val = cell.cell_contents
                except ValueError:
                    continue
                if callable(val):
                    queue.append(val)


class SecurityHeadersMiddleware:
    """Add standard HTTP security headers and remove Server header on every response."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        _strip_uvicorn_server_header(send)

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if "server" in headers:
                    del headers["server"]
                for header, value in SECURITY_HEADERS.items():
                    headers[header] = value
            await send(message)

        await self.app(scope, receive, send_wrapper)


app.add_middleware(SecurityHeadersMiddleware)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Return validation errors without echoing raw user-supplied input."""
    sanitized_errors = [
        {k: v for k, v in err.items() if k != "input"}
        for err in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(sanitized_errors)},
    )

# Ensure local uploads directories exist for local fallback
uploads_path = os.path.abspath(settings.UPLOAD_DIR)
os.makedirs(uploads_path, exist_ok=True)
os.makedirs(os.path.join(uploads_path, "students"), exist_ok=True)
os.makedirs(os.path.join(uploads_path, "teachers"), exist_ok=True)
os.makedirs(os.path.join(uploads_path, "institute"), exist_ok=True)

# Include API Routers
app.include_router(uploads_router)
app.include_router(auth_router)
app.include_router(users_router)
app.include_router(teachers_router)
app.include_router(students_router)
app.include_router(enquiries_router)
app.include_router(subjects_router)
app.include_router(batches_router)
app.include_router(green_card_router)
app.include_router(admissions_router)
app.include_router(payments_router)
app.include_router(expenses_router)
app.include_router(reports_router)
app.include_router(dashboard_router)
app.include_router(assessments_router)
app.include_router(enrollments_router)
app.include_router(audit_router)
app.include_router(verification_router)
app.include_router(reminders_router)
app.include_router(renewals_router)
app.include_router(renewals_router, prefix="/renewals")
app.include_router(settings_router)
app.include_router(settings_public_router)

# Direct root alias for batches active summary
@app.get("/batches/active-summary", tags=["Batches"])
async def batches_active_summary_alias(
    db=Depends(get_db),
    current_user=Depends(require_cashier_or_admin)
):
    return await get_batches_active_summary(db=db, current_user=current_user)

@app.api_route("/health", methods=["GET", "HEAD"], tags=["Health"])
@app.api_route("/api/health", methods=["GET", "HEAD"], tags=["Health"])
async def health_check():
    return {
        "status": "healthy",
        "service": "Thakurdwara Coaching Institute ERP API",
        "version": "1.0.0"
    }

@app.get("/", tags=["Root"])
async def root():
    return {
        "message": "Welcome to Thakurdwara Coaching Institute ERP API",
        "docs_url": "/docs" if _docs_enabled else None,
        "health_url": "/health"
    }
