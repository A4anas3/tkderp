from pydantic import BaseModel, Field, ConfigDict, field_validator
from typing import Optional, List, Any
from datetime import date, datetime
from decimal import Decimal
import uuid
from app.common.validators import validate_mobile_10_digits

class TeacherBase(BaseModel):
    name: str = Field(..., min_length=2, max_length=150)
    mobile: str = Field(...)
    email: Optional[str] = None
    qualification: Optional[str] = None
    specialization: Optional[str] = None
    photo_url: Optional[str] = None
    joining_date: date = Field(default_factory=date.today)
    status: str = Field(default="ACTIVE", pattern="^(ACTIVE|INACTIVE)$")
    share_type: str = Field(default="PERCENT", pattern="^(PERCENT|FIXED_MONTHLY|PER_STUDENT)$")
    share_value: Decimal = Field(default=Decimal("0.00"), ge=0)
    monthly_salary: Optional[Decimal] = Field(default=None, ge=0)

    @field_validator("qualification", "specialization", mode="before")
    @classmethod
    def sanitize_empty_strings(cls, v):
        if isinstance(v, str) and not v.strip():
            return None
        return v

    @field_validator("mobile", mode="before")
    @classmethod
    def validate_mobile(cls, v):
        return validate_mobile_10_digits(v, required=True)

class TeacherCreate(BaseModel):
    employee_id: Optional[str] = None
    staff_employee_id: Optional[str] = None
    name: Optional[str] = Field(default=None, min_length=2, max_length=150)
    mobile: Optional[str] = None
    email: Optional[str] = None
    qualification: Optional[str] = None
    specialization: Optional[str] = None
    photo_url: Optional[str] = None
    joining_date: date = Field(default_factory=date.today)
    status: str = Field(default="ACTIVE", pattern="^(ACTIVE|INACTIVE)$")
    share_type: str = Field(default="PERCENT", pattern="^(PERCENT|FIXED_MONTHLY|PER_STUDENT)$")
    share_value: Decimal = Field(default=Decimal("0.00"), ge=0)
    monthly_salary: Optional[Decimal] = Field(default=None, ge=0)

    @field_validator("employee_id", "staff_employee_id", "name", "email", "qualification", "specialization", "monthly_salary", mode="before")
    @classmethod
    def sanitize_empty_strings(cls, v):
        if isinstance(v, str) and not v.strip():
            return None
        return v

    @field_validator("mobile", mode="before")
    @classmethod
    def validate_mobile(cls, v):
        return validate_mobile_10_digits(v, required=False)

class TeacherUpdate(BaseModel):
    name: Optional[str] = None
    mobile: Optional[str] = None
    email: Optional[str] = None
    qualification: Optional[str] = None
    specialization: Optional[str] = None
    photo_url: Optional[str] = None
    joining_date: Optional[date] = None
    status: Optional[str] = Field(default=None, pattern="^(ACTIVE|INACTIVE)$")
    share_type: Optional[str] = Field(default=None, pattern="^(PERCENT|FIXED_MONTHLY|PER_STUDENT)$")
    share_value: Optional[Decimal] = Field(default=None, ge=0)
    monthly_salary: Optional[Decimal] = Field(default=None, ge=0)

    @field_validator("monthly_salary", mode="before")
    @classmethod
    def sanitize_monthly_salary(cls, v):
        if isinstance(v, str) and not v.strip():
            return None
        return v

    @field_validator("mobile", mode="before")
    @classmethod
    def validate_mobile(cls, v):
        return validate_mobile_10_digits(v, required=False)

class TeacherStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(ACTIVE|INACTIVE)$")
    reason: Optional[str] = None

class TeacherSubjectDetailItem(BaseModel):
    id: uuid.UUID
    name: str
    subject_code: str
    default_fee: float = 0.0
    status: str = "ACTIVE"
    class_category: Optional[str] = None
    students_count: int = 0

class TeacherResponse(TeacherBase):
    id: uuid.UUID
    teacher_code: str
    user_id: Optional[uuid.UUID] = None
    subjects_taught: List[TeacherSubjectDetailItem] = []

    model_config = ConfigDict(from_attributes=True)

class TeacherEnrollmentItem(BaseModel):
    item_id: uuid.UUID
    admission_id: uuid.UUID
    admission_number: str
    admission_date: date
    student_id: uuid.UUID
    student_code: str
    student_name: str
    mobile: Optional[str] = None
    father_name: Optional[str] = None
    photo_url: Optional[str] = None
    subject_id: Optional[uuid.UUID] = None
    subject_name: str
    subject_code: Optional[str] = None
    batch_id: Optional[uuid.UUID] = None
    batch_name: str
    hall_number: str
    fee_billed: float
    fee_collected: float
    balance_due: float
    payment_status: str
    admission_status: str
    valid_from: Optional[date] = None
    valid_to: Optional[date] = None
    days_remaining: Optional[int] = None
    cycle_status: str  # ACTIVE, INACTIVE, CANCELLED
    status_label: str
    badge_variant: str
    status_subtext: str
    billing_day: Optional[int] = None
    cycle_period_label: str

