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

export default function EditDiscountModal({
  isOpen,
  onClose,
  admission,
  onSuccess,
}) {
  const { success, error } = useToast();
  const [overallDiscount, setOverallDiscount] = useState('0');
  const [editReason, setEditReason] = useState('');
  const [validationError, setValidationError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (admission && isOpen) {
      const currentDisc = Number(admission.overall_discount_amount ?? 0);
      setOverallDiscount(String(currentDisc));
      setEditReason('');
      setValidationError('');
    }
  }, [admission, isOpen]);

  if (!admission) return null;

  const subtotal = Number(admission.subtotal || 0);
  const individualDiscount = Number(admission.individual_discount_total || 0);
  const gstEnabled = Boolean(admission.gst_enabled);
  const gstRate = Number(admission.gst_rate || 0);
  const amountPaid = Number(admission.amount_paid || 0);
  const writtenOff = Number(admission.written_off_amount || 0);

  const parsedDiscount = overallDiscount === '' ? NaN : Number(overallDiscount);
  const validDiscountForPreview = !isNaN(parsedDiscount) && parsedDiscount >= 0 ? parsedDiscount : 0;
  const previewTotalDiscount = individualDiscount + validDiscountForPreview;
  const previewCharges = Math.max(0, subtotal - previewTotalDiscount);
  const previewGst = gstEnabled
    ? Math.round(previewCharges * (gstRate / 100) * 100) / 100
    : 0;
  const previewTotalPayable = previewCharges + previewGst;
  const previewBalanceDue = Math.max(0, previewTotalPayable - amountPaid - writtenOff);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setValidationError('');

    if (overallDiscount === '' || isNaN(parsedDiscount)) {
      const msg = 'Please enter a valid Overall Discount amount (0 or greater).';
      setValidationError(msg);
      error(msg);
      return;
    }

    if (parsedDiscount < 0) {
      const msg = 'Overall discount cannot be negative.';
      setValidationError(msg);
      error(msg);
      return;
    }

    if (parsedDiscount > subtotal) {
      const msg = `Overall discount (₹${parsedDiscount.toFixed(2)}) cannot exceed the invoice subtotal (₹${subtotal.toFixed(2)}).`;
      setValidationError(msg);
      error(msg);
      return;
    }

    const cleanReason = editReason.trim();
    if (!cleanReason) {
      const msg = 'Reason for editing is mandatory. Please explain why the discount is being changed.';
      setValidationError(msg);
      error(msg);
      return;
    }

    setSubmitting(true);
    try {
      const updated = await admissionApi.updateDiscount(admission.id, {
        overall_discount: Number(parsedDiscount.toFixed(2)),
        edit_reason: cleanReason,
      });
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
      maxWidth="max-w-lg"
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
          {individualDiscount > 0 && (
            <div className="flex items-center justify-between text-slate-700">
              <span>Subject-level Discounts:</span>
              <span className="font-mono font-semibold text-emerald-700">-₹{individualDiscount.toFixed(2)}</span>
            </div>
          )}
          <div className="flex items-center justify-between text-slate-700">
            <span>Amount Paid So Far:</span>
            <span className="font-mono font-bold text-emerald-800">₹{amountPaid.toFixed(2)}</span>
          </div>
        </div>

        {/* Read-Only Billed Items Reference */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
              Billed Courses & Items (Read-Only Reference)
            </span>
            <span className="text-[10px] text-slate-500 font-medium">
              Course fees &amp; duration cannot be edited here
            </span>
          </div>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200">
                <tr>
                  <th className="p-2">Course / Subject</th>
                  <th className="p-2 text-center">Months</th>
                  <th className="p-2 text-right">Fee (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {(admission.items || []).map((itm, idx) => (
                  <tr key={itm.id || idx}>
                    <td className="p-2">
                      <span className="font-semibold text-black block">{itm.item_name_snapshot}</span>
                      {(itm.valid_from || admission.valid_from) && (itm.valid_to || admission.valid_to) && (
                        <span className="text-[10px] text-slate-500 font-mono">
                          {itm.valid_from || admission.valid_from} → {itm.valid_to || admission.valid_to}
                        </span>
                      )}
                    </td>
                    <td className="p-2 text-center font-mono text-slate-700 font-semibold">
                      {getReadOnlyMonthsLabel(itm, admission)}
                    </td>
                    <td className="p-2 text-right font-mono font-bold text-black">
                      ₹{Number(itm.original_price || 0).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Editable Field: Overall Discount */}
        <div>
          <label className="block text-xs font-bold text-black mb-1">
            Overall Discount (₹) <span className="text-rose-600">*</span>
          </label>
          <div className="relative">
            <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="number"
              step="0.01"
              min="0"
              max={subtotal}
              value={overallDiscount}
              onChange={(e) => {
                setOverallDiscount(e.target.value);
                if (validationError) setValidationError('');
              }}
              placeholder="0.00"
              className="w-full pl-8 pr-3 py-2 text-sm font-mono font-bold border border-slate-300 rounded-lg bg-white text-black focus:outline-none focus:ring-2 focus:ring-odoo-500/30 focus:border-odoo-600"
              required
            />
          </div>
          <span className="text-[10px] text-slate-500 mt-0.5 block">
            Current overall discount: ₹{Number(admission.overall_discount_amount || 0).toFixed(2)} • Max allowed: ₹{subtotal.toFixed(2)}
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
            <span>Total Discount:</span>
            <span className="font-mono font-bold text-emerald-800">-₹{previewTotalDiscount.toFixed(2)}</span>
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
