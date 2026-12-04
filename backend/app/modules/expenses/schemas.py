from decimal import Decimal
from typing import Optional
from datetime import date, datetime
from pydantic import BaseModel, Field, ConfigDict
import uuid
from app.common.pagination import PageResponse

# Categories
class ExpenseCategoryBase(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    description: Optional[str] = None
    is_active: bool = True

class ExpenseCategoryCreate(ExpenseCategoryBase):
    pass

class ExpenseCategoryResponse(ExpenseCategoryBase):
    id: uuid.UUID
    model_config = ConfigDict(from_attributes=True)

# Daily Expenses
class ExpenseBase(BaseModel):
    category_id: uuid.UUID
    title: str = Field(..., min_length=2, max_length=200)
    amount: Decimal = Field(..., gt=0)
    expense_date: date = Field(default_factory=date.today)
    payment_mode: str = Field(default="CASH", pattern="^(CASH|UPI|BANK_TRANSFER|CARD|OTHER)$")
    transaction_reference: Optional[str] = None
    notes: Optional[str] = None

class ExpenseCreate(ExpenseBase):
    pass

class ExpenseUpdate(BaseModel):
    category_id: Optional[uuid.UUID] = None
    title: Optional[str] = None
    amount: Optional[Decimal] = None
    expense_date: Optional[date] = None
    payment_mode: Optional[str] = None
    transaction_reference: Optional[str] = None
    notes: Optional[str] = None
    edit_reason: Optional[str] = None

class ExpenseResponse(ExpenseBase):
    id: uuid.UUID
    category_name: Optional[str] = None
    added_by: Optional[uuid.UUID] = None
    model_config = ConfigDict(from_attributes=True)

class ExpensePageResponse(PageResponse[ExpenseResponse]):
    total_amount: Decimal = Decimal("0.00")

# Salary Records
class SalaryRecordBase(BaseModel):
    employee_id: Optional[uuid.UUID] = None
    employee_type: str = Field(default="TEACHER", pattern="^(TEACHER|STAFF)$")
    employee_name_snapshot: str = Field(..., min_length=2, max_length=150)
    month_year: str = Field(..., pattern=r"^\d{4}-\d{2}$") # e.g. 2026-11
    salary_amount: Decimal = Field(..., gt=0)
    due_date: date
    notes: Optional[str] = None
    base_salary: Optional[Decimal] = None
    holidays_count: Optional[int] = 0
    paid_leave_days_count: Optional[int] = Field(default=None, ge=0)

class SalaryRecordCreate(SalaryRecordBase):
    pass

class SalaryRecordUpdate(BaseModel):
    salary_amount: Optional[Decimal] = None
    paid_amount: Optional[Decimal] = None
    due_date: Optional[date] = None
    payment_date: Optional[date] = None
    payment_mode: Optional[str] = None
    month_year: Optional[str] = None
    notes: Optional[str] = None
    base_salary: Optional[Decimal] = None
    edit_reason: Optional[str] = None

class PaySalaryRequest(BaseModel):
    paid_amount: Decimal = Field(..., gt=0)
    payment_mode: str = Field(default="BANK_TRANSFER", pattern="^(CASH|UPI|BANK_TRANSFER|CARD|OTHER)$")
    payment_date: date = Field(default_factory=date.today)
    notes: Optional[str] = None
    paid_leave_days_count: Optional[int] = Field(default=None, ge=0)

class SalaryRecordResponse(SalaryRecordBase):
    id: uuid.UUID
    salary_amount: Decimal = Field(..., ge=0)
    paid_amount: Decimal
    status: str
    payment_date: Optional[date] = None
    payment_mode: Optional[str] = None
    absent_days_count: Optional[int] = None
    paid_leave_days_count: Optional[int] = None
    attendance_paid_leave_days_count: Optional[int] = None
    admin_added_paid_leave_days_count: Optional[int] = None
    leave_days_count: Optional[int] = None
    base_salary: Optional[Decimal] = None
    holidays_count: Optional[int] = 0
    model_config = ConfigDict(from_attributes=True)

class SalaryFilterStaffOption(BaseModel):
    key: str
    label: str
    employee_id: Optional[uuid.UUID] = None
    employee_name: str
    employee_type: Optional[str] = None

class SalaryFilterOptionsResponse(BaseModel):
    staff: list[SalaryFilterStaffOption]
    months: list[str]

class SalaryPageResponse(PageResponse[SalaryRecordResponse]):
    total_amount: Decimal = Decimal("0.00")
    total_paid_amount: Decimal = Decimal("0.00")
    total_salary_amount: Decimal = Decimal("0.00")


class SalarySlipResponse(BaseModel):
    id: uuid.UUID
    slip_number: str
    employee_id: Optional[uuid.UUID] = None
    employee_type: str
    employee_name: str
    employee_code: Optional[str] = None
    employee_mobile: Optional[str] = None
    employee_email: Optional[str] = None
    employee_qualification: Optional[str] = None
    employee_specialization: Optional[str] = None
    month_year: str
    month_label: str
    base_salary: Optional[Decimal] = None
    salary_amount: Decimal
    paid_amount: Decimal
    balance_due: Decimal
    payment_mode: Optional[str] = None
    payment_date: Optional[date] = None
    due_date: date
    status: str
    absent_days_count: Optional[int] = None
    paid_leave_days_count: Optional[int] = None
    attendance_paid_leave_days_count: Optional[int] = None
    admin_added_paid_leave_days_count: Optional[int] = None
    leave_days_count: Optional[int] = None
    holidays_count: int = 0
    calendar_days: int = 30
    notes: Optional[str] = None
    disbursed_by: Optional[str] = None
    created_at: Optional[datetime] = None
    model_config = ConfigDict(from_attributes=True)


def resolve_paid_leave_split(
    record_paid_leave: Optional[int],
    attendance_paid_leave: Optional[int],
) -> tuple[Optional[int], Optional[int], Optional[int]]:
    """Return (final_paid_leave, attendance_paid_leave, admin_added_paid_leave)."""
    if attendance_paid_leave is not None:
        final_pl = record_paid_leave if record_paid_leave is not None else attendance_paid_leave
        return final_pl, attendance_paid_leave, final_pl - attendance_paid_leave
    if record_paid_leave is not None:
        return record_paid_leave, 0, record_paid_leave
    return None, None, None