class TeacherRosterMetrics(BaseModel):
    total_enrollments: int
    active_enrollments: int
    inactive_enrollments: int
    cancelled_enrollments: int
    unique_students_count: int

class TeacherSubjectOption(BaseModel):
    id: uuid.UUID
    name: str

class TeacherRosterResponse(BaseModel):
    items: list[TeacherEnrollmentItem]
    total: int
    page: int
    page_size: int
    total_pages: int
    metrics: TeacherRosterMetrics
    subjects: list[TeacherSubjectOption] = []

class TeacherPayoutCreate(BaseModel):
    amount: Decimal = Field(..., gt=0)
    payout_mode: str = Field(default="CASH", pattern="^(CASH|UPI|BANK_TRANSFER|CHEQUE|OTHER)$")
    payment_date: Optional[date] = None
    notes: Optional[str] = None
    reference: Optional[str] = None

class TeacherPayoutResponse(BaseModel):
    id: uuid.UUID
    teacher_id: uuid.UUID
    amount: Decimal
    payout_mode: str
    earning_date: datetime
    salary_record_id: Optional[uuid.UUID] = None
    notes: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

class TeacherSubjectEarningItem(BaseModel):
    subject_id: Optional[uuid.UUID] = None
    subject_name: str
    earned: Decimal
    reversed: Decimal
    net_earned: Decimal

class TeacherEarningsResponse(BaseModel):
    teacher_id: uuid.UUID
    teacher_name: str
    teacher_code: str
    share_type: str
    share_value: Decimal
    basis: str
    from_date: Optional[date] = None
    to_date: Optional[date] = None
    total_earned: Decimal
    total_reversed: Decimal
    net_earned: Decimal
    total_paid: Decimal
    payable: Decimal
    by_subject: List[TeacherSubjectEarningItem]
    payouts: List[dict]


# --- Teacher History, Breakup & Collection Schemas (G3 Mirror) ---

class TeacherHistoryEvent(BaseModel):
    event_id: str
    event_type: str  # ADMISSION, RENEWAL, EXPIRY, CHANGE, CANCELLATION
    event_title: str
    event_date: date
    timestamp: datetime
    admission_id: uuid.UUID
    admission_number: str
    item_id: uuid.UUID
    student_id: uuid.UUID
    student_code: str
    student_name: str
    mobile: Optional[str] = None
    subject_id: Optional[uuid.UUID] = None
    subject_name: str
    subject_code: Optional[str] = None
    valid_from: Optional[date] = None
    valid_to: Optional[date] = None
    fee_amount: float = 0.0
    amount_collected: float = 0.0
    balance_due: float = 0.0
    status: str
    reason_or_notes: Optional[str] = None
    badge_variant: str = "primary"


class TeacherHistoryResponse(BaseModel):
    teacher_id: uuid.UUID
    teacher_name: str
    teacher_code: str
    total_events: int
    admissions_count: int
    renewals_count: int
    expiries_count: int
    changes_count: int
    cancellations_count: int
    events: List[TeacherHistoryEvent] = []
    total: int = 0
    total_pages: int = 1
    page: int = 1
    page_size: int = 20


class TeacherSubjectBreakupItem(BaseModel):
    subject_id: uuid.UUID
    subject_code: str
    subject_name: str
    default_fee: float
    status: str
    students_enrolled: int
    total_enrollments: int
    fees_billed: float
    collected: float
    due: float
    waived: float
    refunded: float
    net_revenue: float
    collection_efficiency: float


class TeacherStudentBreakupItem(BaseModel):
    student_id: uuid.UUID
    student_code: str
    student_name: str
    mobile: Optional[str] = None
    subject_id: Optional[uuid.UUID] = None
    subject_name: str
    hall_number: Optional[str] = None
    fee_billed: float
    fee_collected: float
    balance_due: float
    waived: float
    cycle_status: str
    payment_status: str


class TeacherBreakupResponse(BaseModel):
    teacher_id: uuid.UUID
    teacher_name: str
    teacher_code: str
    status: str
    students_enrolled: int
    total_enrollments: int
    unique_students_count: int
    total_fees_billed: float
    total_collected: float
    total_due: float
    total_waived: float
    total_refunded: float
    net_revenue: float
    collection_efficiency: float
    subjects: List[TeacherSubjectBreakupItem] = []
    students: List[TeacherStudentBreakupItem] = []
    subjects_total: int = 0
    subjects_total_pages: int = 1
    subjects_page: int = 1
    subjects_page_size: int = 50
    students_total: int = 0
    students_total_pages: int = 1
    students_page: int = 1
    students_page_size: int = 50


