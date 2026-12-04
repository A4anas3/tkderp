from decimal import Decimal, ROUND_HALF_UP
from typing import Optional, List, Any
from datetime import datetime, date
from pydantic import BaseModel, Field, ConfigDict, model_validator
import uuid

VALID_MODE_PATTERN = "^(CASH|UPI|BANK_TRANSFER|CARD|OTHER)$"
VALID_MODES_SET = {"CASH", "UPI", "BANK_TRANSFER", "CARD", "OTHER"}
MODE_LABELS = {
    "CASH": "Cash",
    "UPI": "UPI",
    "BANK_TRANSFER": "Bank Transfer",
    "CARD": "Card",
    "OTHER": "Other",
}


def format_payment_mode_summary(payment_mode: str, parts: Optional[List[Any]] = None) -> str:
    """Format a payment's mode(s) for display (e.g. 'UPI ₹700 + Cash ₹500' for splits)."""
    if not parts or len(parts) <= 1:
        return payment_mode
    chunks = []
    for pt in parts:
        m = pt.get("mode") if isinstance(pt, dict) else getattr(pt, "mode", "")
        raw_amt = pt.get("amount") if isinstance(pt, dict) else getattr(pt, "amount", 0)
        amt = Decimal(str(raw_amt or 0))
        amt_str = f"₹{int(amt)}" if amt == amt.to_integral_value() else f"₹{amt:.2f}"
        label = MODE_LABELS.get(str(m).upper(), str(m))
        chunks.append(f"{label} {amt_str}")
    return " + ".join(chunks)


def _round2(val: Decimal) -> Decimal:
    return Decimal(str(val)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def validate_payment_parts_for_create(
    amount: Decimal,
    payment_mode: str,
    parts: Optional[List["PaymentPartInput"]],
) -> None:
    if parts is not None and len(parts) > 0:
        total_amt = _round2(amount)
        parts_sum = Decimal("0.00")
        for pt in parts:
            if pt.mode not in VALID_MODES_SET:
                raise ValueError(f"Invalid payment mode: {pt.mode}")
            pt_amt = _round2(pt.amount)
            if pt_amt <= Decimal("0.00"):
                raise ValueError("Each payment part amount must be greater than zero")
            parts_sum += pt_amt
        if parts_sum != total_amt:
            raise ValueError(
                f"Sum of payment parts (₹{parts_sum}) must equal payment total (₹{total_amt})"
            )
    elif payment_mode == "SPLIT":
        raise ValueError("Split payment requires at least 2 payment parts")


class ManualAllocationItem(BaseModel):
    admission_item_id: uuid.UUID
    allocated_amount: Decimal = Field(..., ge=0)


class PaymentPartInput(BaseModel):
    mode: str = Field(..., pattern=VALID_MODE_PATTERN)
    amount: Decimal = Field(..., gt=0)
    reference: Optional[str] = Field(default=None, max_length=100)


class PaymentPartResponse(BaseModel):
    id: Optional[uuid.UUID] = None
    mode: str
    amount: Decimal
    reference: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class PaymentCreate(BaseModel):
    admission_id: uuid.UUID
    amount: Decimal = Field(..., gt=0)
    payment_mode: str = Field(default="CASH", pattern="^(CASH|UPI|BANK_TRANSFER|CARD|OTHER|SPLIT)$")
    transaction_reference: Optional[str] = None
    notes: Optional[str] = None
    valid_from: Optional[date] = None
    valid_to: Optional[date] = None
    fee_period: Optional[str] = None
    allocation_mode: str = Field(default="PROPORTIONAL", pattern="^(PROPORTIONAL|SEQUENTIAL|MANUAL)$")
    manual_allocations: Optional[List[ManualAllocationItem]] = None
    parts: Optional[List[PaymentPartInput]] = None

    @model_validator(mode="after")
    def validate_parts(self):
        validate_payment_parts_for_create(self.amount, self.payment_mode, self.parts)
        return self


class PaymentUpdate(BaseModel):
    amount: Optional[Decimal] = Field(default=None, gt=0)
    payment_mode: Optional[str] = Field(default=None, pattern="^(CASH|UPI|BANK_TRANSFER|CARD|OTHER|SPLIT)$")
    transaction_reference: Optional[str] = None
    notes: Optional[str] = None
    edit_reason: str = Field(..., min_length=3, max_length=500)
    parts: Optional[List[PaymentPartInput]] = None
    waive_amount: Optional[Decimal] = None

class RefundCreate(BaseModel):
    admission_id: uuid.UUID
    payment_id: Optional[uuid.UUID] = None
    item_id: Optional[uuid.UUID] = None
    amount: Optional[Decimal] = Field(default=None, gt=0)
    refund_amount_requested: Optional[Decimal] = Field(default=None, gt=0)
    refund_mode: str = Field(default="CASH", pattern="^(CASH|UPI|BANK_TRANSFER|CARD|OTHER)$")
    reason: str = Field(..., min_length=3, max_length=500)
    deduction_amount: Optional[Decimal] = Field(default=None, ge=0)
    deduction_reason: Optional[str] = None
    notes: Optional[str] = None
    revoke_admission: bool = False

class RefundResponse(BaseModel):
    id: uuid.UUID
    refund_number: str
    admission_id: uuid.UUID
    payment_id: Optional[uuid.UUID] = None
    student_id: uuid.UUID
    student_name: Optional[str] = None
    admission_number: Optional[str] = None
    course_name: Optional[str] = None
    amount: Decimal
    refund_amount_requested: Decimal = Decimal("0.00")
    deduction_amount: Decimal = Decimal("0.00")
    deduction_reason: Optional[str] = None
    refund_mode: str
    reason: str
    refund_date: datetime
    processed_by: Optional[uuid.UUID] = None
    processor_name_snapshot: str
    notes: Optional[str] = None
    admission_status: Optional[str] = None
    revoked: bool = False

    model_config = ConfigDict(from_attributes=True)

class RefundReceiptResponse(BaseModel):
    refund_number: str
    refund_date: datetime
    amount: Decimal
    refund_amount_requested: Decimal = Decimal("0.00")
    deduction_amount: Decimal = Decimal("0.00")
    deduction_reason: Optional[str] = None
    refund_mode: str
    reason: str
    processor_name: str
    student_name: str
    student_reg_no: str
    student_mobile: Optional[str] = None
    student_father_name: Optional[str] = None
    admission_number: str
    course_name: Optional[str] = None
    admission_total_payable: Decimal
    net_amount_paid_after_refund: Decimal
    remaining_balance_due: Decimal
    notes: Optional[str] = None

class PaymentAllocationResponse(BaseModel):
    id: uuid.UUID
    admission_item_id: uuid.UUID
    item_name: Optional[str] = None
    allocated_amount: Decimal
    kind: str = "PAYMENT"
    reverses_allocation_id: Optional[uuid.UUID] = None

    model_config = ConfigDict(from_attributes=True)

class PaymentResponse(BaseModel):
    id: uuid.UUID
    payment_number: str
    admission_id: uuid.UUID
    student_id: uuid.UUID
    student_name: Optional[str] = None
    admission_number: Optional[str] = None
    course_name: Optional[str] = None
    amount: Decimal
    payment_mode: str
    transaction_reference: Optional[str] = None
    payment_date: datetime
    collected_by: Optional[uuid.UUID] = None
    collector_name_snapshot: str
    collector_name: Optional[str] = None
    notes: Optional[str] = None
    valid_from: Optional[date] = None
    valid_to: Optional[date] = None
    fee_period: Optional[str] = None
    allocations: List[PaymentAllocationResponse] = Field(default_factory=list)
    parts: List[PaymentPartResponse] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)

