import React, { useState, useEffect } from 'react';
import { AlertCircle, Edit2, Tag } from 'lucide-react';
import Modal from '../common/Modal';
import Button from '../common/Button';
import { admissionApi } from '../../services/allApis';
import { useToast } from '../../context/ToastContext';
import { computeRollingCycle, formatIndianDate, parseLocalDate } from '../../utils/dateCycleUtils';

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

function formatGivenDiscount(type, value, amount) {
  const normType = (type || 'NONE').toUpperCase();
  const numVal = Number(value || 0);
  const numAmt = Number(amount || 0);

  if (normType === 'PERCENTAGE' && (numVal > 0 || numAmt > 0)) {
    return `${formatCleanNumber(numVal)}% (−₹${numAmt.toFixed(2)})`;
  }
  if (normType === 'FIXED' && (numVal > 0 || numAmt > 0)) {
    return `Fixed ₹${formatCleanNumber(numVal)} (−₹${numAmt.toFixed(2)})`;
  }
  if (numAmt > 0) {
    return `Fixed ₹${formatCleanNumber(numAmt)} (−₹${numAmt.toFixed(2)})`;
  }
  return 'None (₹0.00)';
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
      discount_value: dType === 'NONE' ? '0' : String(dVal),
    };
  });
  return map;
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
  const [overallDiscountValue, setOverallDiscountValue] = useState('0');
  const [editReason, setEditReason] = useState('');
  const [validationError, setValidationError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (admission && isOpen) {
      setItemEdits(buildInitialItemEdits(admission));

      let ovType = (admission.overall_discount_type || 'NONE').toUpperCase();
      let ovVal = Number(admission.overall_discount_value ?? admission.overall_discount_amount ?? 0);
      if (ovType === 'NONE' && Number(admission.overall_discount_amount || 0) > 0) {
        ovType = 'FIXED';
        ovVal = Number(admission.overall_discount_amount);
      }
      setOverallDiscountType(ovType);
      setOverallDiscountValue(ovType === 'NONE' ? '0' : String(ovVal));
      setEditReason('');
      setValidationError('');
    }
  }, [admission, isOpen]);

  if (!admission) return null;

  const items = admission.items || [];
  const subtotal = Number(admission.subtotal || 0);
  const currentIndividualDiscount = Number(admission.individual_discount_total || 0);
  const currentOverallDiscountAmount = Number(admission.overall_discount_amount || 0);
  const gstEnabled = Boolean(admission.gst_enabled);
  const gstRate = Number(admission.gst_rate || 0);
  const amountPaid = Number(admission.amount_paid || 0);
  const writtenOff = Number(admission.written_off_amount || 0);

  const handleItemTypeChange = (itemId, nextType) => {
    setItemEdits((prev) => {
      const current = prev[itemId] || { discount_type: 'NONE', discount_value: '0' };
      return {
        ...prev,
        [itemId]: {
          discount_type: nextType,
          discount_value: nextType === 'NONE' ? '0' : current.discount_value,
        },
      };
    });
    if (validationError) setValidationError('');
  };

  const handleItemValueChange = (itemId, nextVal) => {
    setItemEdits((prev) => {
      const current = prev[itemId] || { discount_type: 'FIXED', discount_value: '0' };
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
      setOverallDiscountValue('0');
    }
    if (validationError) setValidationError('');
  };

  // Live preview calculations mirroring backend calculate_admission_financials + additive GST
  const previewRows = items.map((itm) => {
    const origPrice = Number(itm.original_price || 0);
    const edit = itemEdits[itm.id] || {
      discount_type: (itm.discount_type || 'NONE').toUpperCase(),
      discount_value: String(Number(itm.discount_value || 0)),
    };
    const itemDiscAmt = computeItemDiscountAmount(origPrice, edit.discount_type, edit.discount_value);
    const afterInd = Math.max(0, roundMoney(origPrice - itemDiscAmt));
    return {
      itm,
      origPrice,
      edit,
      itemDiscAmt,
      afterInd,
    };
  });

  const previewIndividualDiscount = roundMoney(
    previewRows.reduce((sum, row) => sum + row.itemDiscAmt, 0)
  );
  const subtotalAfterIndividual = Math.max(0, roundMoney(subtotal - previewIndividualDiscount));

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

  const previewTotalDiscount = roundMoney(previewIndividualDiscount + previewOverallDiscount);
  const previewCharges = Math.max(0, roundMoney(subtotal - previewTotalDiscount));
  const previewGst = gstEnabled
    ? roundMoney(previewCharges * (gstRate / 100))
    : 0;
  const previewTotalPayable = roundMoney(previewCharges + previewGst);
  const previewBalanceDue = Math.max(0, roundMoney(previewTotalPayable - amountPaid - writtenOff));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setValidationError('');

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
      if (overallDiscountType === 'FIXED' && parsedOverallVal > subtotal) {
        const msg = `Overall discount (₹${parsedOverallVal.toFixed(2)}) cannot exceed the invoice subtotal (₹${subtotal.toFixed(2)}).`;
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

    const cleanReason = editReason.trim();
    if (!cleanReason) {
      const msg = 'Reason for editing is mandatory. Please explain why the discount is being changed.';
      setValidationError(msg);
      error(msg);
      return;
    }

    const payload = {
      overall_discount_type: overallDiscountType,
      overall_discount_value: overallDiscountType === 'NONE' ? 0 : roundMoney(parsedOverallVal),
      items: previewRows.map(({ itm, edit }) => ({
        item_id: itm.id,
        discount_type: edit.discount_type,
        discount_value: edit.discount_type === 'NONE' ? 0 : roundMoney(Number(edit.discount_value)),
      })),
      edit_reason: cleanReason,
    };

    setSubmitting(true);
    try {
      const updated = await admissionApi.updateDiscount(admission.id, payload);
      success(`Discount updated for ${admission.purchase_transaction_id || admission.admission_number}`);
      await onSuccess?.(updated);
      onClose();
    } catch (err) {
      const msg = err?.response?.data?.detail || err.message || 'Failed to update invoice discount';
      setValidationError(msg);
      error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Invoice Discount"
      subtitle={`${admission.purchase_transaction_id || admission.admission_number} • ${admission.student_name_snapshot || 'Student'}`}
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {/* Invoice Summary Header */}
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-mono font-bold text-black">
              {admission.purchase_transaction_id || admission.admission_number}
            </span>
            <span className="text-slate-600 font-medium">
              Invoice Date: <strong className="text-black">{formatIndianDate(admission.admission_date)}</strong>
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-700">
            <span>Subtotal (Course Fees):</span>
            <span className="font-mono font-bold text-black">₹{subtotal.toFixed(2)}</span>
          </div>
          <div className="flex items-center justify-between text-slate-700">
            <span>Current Subject-level Discounts:</span>
            <span className="font-mono font-semibold text-emerald-700">
              {currentIndividualDiscount > 0 ? `−₹${currentIndividualDiscount.toFixed(2)}` : '₹0.00'}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-700">
            <span>Current Overall Discount:</span>
            <span className="font-mono font-semibold text-emerald-700">
              {formatGivenDiscount(
                admission.overall_discount_type,
                admission.overall_discount_value,
                currentOverallDiscountAmount
              )}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-700">
            <span>Amount Paid So Far:</span>
            <span className="font-mono font-bold text-emerald-800">₹{amountPaid.toFixed(2)}</span>
          </div>
        </div>

        {/* Billed Courses & Individual Subject Discounts */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
              Billed Courses &amp; Per-Subject Discounts
            </span>
            <span className="text-[10px] text-slate-500 font-medium">
              Course fees &amp; duration are read-only • Edit each subject&apos;s discount below
            </span>
          </div>
          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[540px]">
              <thead className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200">
                <tr>
                  <th className="p-2">Course / Subject</th>
                  <th className="p-2 text-center whitespace-nowrap">Months</th>
                  <th className="p-2 text-right whitespace-nowrap">Fee (₹)</th>
                  <th className="p-2">Discount (Given &amp; Edit)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {previewRows.map(({ itm, origPrice, edit, itemDiscAmt, afterInd }, idx) => {
                  const givenLabel = formatGivenDiscount(
                    itm.discount_type,
                    itm.discount_value,
                    itm.discount_amount
                  );
                  const isNone = edit.discount_type === 'NONE';
                  return (
                    <tr key={itm.id || idx} className="align-top">
                      <td className="p-2">
                        <span className="font-semibold text-black block">{itm.item_name_snapshot}</span>
                        {(itm.valid_from || admission.valid_from) && (itm.valid_to || admission.valid_to) && (
                          <span className="text-[10px] text-slate-500 font-mono">
                            {itm.valid_from || admission.valid_from} → {itm.valid_to || admission.valid_to}
                          </span>
                        )}
                      </td>
                      <td className="p-2 text-center font-mono text-slate-700 font-semibold whitespace-nowrap">
                        {getReadOnlyMonthsLabel(itm, admission)}
                      </td>
                      <td className="p-2 text-right font-mono font-bold text-black whitespace-nowrap">
                        ₹{origPrice.toFixed(2)}
                      </td>
                      <td className="p-2 space-y-1.5 min-w-[230px]">
                        <div className="text-[11px] font-medium text-slate-700 flex items-center justify-between gap-2">
                          <span>
                            Given:{' '}
                            <strong className={Number(itm.discount_amount || 0) > 0 ? 'text-emerald-700 font-mono' : 'text-slate-600'}>
                              {givenLabel}
                            </strong>
                          </span>
                          <span className="text-[10px] font-mono text-slate-600">
                            Net: ₹{afterInd.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`Discount type for ${itm.item_name_snapshot}`}
                            value={edit.discount_type}
                            onChange={(e) => handleItemTypeChange(itm.id, e.target.value)}
                            className="h-8 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-black font-medium focus:outline-none focus:ring-2 focus:ring-odoo-500/30 focus:border-odoo-600"
                          >
                            <option value="NONE">None</option>
                            <option value="FIXED">Fixed (₹)</option>
                            <option value="PERCENTAGE">Percentage (%)</option>
                          </select>
                          <input
                            aria-label={`Discount value for ${itm.item_name_snapshot}`}
                            type="number"
                            step="0.01"
                            min="0"
                            max={edit.discount_type === 'PERCENTAGE' ? 100 : origPrice}
                            disabled={isNone}
                            value={isNone ? '0' : edit.discount_value}
                            onChange={(e) => handleItemValueChange(itm.id, e.target.value)}
                            placeholder={edit.discount_type === 'PERCENTAGE' ? '%' : '₹'}
                            className="w-24 h-8 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-black font-mono font-bold text-right disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-odoo-500/30 focus:border-odoo-600"
                          />
                          <span className="text-[11px] font-mono font-semibold text-emerald-700 whitespace-nowrap">
                            {itemDiscAmt > 0 ? `−₹${itemDiscAmt.toFixed(2)}` : '₹0.00'}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Editable Field: Overall Discount */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <label className="block text-xs font-bold text-black">
              Overall Invoice Discount
            </label>
            <span className="text-[11px] font-medium text-slate-700">
              Current:{' '}
              <strong className={currentOverallDiscountAmount > 0 ? 'text-emerald-700 font-mono' : 'text-slate-600'}>
                {formatGivenDiscount(
                  admission.overall_discount_type,
                  admission.overall_discount_value,
                  currentOverallDiscountAmount
                )}
              </strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Overall discount type"
              value={overallDiscountType}
              onChange={(e) => handleOverallTypeChange(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-black font-semibold focus:outline-none focus:ring-2 focus:ring-odoo-500/30 focus:border-odoo-600"
            >
              <option value="NONE">None</option>
              <option value="FIXED">Fixed (₹)</option>
              <option value="PERCENTAGE">Percentage (%)</option>
            </select>
            <div className="relative flex-1 min-w-[140px]">
              <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                aria-label="Overall discount value"
                type="number"
                step="0.01"
                min="0"
                max={overallDiscountType === 'PERCENTAGE' ? 100 : subtotal}
                disabled={overallDiscountType === 'NONE'}
                value={overallDiscountType === 'NONE' ? '0' : overallDiscountValue}
                onChange={(e) => {
                  setOverallDiscountValue(e.target.value);
                  if (validationError) setValidationError('');
                }}
                placeholder={overallDiscountType === 'PERCENTAGE' ? '0 - 100%' : '0.00'}
                className="w-full h-9 pl-8 pr-3 py-1.5 text-sm font-mono font-bold border border-slate-300 rounded-lg bg-white text-black disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-odoo-500/30 focus:border-odoo-600"
              />
            </div>
            <span className="text-xs font-mono font-bold text-emerald-700 min-w-[85px] text-right">
              {previewOverallDiscount > 0 ? `−₹${previewOverallDiscount.toFixed(2)}` : '₹0.00'}
            </span>
          </div>
          <span className="text-[10px] text-slate-500 block">
            {overallDiscountType === 'PERCENTAGE'
              ? `Applied on ₹${subtotalAfterIndividual.toFixed(2)} (after subject discounts) • Max: 100%`
              : overallDiscountType === 'FIXED'
              ? `Max allowed: ₹${subtotal.toFixed(2)} (distributed proportionally across subjects)`
              : 'Select Fixed (₹) or Percentage (%) to apply an overall invoice discount'}
          </span>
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
            placeholder="e.g. Approved sibling scholarship discount by Principal"
            rows={2}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-black bg-white focus:outline-none focus:ring-2 focus:ring-odoo-500/30 focus:border-odoo-600"
            required
          />
          <span className="text-[10px] text-slate-500 block mt-0.5">
            Every discount change is permanently recorded in the audit log.
          </span>
        </div>

        {/* Live Totals Preview */}
        <div className="bg-purple-50/70 border border-odoo-200 rounded-lg p-3 text-xs space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-odoo-900 block mb-1">
            Updated Invoice Summary Preview
          </span>
          <div className="flex justify-between text-slate-700">
            <span>Subject-level Discounts:</span>
            <span className="font-mono font-semibold text-emerald-700">−₹{previewIndividualDiscount.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-slate-700">
            <span>Overall Discount:</span>
            <span className="font-mono font-semibold text-emerald-700">−₹{previewOverallDiscount.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-slate-800 font-semibold">
            <span>Total Discount:</span>
            <span className="font-mono font-bold text-emerald-800">−₹{previewTotalDiscount.toFixed(2)}</span>
          </div>
          {gstEnabled && (
            <div className="flex justify-between text-slate-700">
              <span>GST ({gstRate}%):</span>
              <span className="font-mono font-semibold text-black">₹{previewGst.toFixed(2)}</span>
            </div>
          )}
          <div className="flex justify-between font-bold text-black border-t border-odoo-200 pt-1">
            <span>New Total Payable:</span>
            <span className="font-mono">₹{previewTotalPayable.toFixed(2)}</span>
          </div>
          <div className="flex justify-between font-bold">
            <span className={previewBalanceDue > 0 ? 'text-rose-700' : 'text-emerald-800'}>
              New Balance Due:
            </span>
            <span className={`font-mono ${previewBalanceDue > 0 ? 'text-rose-700' : 'text-emerald-800'}`}>
              ₹{previewBalanceDue.toFixed(2)}
            </span>
          </div>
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
          <Button type="submit" variant="primary" loading={submitting} icon={Edit2}>
            Save Discount
          </Button>
        </div>
      </form>
    </Modal>
  );
}