class TeacherCollectionItem(BaseModel):
    payment_id: uuid.UUID
    payment_number: str
    payment_date: datetime
    amount: float
    payment_mode: str
    parts: List[dict] = []
    transaction_reference: Optional[str] = None
    student_id: uuid.UUID
    student_name: str
    student_code: str
    admission_id: uuid.UUID
    admission_number: str
    fee_period: Optional[str] = None
    collector_name: str
    notes: Optional[str] = None
    subject_names: List[str] = []


class TeacherCollectionsResponse(BaseModel):
    teacher_id: uuid.UUID
    teacher_name: str
    teacher_code: str
    total_collected: float
    collections_count: int
    by_mode: dict = {}
    items: List[TeacherCollectionItem] = []
    total: int = 0
    total_pages: int = 1
    page: int = 1
    page_size: int = 50

# Teacher Attendance Schemas
class TeacherAttendanceToggle(BaseModel):
    date: date
    status: Optional[str] = None # ABSENT, PAID_LEAVE, LEAVE (or PRESENT to clear)
    reason: Optional[str] = None

class TeacherAttendanceBulkUpdate(BaseModel):
    month_year: str = Field(..., pattern=r"^\d{4}-\d{2}$") # e.g. 2026-11
    absent_dates: List[date] = []
    absent_days: Optional[List[date]] = None
    paid_leave_dates: Optional[List[date]] = None
    leave_dates: Optional[List[date]] = None
    reason: Optional[str] = None

class TeacherAttendanceRecordResponse(BaseModel):
    id: uuid.UUID
    date: date
    month_year: str
    status: str = "ABSENT"
    reason: Optional[str] = None
    created_by: Optional[uuid.UUID] = None
    marked_by: Optional[str] = None
    marked_by_employee_id: Optional[str] = None
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)

class TeacherAttendanceMonthlySummary(BaseModel):
    teacher_id: uuid.UUID
    teacher_name: str
    teacher_code: str
    mobile: Optional[str] = None
    specialization: Optional[str] = None
    status: str = "ACTIVE"
    month_year: str
    absent_days_count: int
    paid_leave_days_count: int = 0
    leave_days_count: int = 0
    present_days_count: int = 30
    days_in_month: int = 30
    absent_dates: List[date] = []
    absent_days: List[str] = []
    paid_leave_dates: List[date] = []
    paid_leave_days: List[str] = []
    leave_dates: List[date] = []
    leave_days: List[str] = []

    model_config = ConfigDict(from_attributes=True)

class TeacherMonthlyAttendanceResponse(BaseModel):
    teacher_id: uuid.UUID
    teacher_name: str
    teacher_code: str
    month_year: str
    absent_days_count: int
    paid_leave_days_count: int = 0
    leave_days_count: int = 0
    present_days_count: int = 30
    days_in_month: int = 30
    absent_dates: List[date] = []
    absent_days: List[str] = []
    paid_leave_dates: List[date] = []
    paid_leave_days: List[str] = []
    leave_dates: List[date] = []
    leave_days: List[str] = []
    records: List[TeacherAttendanceRecordResponse] = []

    model_config = ConfigDict(from_attributes=True)


class TeacherDemoConversionSubjectDetail(BaseModel):
    demo_subject: str
    enrolled_subject: str
    subject_changed: bool = False
    label: str
    count: int = 1


class TeacherConvertedDemoItem(BaseModel):
    demo_item_id: uuid.UUID
    enquiry_id: uuid.UUID
    enquiry_code: str
    demo_reference_number: str
    source_demo_number: str
    demo_start_date: Optional[date] = None
    demo_end_date: Optional[date] = None
    student_id: Optional[uuid.UUID] = None
    student_name: str
    student_code: Optional[str] = None
    admission_id: uuid.UUID
    admission_number: str
    admission_date: Optional[date] = None
    demo_subject: str
    enrolled_subject: str
    subject_changed: bool = False
    subject_label: str


class TeacherDemoConversionResponse(BaseModel):
    teacher_id: uuid.UUID
    teacher_name: str
    teacher_code: str
    demos_given: int = 0
    demos_converted: int = 0
    conversion_rate_pct: float = 0.0
    enrolled_subjects: List[TeacherDemoConversionSubjectDetail] = []
    converted_demos: List[TeacherConvertedDemoItem] = []
    total: int = 0
    total_pages: int = 1
    page: int = 1
    page_size: int = 50


class TeacherSalaryPageResponse(BaseModel):
    items: List[Any] = []
    total: int = 0
    total_pages: int = 1
    page: int = 1
    page_size: int = 50
    total_paid_amount: float = 0.0
    total_salary_amount: float = 0.0


