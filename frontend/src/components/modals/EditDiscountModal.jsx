import React, { useState, useEffect } from 'react';
import { AlertCircle, Calculator, Edit2 } from 'lucide-react';
import Modal from '../common/Modal';
import Button from '../common/Button';
import { admissionApi, paymentApi } from '../../services/allApis';
import { useToast } from '../../context/ToastContext';
import { computeRollingCycle, formatIndianDate, parseLocalDate } from '../../utils/dateCycleUtils';
import {
  formatPaymentModeSummary,
  getPaymentModeLabel,
  isSplitPayment,
} from '../../utils/paymentModeUtils';

function getReadOnlyMonthsLabel(itm, admission) {
  const vf = itm?.valid_from || admission?.valid_from;
  const vt = itm?.valid_to || admission?.valid_to;
  if (!vf || !vt) return '—';

  for (let m = 1; m <= 24; m += 1) {
    const cycle = computeRollingCycle(vf, m);
    if (cycle?.endDate === vt) {
      return m === 1 ? '1 Mo' : `${m} Mos`;
    }
  }

  const start = parseLocalDate(vf);
  const end = parseLocalDate(vt);
  if (!start || !end) return '—';

  const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  const incDays = diffDays + 1;
  if (diffDays === 14 || diffDays === 15 || incDays === 15 || incDays === 16) return '0.5 Mo (15d)';
  if (diffDays > 0 && diffDays % 30 === 0) return `${diffDays / 30} Mo`;
  if (incDays > 0 && incDays % 30 === 0) return `${incDays / 30} Mo`;
  if (diffDays >= 28 && diffDays <= 31) return '1 Mo';
  if (diffDays > 0) return `${diffDays} Days`;
  return '—';
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function formatCleanNumber(value) {
  const num = Number(value || 0);
  if (Number.isNaN(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '');
}

function computeItemDiscountAmount(originalPrice, discountType, discountValue) {
  const parsed = discountValue === '' || discountValue === null || discountValue === undefined
    ? NaN
    : Number(discountValue);
  const val = !Number.isNaN(parsed) && parsed >= 0 ? parsed : 0;
  if (discountType === 'PERCENTAGE') {
    const pct = Math.min(val, 100);
    return roundMoney(originalPrice * (pct / 100));
  }
  if (discountType === 'FIXED') {
    return roundMoney(Math.min(val, originalPrice));
  }
  return 0;
}

function buildInitialItemEdits(admission) {
  const map = {};
  (admission?.items || []).forEach((itm) => {
    let dType = (itm.discount_type || 'NONE').toUpperCase();
    let dVal = Number(itm.discount_value ?? 0);
    if (dType === 'NONE' && Number(itm.discount_amount || 0) > 0) {
      dType = 'FIXED';
      dVal = Number(itm.discount_amount);
    }
    map[itm.id] = {
      discount_type: dType,
      discount_value: dType === 'NONE' ? '' : formatCleanNumber(dVal),
    };
  });
  return map;
}

function resolveInitialOverallDiscount(admission) {
  let ovType = (admission?.overall_discount_type || 'NONE').toUpperCase();
  let ovVal = Number(admission?.overall_discount_value ?? admission?.overall_discount_amount ?? 0);
  if (ovType === 'NONE' && Number(admission?.overall_discount_amount || 0) > 0) {
    ovType = 'FIXED';
    ovVal = Number(admission.overall_discount_amount);
  }
  return {
    type: ovType,
    value: ovType === 'NONE' ? '' : formatCleanNumber(ovVal),
  };
}

function mapPaymentParts(payment) {
  if (!Array.isArray(payment?.parts)) return [];
  return payment.parts.map((pt) => ({
    id: pt.id,
    mode: pt.mode,
    amount: formatCleanNumber(pt.amount),
    reference: pt.reference || null,
  }));
}

function buildPaymentEditsMap(paymentsList) {
  const map = {};
  (paymentsList || []).forEach((p) => {
    map[p.id] = {
      amount: formatCleanNumber(p.amount),
      parts: mapPaymentParts(p),
    };
  });
  return map;
}

function scalePartsToTotal(parts, targetTotal) {
  if (!Array.isArray(parts) || parts.length === 0) return [];
  const parsedTarget = Number(targetTotal);
  if (Number.isNaN(parsedTarget) || parsedTarget <= 0) {
    return parts;
  }
  const roundedTarget = roundMoney(parsedTarget);
  const currentSum = parts.reduce((sum, pt) => {
    const val = Number(pt.amount);
    return sum + (!Number.isNaN(val) && val > 0 ? val : 0);
  }, 0);

  let allocated = 0;
  return parts.map((pt, idx) => {
    if (idx === parts.length - 1) {
      const rem = roundMoney(Math.max(0, roundedTarget - allocated));
      return { ...pt, amount: formatCleanNumber(rem) };
    }
    const share =
      currentSum > 0
        ? Math.max(0, Number(pt.amount || 0)) / currentSum
        : 1 / parts.length;
    const partAmt = roundMoney(roundedTarget * share);
    allocated = roundMoney(allocated + partAmt);
    return { ...pt, amount: formatCleanNumber(partAmt) };
  });
}

export default function EditDiscountModal({
  isOpen,
  onClose,
  admission,
  onSuccess,
}) {
  const { success, error } = useToast();
  const [itemEdits, setItemEdits] = useState({});
  const [overallDiscountType, setOverallDiscountType] = useState('NONE');
  const [overallDiscountValue, setOverallDiscountValue] = useState('');
  const [discountBaseline, setDiscountBaseline] = useState({
    items: {},
    overallType: 'NONE',
    overallValue: '',
  });
  const [payments, setPayments] = useState([]);
  const [initialPaymentsSum, setInitialPaymentsSum] = useState(0);
  const [paymentEdits, setPaymentEdits] = useState({});
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [paymentsLoadError, setPaymentsLoadError] = useState('');
  const [waiveAmount, setWaiveAmount] = useState('0');
  const [editReason, setEditReason] = useState('');
  const [validationError, setValidationError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (admission && isOpen) {
      const initialItems = buildInitialItemEdits(admission);
      const initialOverall = resolveInitialOverallDiscount(admission);
      setItemEdits(initialItems);
      setOverallDiscountType(initialOverall.type);
      setOverallDiscountValue(initialOverall.value);
      setDiscountBaseline({
        items: initialItems,
        overallType: initialOverall.type,
        overallValue: initialOverall.value,
      });
      setWaiveAmount('0');
      setEditReason('');
      setValidationError('');
      setPayments([]);
      setInitialPaymentsSum(0);
      setPaymentEdits({});
      setPaymentsLoadError('');
      setLoadingPayments(true);

      paymentApi
        .list({ admission_id: admission.id, page: 1, page_size: 100 })
        .then((res) => {
          if (cancelled) return;
          const itemsList = Array.isArray(res?.items) ? res.items : [];
          const origSum = roundMoney(
            itemsList.reduce((sum, p) => sum + Number(p.amount || 0), 0)
          );
          setPayments(itemsList);
          setInitialPaymentsSum(origSum);
          setPaymentEdits(buildPaymentEditsMap(itemsList));
        })
        .catch((err) => {
          if (cancelled) return;
          setPaymentsLoadError(err?.message || 'Failed to load payment records for this invoice');
        })
        .finally(() => {
          if (!cancelled) setLoadingPayments(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [admission, isOpen]);

  if (!admission) return null;

  const items = admission.items || [];
  const subtotal = Number(admission.subtotal || 0);
  const gstEnabled = Boolean(admission.gst_enabled);
  const gstRate = Number(admission.gst_rate || 0);
  const baseAmountPaid = Number(admission.amount_paid || 0);
  const existingWrittenOff = Number(admission.written_off_amount || 0);

  const handleItemTypeChange = (itemId, nextType) => {
    setItemEdits((prev) => {
      const current = prev[itemId] || { discount_type: 'NONE', discount_value: '' };
      return {
        ...prev,
        [itemId]: {
          discount_type: nextType,
          discount_value: nextType === 'NONE' ? '' : current.discount_value,
        },
      };
    });
    if (validationError) setValidationError('');
  };

  const handleItemValueChange = (itemId, nextVal) => {
    setItemEdits((prev) => {
      const current = prev[itemId] || { discount_type: 'FIXED', discount_value: '' };
      return {
        ...prev,
        [itemId]: {
          ...current,
          discount_value: nextVal,
        },
      };
    });
    if (validationError) setValidationError('');
  };

  const handleOverallTypeChange = (nextType) => {
    setOverallDiscountType(nextType);
    if (nextType === 'NONE') {
      setOverallDiscountValue('');
    }
    if (validationError) setValidationError('');
  };

  const handlePaymentAmountChange = (paymentId, nextVal) => {
    setPaymentEdits((prev) => {
      const current = prev[paymentId] || { amount: '', parts: [] };
      const nextParts =
        Array.isArray(current.parts) && current.parts.length > 0
          ? scalePartsToTotal(current.parts, nextVal)
          : current.parts;
      return {
        ...prev,
        [paymentId]: {
          ...current,
          amount: nextVal,
          parts: nextParts,
        },
      };
    });
    if (validationError) setValidationError('');
  };

  const handlePaymentPartAmountChange = (paymentId, partIndex, nextPartVal) => {
    setPaymentEdits((prev) => {
      const current = prev[paymentId] || { amount: '', parts: [] };
      const updatedParts = (current.parts || []).map((pt, idx) =>
        idx === partIndex ? { ...pt, amount: nextPartVal } : pt
      );
      const nextTotal = roundMoney(
        updatedParts.reduce((sum, pt) => {
          const val = Number(pt.amount);
          return sum + (!Number.isNaN(val) && val > 0 ? val : 0);
        }, 0)
      );
      return {
        ...prev,
        [paymentId]: {
          ...current,
          amount: formatCleanNumber(nextTotal),
          parts: updatedParts,
        },
      };
    });
    if (validationError) setValidationError('');
  };

  // Live preview calculations mirroring backend calculate_admission_financials + additive GST
  const baseRows = items.map((itm) => {
    const origPrice = Number(itm.original_price || 0);
    const edit = itemEdits[itm.id] || {
      discount_type: (itm.discount_type || 'NONE').toUpperCase(),
      discount_value: (itm.discount_type || 'NONE').toUpperCase() === 'NONE'
        ? ''
        : formatCleanNumber(itm.discount_value || 0),
    };
    const itemDiscAmt = computeItemDiscountAmount(origPrice, edit.discount_type, edit.discount_value);
    const afterInd = Math.max(0, roundMoney(origPrice - itemDiscAmt));
    return {
      itm,
      origPrice,
      edit,
      itemDiscAmt,
      afterInd,
      overallDiscShare: 0,
      netItemFee: afterInd,
    };
  });

  const previewSubtotal = items.length > 0
    ? roundMoney(baseRows.reduce((sum, row) => sum + row.origPrice, 0))
    : subtotal;

  const previewIndividualDiscount = roundMoney(
    baseRows.reduce((sum, row) => sum + row.itemDiscAmt, 0)
  );
  const subtotalAfterIndividual = Math.max(0, roundMoney(previewSubtotal - previewIndividualDiscount));

  const parsedOverallVal = overallDiscountValue === '' ? NaN : Number(overallDiscountValue);
  const validOverallVal = !Number.isNaN(parsedOverallVal) && parsedOverallVal >= 0 ? parsedOverallVal : 0;
  let previewOverallDiscount = 0;
  if (subtotalAfterIndividual > 0) {
    if (overallDiscountType === 'PERCENTAGE') {
      previewOverallDiscount = roundMoney(subtotalAfterIndividual * (Math.min(validOverallVal, 100) / 100));
    } else if (overallDiscountType === 'FIXED') {
      previewOverallDiscount = roundMoney(Math.min(validOverallVal, subtotalAfterIndividual));
    }
  }

  // Distribute overall discount proportionally across items (remainder on last item, matching backend)
  let previewRows = baseRows;
  if (subtotalAfterIndividual > 0 && previewOverallDiscount > 0 && baseRows.length > 0) {
    let allocatedSoFar = 0;
    previewRows = baseRows.map((row, idx) => {
      let itemOvDisc = 0;
      if (idx === baseRows.length - 1) {
        itemOvDisc = roundMoney(previewOverallDiscount - allocatedSoFar);
      } else {
        const share = row.afterInd / subtotalAfterIndividual;
        itemOvDisc = roundMoney(previewOverallDiscount * share);
        allocatedSoFar = roundMoney(allocatedSoFar + itemOvDisc);
      }
      return {
        ...row,
        overallDiscShare: itemOvDisc,
        netItemFee: Math.max(0, roundMoney(row.afterInd - itemOvDisc)),
      };
    });
  }

  const previewTotalDiscount = roundMoney(previewIndividualDiscount + previewOverallDiscount);
  const previewCharges = Math.max(0, roundMoney(previewSubtotal - previewTotalDiscount));
  const previewGst = gstEnabled
    ? roundMoney(previewCharges * (gstRate / 100))
    : 0;
  const previewTotalPayable = roundMoney(previewCharges + previewGst);

  const editedPaymentsSum = roundMoney(
    payments.reduce((sum, p) => {
      const raw = paymentEdits[p.id]?.amount;
      const parsed = raw === '' || raw === undefined ? NaN : Number(raw);
      return sum + (!Number.isNaN(parsed) && parsed >= 0 ? roundMoney(parsed) : 0);
    }, 0)
  );
  const previewAmountPaid =
    !loadingPayments && !paymentsLoadError
      ? Math.max(0, roundMoney(baseAmountPaid + (editedPaymentsSum - initialPaymentsSum)))
      : baseAmountPaid;

  const trimmedWaive = String(waiveAmount ?? '').trim();
  const parsedWaive = trimmedWaive === '' ? 0 : Number(trimmedWaive);
  const isWaiveInvalid = trimmedWaive !== '' && (Number.isNaN(parsedWaive) || parsedWaive < 0);
  const validNewWaive = !isWaiveInvalid && parsedWaive > 0 ? roundMoney(parsedWaive) : 0;

  const remainingDueAfterEdits = Math.max(
    0,
    roundMoney(previewTotalPayable - previewAmountPaid - existingWrittenOff)
  );
  const waiveExceedsDue = !isWaiveInvalid && validNewWaive > remainingDueAfterEdits;
  const previewWrittenOff = roundMoney(existingWrittenOff + validNewWaive);
  const previewBalanceDue = Math.max(
    0,
    roundMoney(previewTotalPayable - previewAmountPaid - previewWrittenOff)
  );

  const hasDiscountChanged = () => {
    const ovChanged =
      overallDiscountType !== discountBaseline.overallType ||
      (overallDiscountType !== 'NONE' &&
        Math.abs(roundMoney(parsedOverallVal) - roundMoney(Number(discountBaseline.overallValue || 0))) >= 0.005);
    if (ovChanged) return true;

    return previewRows.some(({ itm, edit }) => {
      const base = discountBaseline.items[itm.id] || { discount_type: 'NONE', discount_value: '' };
      if (edit.discount_type !== base.discount_type) return true;
      if (edit.discount_type === 'NONE') return false;
      return (
        Math.abs(roundMoney(Number(edit.discount_value)) - roundMoney(Number(base.discount_value || 0))) >=
        0.005
      );
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setValidationError('');

    if (loadingPayments) {
      const msg = 'Please wait for payment records to finish loading.';
      setValidationError(msg);
      error(msg);
      return;
    }

    if (paymentsLoadError) {
      setValidationError(paymentsLoadError);
      error(paymentsLoadError);
      return;
    }

    // Validate per-item discounts
    for (const row of previewRows) {
      const { itm, origPrice, edit } = row;
      const dType = edit.discount_type;
      if (dType !== 'NONE') {
        const parsed = edit.discount_value === '' ? NaN : Number(edit.discount_value);
        if (Number.isNaN(parsed)) {
          const msg = `Please enter a valid discount value for "${itm.item_name_snapshot}".`;
          setValidationError(msg);
          error(msg);
          return;
        }
        if (parsed < 0) {
          const msg = `Discount for "${itm.item_name_snapshot}" cannot be negative.`;
          setValidationError(msg);
          error(msg);
          return;
        }
        if (dType === 'FIXED' && parsed > origPrice) {
          const msg = `Fixed discount (₹${parsed.toFixed(2)}) for "${itm.item_name_snapshot}" cannot exceed its fee (₹${origPrice.toFixed(2)}).`;
          setValidationError(msg);
          error(msg);
          return;
        }
        if (dType === 'PERCENTAGE' && parsed > 100) {
          const msg = `Percentage discount for "${itm.item_name_snapshot}" cannot exceed 100%.`;
          setValidationError(msg);
          error(msg);
          return;
        }
      }
    }

    // Validate overall discount
    if (overallDiscountType !== 'NONE') {
      if (overallDiscountValue === '' || Number.isNaN(parsedOverallVal)) {
        const msg = 'Please enter a valid Overall Discount value (0 or greater).';
        setValidationError(msg);
        error(msg);
        return;
      }
      if (parsedOverallVal < 0) {
        const msg = 'Overall discount cannot be negative.';
        setValidationError(msg);
        error(msg);
        return;
      }
      if (overallDiscountType === 'FIXED' && parsedOverallVal > previewSubtotal) {
        const msg = `Overall discount (₹${parsedOverallVal.toFixed(2)}) cannot exceed the invoice subtotal (₹${previewSubtotal.toFixed(2)}).`;
        setValidationError(msg);
        error(msg);
        return;
      }
      if (overallDiscountType === 'PERCENTAGE' && parsedOverallVal > 100) {
        const msg = 'Overall percentage discount cannot exceed 100%.';
        setValidationError(msg);
        error(msg);
        return;
      }
    }

    // Validate payment rows
    const changedPayments = [];
    for (const p of payments) {
      const edit = paymentEdits[p.id] || { amount: '', parts: [] };
      const rawAmt = String(edit.amount ?? '').trim();
      const newAmt = rawAmt === '' ? NaN : roundMoney(Number(rawAmt));
      if (Number.isNaN(newAmt) || newAmt <= 0) {
        const msg = `Please enter a valid payment amount greater than ₹0 for receipt ${p.payment_number}.`;
        setValidationError(msg);
        error(msg);
        return;
      }

      const isSplit = (isSplitPayment(p) || p.payment_mode === 'SPLIT') && (edit.parts || []).length > 0;
      if (isSplit) {
        let partsSum = 0;
        for (const pt of edit.parts) {
          const ptAmt = pt.amount === '' ? NaN : roundMoney(Number(pt.amount));
          if (Number.isNaN(ptAmt) || ptAmt <= 0) {
            const msg = `Each split part amount for ${p.payment_number} must be greater than ₹0.`;
            setValidationError(msg);
            error(msg);
            return;
          }
          partsSum = roundMoney(partsSum + ptAmt);
        }
        if (Math.abs(partsSum - newAmt) >= 0.005) {
          const msg = `Split payment parts for ${p.payment_number} (₹${partsSum.toFixed(2)}) must add up to ₹${newAmt.toFixed(2)}.`;
          setValidationError(msg);
          error(msg);
          return;
        }
      }

      const origAmt = roundMoney(Number(p.amount || 0));
      const partsChanged =
        isSplit &&
        edit.parts.some(
          (pt, idx) =>
            Math.abs(roundMoney(Number(pt.amount)) - roundMoney(Number(p.parts?.[idx]?.amount || 0))) >= 0.005
        );

      if (Math.abs(newAmt - origAmt) >= 0.005 || partsChanged) {
        changedPayments.push({
          payment: p,
          newAmt,
          origAmt,
          isSplit,
          parts: edit.parts,
          delta: roundMoney(newAmt - origAmt),
        });
      }
    }

    // Validate waive amount
    if (isWaiveInvalid) {
      const msg = 'Waive amount cannot be negative.';
      setValidationError(msg);
      error(msg);
      return;
    }
    if (waiveExceedsDue) {
      const msg = `Waive amount (₹${validNewWaive.toFixed(2)}) cannot exceed remaining due after your edits (₹${remainingDueAfterEdits.toFixed(2)}).`;
      setValidationError(msg);
      error(msg);
      return;
    }

    const discountDirty = hasDiscountChanged();
    if (!discountDirty && changedPayments.length === 0 && validNewWaive <= 0) {
      const msg = 'No changes detected. Please modify a discount, payment amount, or waive amount.';
      setValidationError(msg);
      error(msg);
      return;
    }

    const cleanReason = editReason.trim();
    if (!cleanReason) {
      const msg = 'Reason for editing is mandatory. Please explain why the invoice is being changed.';
      setValidationError(msg);
      error(msg);
      return;
    }
    if (cleanReason.length < 3) {
      const msg = 'Reason for editing must be at least 3 characters long.';
      setValidationError(msg);
      error(msg);
      return;
    }

    const discountPayload = {
      overall_discount_type: overallDiscountType,
      overall_discount_value: overallDiscountType === 'NONE' ? 0 : roundMoney(parsedOverallVal),
      items: previewRows.map(({ itm, edit }) => ({
        item_id: itm.id,
        discount_type: edit.discount_type,
        discount_value: edit.discount_type === 'NONE' ? 0 : roundMoney(Number(edit.discount_value)),
      })),
      edit_reason: cleanReason,
    };

    // Apply decreases before increases so reduced payments free up balance cap first
    const orderedPaymentChanges = [...changedPayments].sort((a, b) => a.delta - b.delta);

    const savedSteps = [];
    setSubmitting(true);
    try {
      // 1. Discount PATCH if any discount changed
      if (discountDirty) {
        await admissionApi.updateDiscount(admission.id, discountPayload);
        savedSteps.push('Discounts updated');
        setDiscountBaseline({
          items: { ...itemEdits },
          overallType: overallDiscountType,
          overallValue: overallDiscountType === 'NONE' ? '' : formatCleanNumber(parsedOverallVal),
        });
      }

      // 2. Payment PUT call(s) if any payment amount changed and/or waive > 0
      if (orderedPaymentChanges.length > 0) {
        for (let idx = 0; idx < orderedPaymentChanges.length; idx += 1) {
          const item = orderedPaymentChanges[idx];
          const isLast = idx === orderedPaymentChanges.length - 1;
          const pPayload = {
            amount: item.newAmt,
            payment_mode: item.payment.payment_mode,
            edit_reason: cleanReason,
          };
          if (item.isSplit) {
            pPayload.parts = item.parts.map((pt) => ({
              mode: pt.mode,
              amount: roundMoney(Number(pt.amount)),
            }));
          }
          if (isLast && validNewWaive > 0) {
            pPayload.waive_amount = validNewWaive;
          }

          const updatedPayment = await paymentApi.update(item.payment.id, pPayload);
          setPayments((prev) =>
            prev.map((row) => (row.id === item.payment.id ? updatedPayment : row))
          );
          savedSteps.push(`Payment ${item.payment.payment_number} updated to ₹${item.newAmt.toFixed(2)}`);
          if (isLast && validNewWaive > 0) {
            savedSteps.push(`Waived ₹${validNewWaive.toFixed(2)}`);
            setWaiveAmount('0');
          }
        }
      } else if (validNewWaive > 0) {
        if (payments.length > 0) {
          const targetPayment = payments[0];
          const isSplit =
            (isSplitPayment(targetPayment) || targetPayment.payment_mode === 'SPLIT') &&
            Array.isArray(targetPayment.parts) &&
            targetPayment.parts.length > 0;
          const pPayload = {
            amount: roundMoney(Number(targetPayment.amount)),
            payment_mode: targetPayment.payment_mode,
            edit_reason: cleanReason,
            waive_amount: validNewWaive,
          };
          if (isSplit) {
            pPayload.parts = targetPayment.parts.map((pt) => ({
              mode: pt.mode,
              amount: roundMoney(Number(pt.amount)),
            }));
          }
          const updatedPayment = await paymentApi.update(targetPayment.id, pPayload);
          setPayments((prev) =>
            prev.map((row) => (row.id === targetPayment.id ? updatedPayment : row))
          );
          savedSteps.push(`Waived ₹${validNewWaive.toFixed(2)}`);
          setWaiveAmount('0');
        } else {
          await admissionApi.waiveDue(admission.id, {
            reason: cleanReason,
            amount: validNewWaive,
          });
          savedSteps.push(`Waived ₹${validNewWaive.toFixed(2)}`);
          setWaiveAmount('0');
        }
      }

      success(`Invoice ${admission.purchase_transaction_id || admission.admission_number} updated successfully`);
      await onSuccess?.();
      onClose();
    } catch (err) {
      const rawMsg = err?.response?.data?.detail || err.message || 'Failed to update invoice';
      if (savedSteps.length > 0) {
        const partialMsg = `${rawMsg} (Already saved: ${savedSteps.join('; ')})`;
        setValidationError(partialMsg);
        error(partialMsg);
        await onSuccess?.();
      } else {
        setValidationError(rawMsg);
        error(rawMsg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Invoice"
      subtitle={`${admission.purchase_transaction_id || admission.admission_number} • ${admission.student_name_snapshot || 'Student'}`}
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4 edit-invoice-modal">
        <style>{`
          .edit-invoice-modal input[type='number']::-webkit-outer-spin-button,
          .edit-invoice-modal input[type='number']::-webkit-inner-spin-button {
            -webkit-appearance: none;
            margin: 0;
          }
          .edit-invoice-modal input[type='number'] {
            -moz-appearance: textfield;
            appearance: textfield;
          }
        `}</style>
        {/* Compact Invoice Context Bar */}
        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="font-mono font-bold text-black">
              {admission.purchase_transaction_id || admission.admission_number}
            </span>
            <span className="text-slate-600">
              Date: <strong className="text-black">{formatIndianDate(admission.admission_date)}</strong>
            </span>
          </div>
          <div className="flex items-center gap-3 text-slate-700">
            <span>
              Amount Paid: <strong className="font-mono text-emerald-800">₹{previewAmountPaid.toFixed(2)}</strong>
            </span>
            <span>
              Written Off: <strong className="font-mono text-slate-800">₹{previewWrittenOff.toFixed(2)}</strong>
            </span>
          </div>
        </div>

        {/* Step 3 Mirror Card */}
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3.5">
          <div className="border-b border-slate-100 pb-2">
            <h2 className="text-sm font-bold text-black">Edit Invoice Adjustments</h2>
            <p className="text-[11px] text-slate-500">
              Edit discounts, payment amounts, and due waiver
            </p>
          </div>

          {/* A. Individual Subject Discounts */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-xs font-bold text-black uppercase tracking-wider block">
                A. Individual Subject Discounts
              </span>
              <span className="text-[10px] text-slate-500 font-medium">
                Course fees &amp; duration are read-only
              </span>
            </div>

            <div className="space-y-2">
              {previewRows.map(({ itm, origPrice, edit, itemDiscAmt }, idx) => {
                const isNone = edit.discount_type === 'NONE';
                const monthsLabel = getReadOnlyMonthsLabel(itm, admission);
                return (
                  <div
                    key={itm.id || idx}
                    className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-black block truncate">{itm.item_name_snapshot}</span>
                      <div className="text-[11px] text-slate-500 font-mono flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>Base Fee: ₹{origPrice.toFixed(2)}</span>
                        {monthsLabel !== '—' && (
                          <span className="text-slate-400">• {monthsLabel}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        aria-label={`Discount type for ${itm.item_name_snapshot}`}
                        value={edit.discount_type}
                        onChange={(e) => handleItemTypeChange(itm.id, e.target.value)}
                        className="h-8 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-black font-medium focus:outline-none focus:border-odoo-600"
                      >
                        <option value="NONE">No Discount</option>
                        <option value="PERCENTAGE">Percentage (%)</option>
                        <option value="FIXED">Fixed (₹)</option>
                      </select>

                      <input
                        aria-label={`Discount value for ${itm.item_name_snapshot}`}
                        type="number"
                        step="0.01"
                        min="0"
                        max={edit.discount_type === 'PERCENTAGE' ? 100 : origPrice}
                        disabled={isNone}
                        value={isNone ? '' : edit.discount_value}
                        onChange={(e) => handleItemValueChange(itm.id, e.target.value)}
                        placeholder={
                          edit.discount_type === 'PERCENTAGE'
                            ? '%'
                            : edit.discount_type === 'FIXED'
                            ? '₹'
                            : '—'
                        }
                        className="w-24 h-8 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-black font-mono font-bold text-right disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:border-odoo-600"
                      />

                      <span className="text-[11px] font-mono font-semibold text-emerald-700 min-w-[74px] text-right whitespace-nowrap">
                        {itemDiscAmt > 0 ? `−₹${itemDiscAmt.toFixed(2)}` : '₹0.00'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* B. Overall Admission Discount */}
          <div className="pt-2 border-t border-slate-100">
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-black">
                  B. Overall Admission Discount
                </label>
                <span className="text-xs font-mono font-bold text-emerald-700">
                  {previewOverallDiscount > 0 ? `−₹${previewOverallDiscount.toFixed(2)}` : '₹0.00'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Overall discount type"
                  value={overallDiscountType}
                  onChange={(e) => handleOverallTypeChange(e.target.value)}
                  className="h-8 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-black font-medium focus:outline-none focus:border-odoo-600"
                >
                  <option value="NONE">No Overall Discount</option>
                  <option value="FIXED">Fixed (₹)</option>
                  <option value="PERCENTAGE">Percentage (%)</option>
                </select>

                <div className="relative">
                  <span className="text-xs font-mono font-semibold text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                    {overallDiscountType === 'PERCENTAGE' ? '%' : '₹'}
                  </span>
                  <input
                    aria-label="Overall discount value"
                    type="number"
                    step="0.01"
                    min="0"
                    max={overallDiscountType === 'PERCENTAGE' ? 100 : previewSubtotal}
                    disabled={overallDiscountType === 'NONE'}
                    value={overallDiscountType === 'NONE' ? '' : overallDiscountValue}
                    onChange={(e) => {
                      setOverallDiscountValue(e.target.value);
                      if (validationError) setValidationError('');
                    }}
                    placeholder={overallDiscountType === 'PERCENTAGE' ? '%' : '0.00'}
                    className="w-28 h-8 pl-6 pr-2 py-1 rounded border border-slate-300 bg-white text-xs text-black font-mono font-bold text-right disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:border-odoo-600"
                  />
                </div>
              </div>
              <p className="text-[10px] text-slate-500">
                Applied proportionally across items after individual discounts
              </p>
            </div>
          </div>

          {/* C. Amount Paid */}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-xs font-bold text-black uppercase tracking-wider block">
                C. Amount Paid
              </span>
              <span className="text-[10px] text-slate-500 font-medium">
                {loadingPayments
                  ? 'Loading payments...'
                  : `${payments.length} payment(s) • Receipt dates are read-only`}
              </span>
            </div>

            {loadingPayments ? (
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500">
                Loading payment records...
              </div>
            ) : paymentsLoadError ? (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 font-medium">
                {paymentsLoadError}
              </div>
            ) : payments.length === 0 ? (
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500">
                No payments recorded for this invoice yet.
              </div>
            ) : (
              <div className="space-y-2">
                {payments.map((p) => {
                  const pEdit = paymentEdits[p.id] || { amount: '', parts: [] };
                  const editParts = pEdit.parts || [];
                  const isSplit =
                    (isSplitPayment(p) || p.payment_mode === 'SPLIT') && editParts.length > 0;
                  const modeLabel = isSplit
                    ? formatPaymentModeSummary(p)
                    : getPaymentModeLabel(p.payment_mode);
                  const partsSum = roundMoney(
                    editParts.reduce((sum, pt) => {
                      const val = Number(pt.amount);
                      return sum + (!Number.isNaN(val) && val > 0 ? val : 0);
                    }, 0)
                  );
                  const rowTotalNum = Number(pEdit.amount || 0);
                  const partsMatch =
                    !isSplit ||
                    (rowTotalNum > 0 && Math.abs(partsSum - roundMoney(rowTotalNum)) < 0.005);

                  return (
                    <div
                      key={p.id}
                      className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-black block truncate">
                            {p.payment_number}
                          </span>
                          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>{formatIndianDate(p.payment_date)}</span>
                            <span className="text-slate-400">• {modeLabel}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="relative">
                            <span className="text-xs font-mono font-semibold text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                              ₹
                            </span>
                            <input
                              aria-label={`Amount paid for ${p.payment_number}`}
                              type="number"
                              step="0.01"
                              min="0.01"
                              value={pEdit.amount}
                              onChange={(e) => handlePaymentAmountChange(p.id, e.target.value)}
                              className="w-28 h-8 pl-6 pr-2 py-1 rounded border border-slate-300 bg-white text-xs text-black font-mono font-bold text-right focus:outline-none focus:border-odoo-600"
                            />
                          </div>
                        </div>
                      </div>

                      {isSplit && (
                        <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-slate-600">Split Parts</span>
                            <span
                              className={`font-mono font-semibold ${
                                partsMatch ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              Sum: ₹{partsSum.toFixed(2)}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {editParts.map((pt, ptIdx) => (
                              <div key={pt.id || `${pt.mode}-${ptIdx}`} className="flex items-center gap-1.5">
                                <span className="text-[11px] font-medium text-slate-700 w-24 truncate">
                                  {getPaymentModeLabel(pt.mode)}
                                </span>
                                <div className="relative flex-1">
                                  <span className="text-[11px] font-mono text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none">
                                    ₹
                                  </span>
                                  <input
                                    aria-label={`${getPaymentModeLabel(pt.mode)} part amount for ${p.payment_number}`}
                                    type="number"
                                    step="0.01"
                                    min="0.01"
                                    value={pt.amount}
                                    onChange={(e) =>
                                      handlePaymentPartAmountChange(p.id, ptIdx, e.target.value)
                                    }
                                    className="w-full h-7 pl-5 pr-2 py-0.5 rounded border border-slate-300 bg-white text-[11px] text-black font-mono font-bold text-right focus:outline-none focus:border-odoo-600"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* D. Waive Due */}
          <div className="pt-2 border-t border-slate-100">
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="edit-invoice-waive-due"
                  className="block text-xs font-bold text-black uppercase tracking-wider"
                >
                  D. Waive Due
                </label>
                <span className="text-xs font-mono font-bold text-emerald-700">
                  {validNewWaive > 0 ? `−₹${validNewWaive.toFixed(2)}` : '₹0.00'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <span className="text-xs font-mono font-semibold text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                    ₹
                  </span>
                  <input
                    id="edit-invoice-waive-due"
                    aria-label="New waive due amount"
                    type="number"
                    step="0.01"
                    min="0"
                    value={waiveAmount}
                    onChange={(e) => {
                      setWaiveAmount(e.target.value);
                      if (validationError) setValidationError('');
                    }}
                    placeholder="0"
                    className={`w-32 h-8 pl-6 pr-2 py-1 rounded border bg-white text-xs text-black font-mono font-bold text-right focus:outline-none focus:border-odoo-600 ${
                      isWaiveInvalid || waiveExceedsDue ? 'border-rose-400' : 'border-slate-300'
                    }`}
                  />
                </div>
                <span className="text-[11px] text-slate-600">
                  New waive amount (existing written off: <strong className="font-mono">₹{existingWrittenOff.toFixed(2)}</strong>)
                </span>
              </div>
              <p
                className={`text-[10px] font-medium ${
                  isWaiveInvalid || waiveExceedsDue ? 'text-rose-700' : 'text-slate-500'
                }`}
              >
                Remaining due after your edits: ₹{remainingDueAfterEdits.toFixed(2)} — waive cannot exceed it
              </p>
            </div>
          </div>

          {/* Itemized Net Pricing Preview */}
          <div className="bg-slate-100 border border-slate-300 rounded-lg p-3 space-y-2">
            <div className="text-xs font-bold text-black flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Calculator className="w-4 h-4 text-odoo-600" />
                Itemized Net Pricing Preview
              </span>
              <span className="text-[11px] text-slate-600 font-normal">
                {previewRows.length} Course Item(s)
              </span>
            </div>

            {previewRows.length > 0 && (
              <div className="bg-white rounded border border-slate-200 divide-y divide-slate-100 text-xs">
                {previewRows.map((row, idx) => (
                  <div key={row.itm.id || idx} className="p-2.5 flex items-center justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <span className="font-bold text-black block truncate">{row.itm.item_name_snapshot}</span>
                      <div className="text-[11px] text-slate-600 flex items-center gap-2 flex-wrap">
                        <span>Base: ₹{row.origPrice.toFixed(2)}</span>
                        {row.itemDiscAmt > 0 && (
                          <span className="text-emerald-800 font-semibold">
                            • Individual discount: −₹{row.itemDiscAmt.toFixed(2)}
                          </span>
                        )}
                        {row.overallDiscShare > 0 && (
                          <span className="text-emerald-800 font-semibold">
                            • Overall discount: −₹{row.overallDiscShare.toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-mono font-black text-black text-xs block">
                        ₹{row.netItemFee.toFixed(2)}
                      </span>
                      <span className="text-[10px] text-slate-500">Net Item Fee</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="bg-white rounded border border-slate-200 p-2.5 text-xs space-y-1">
              <div className="flex justify-between text-slate-600">
                <span>Gross Subtotal:</span>
                <span className="font-mono text-black font-semibold">₹{previewSubtotal.toFixed(2)}</span>
              </div>
              {previewIndividualDiscount > 0 && (
                <div className="flex justify-between text-emerald-800 font-semibold">
                  <span>Individual Subject Discounts:</span>
                  <span className="font-mono">−₹{previewIndividualDiscount.toFixed(2)}</span>
                </div>
              )}
              {previewOverallDiscount > 0 && (
                <div className="flex justify-between text-emerald-800 font-semibold">
                  <span>Overall Admission Discount:</span>
                  <span className="font-mono">−₹{previewOverallDiscount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-emerald-900 font-bold border-t border-slate-200 pt-1">
                <span>Total Discount:</span>
                <span className="font-mono">
                  {previewTotalDiscount > 0 ? `−₹${previewTotalDiscount.toFixed(2)}` : '₹0.00'}
                </span>
              </div>
              {gstEnabled && (
                <div className="flex justify-between text-slate-600">
                  <span>GST ({gstRate}%):</span>
                  <span className="font-mono text-black">₹{previewGst.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-300 pt-1 text-sm font-bold text-black">
                <span>New Total Payable:</span>
                <span className="font-mono text-base font-black text-odoo-700">
                  ₹{previewTotalPayable.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between text-slate-700 font-semibold">
                <span>New Amount Paid:</span>
                <span className="font-mono text-emerald-800">₹{previewAmountPaid.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-700 font-semibold">
                <span>
                  Written Off{' '}
                  <span className="text-[11px] font-normal text-slate-500">
                    (₹{existingWrittenOff.toFixed(2)} + ₹{validNewWaive.toFixed(2)})
                  </span>
                  :
                </span>
                <span className="font-mono text-slate-800">₹{previewWrittenOff.toFixed(2)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1 font-bold text-xs">
                <span className={previewBalanceDue > 0 ? 'text-rose-700' : 'text-emerald-800'}>
                  New Balance Due:
                </span>
                <span className={`font-mono ${previewBalanceDue > 0 ? 'text-rose-700' : 'text-emerald-800'}`}>
                  ₹{previewBalanceDue.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Mandatory Edit Reason */}
        <div>
          <label className="block text-xs font-bold text-black mb-1">
            Reason for Editing <span className="text-rose-600">*</span>
          </label>
          <textarea
            value={editReason}
            onChange={(e) => {
              setEditReason(e.target.value);
              if (validationError) setValidationError('');
            }}
            placeholder="e.g. Approved sibling scholarship discount / corrected payment amount / waived remaining balance"
            rows={2}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-black bg-white focus:outline-none focus:ring-2 focus:ring-odoo-500/30 focus:border-odoo-600"
            required
          />
          <span className="text-[10px] text-slate-500 block mt-0.5">
            Every discount, payment, and waiver change is permanently recorded in the audit log.
          </span>
        </div>

        {/* Clear Validation / API Error Banner */}
        {validationError && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        {/* Footer Actions */}
        <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={loadingPayments}
            icon={Edit2}
          >
            Save Changes
          </Button>
        </div>
      </form>
    </Modal>
  );
}