class PaymentReceiptResponse(BaseModel):
    payment_number: str
    payment_date: datetime
    amount: Decimal
    payment_mode: str
    transaction_reference: Optional[str] = None
    collector_name: Optional[str] = None
    student_name: str
    student_reg_no: str
    student_mobile: Optional[str] = None
    student_father_name: Optional[str] = None
    admission_number: str
    total_admission_payable: Decimal
    total_amount_paid_so_far: Decimal
    remaining_balance_due: Decimal
    valid_from: Optional[date] = None
    valid_to: Optional[date] = None
    fee_period: Optional[str] = None
    allocations: List[dict] = Field(default_factory=list)
    parts: List[PaymentPartResponse] = Field(default_factory=list)
    allocations_total: int = 0
    allocations_total_pages: int = 1
    allocations_page: int = 1
    allocations_page_size: int = 50

class TransactionResponse(BaseModel):
    id: uuid.UUID
    type: str  # "PAYMENT" or "REFUND"
    number: str
    date: datetime
    amount: Decimal
    mode: str
    ref: Optional[str] = None
    notes: Optional[str] = None
    collector: Optional[str] = None
    admission_id: Optional[uuid.UUID] = None
    admission_number: Optional[str] = None
    course_name: Optional[str] = None
    fee_period: Optional[str] = None
    payment_id: Optional[uuid.UUID] = None
    refund_id: Optional[uuid.UUID] = None
    parts: List[PaymentPartResponse] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)

class FinancialTransactionResponse(BaseModel):
    id: uuid.UUID
    txn_number: str
    txn_type: str
    student_id: uuid.UUID
    admission_id: Optional[uuid.UUID] = None
    payment_id: Optional[uuid.UUID] = None
    refund_id: Optional[uuid.UUID] = None
    mode: str
    reference: Optional[str] = None
    signed_amount: Decimal
    txn_at: datetime
    reason: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
