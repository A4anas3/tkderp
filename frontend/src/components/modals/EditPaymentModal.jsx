import React, { useState } from 'react';
import { Edit3, AlertCircle } from 'lucide-react';
import Modal from '../common/Modal';
import Input from '../common/Input';
import Select from '../common/Select';
import Button from '../common/Button';
import { paymentApi } from '../../services/allApis';
import { useToast } from '../../context/ToastContext';
import { formatPaymentModeSummary, getPaymentModeLabel, isSplitPayment } from '../../utils/paymentModeUtils';

const mapPaymentParts = (payment) =>
  Array.isArray(payment?.parts)
    ? payment.parts.map((pt) => ({
        id: pt.id,
        mode: pt.mode,
        amount: String(pt.amount),
        reference: pt.reference || null,
      }))
    : [];

export default function EditPaymentModal({
  isOpen,
  onClose,
  payment,
  onSuccess,
}) {
  const { success, error } = useToast();
  const [amount, setAmount] = useState(payment ? String(payment.amount) : '');
  const [paymentMode, setPaymentMode] = useState(payment ? payment.payment_mode : 'CASH');
  const [parts, setParts] = useState(() => mapPaymentParts(payment));
  const [reference, setReference] = useState(payment ? payment.transaction_reference || '' : '');
  const [notes, setNotes] = useState(payment ? payment.notes || '' : '');
  const [editReason, setEditReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Sync state if payment changes
  React.useEffect(() => {
    if (payment) {
      setAmount(String(payment.amount));
      setPaymentMode(payment.payment_mode);
      setParts(mapPaymentParts(payment));
      setReference(payment.transaction_reference || '');
      setNotes(payment.notes || '');
      setEditReason('');
    }
  }, [payment, isOpen]);

  if (!payment) return null;

  const isCurrentlySplit = isSplitPayment(payment) || payment.payment_mode === 'SPLIT';
  const isKeepingSplit = isCurrentlySplit && paymentMode === 'SPLIT' && parts.length > 0;

  const parsedTotal = parseFloat(amount);
  const hasValidTotal = !isNaN(parsedTotal) && parsedTotal > 0;
  const targetTotal = hasValidTotal ? Math.round(parsedTotal * 100) / 100 : 0;
  const formatTotalDisplay = (val) => (Number.isInteger(val) ? String(val) : val.toFixed(2));

  const roundedPartsSum =
    Math.round(
      parts.reduce((acc, pt) => {
        const val = parseFloat(pt.amount);
        return acc + (isNaN(val) ? 0 : Math.round(val * 100) / 100);
      }, 0) * 100
    ) / 100;
  const hasInvalidPartAmount = parts.some((pt) => {
    const val = parseFloat(pt.amount);
    return isNaN(val) || val <= 0;
  });
  const partsSumMatches = hasValidTotal && Math.abs(roundedPartsSum - targetTotal) < 0.005;
  const canSubmitParts = !isKeepingSplit || (partsSumMatches && !hasInvalidPartAmount);

  const handlePartAmountChange = (index, val) => {
    setParts((prev) =>
      prev.map((pt, idx) => (idx === index ? { ...pt, amount: val } : pt))
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const newAmt = parseFloat(amount);

    if (isNaN(newAmt) || newAmt <= 0) {
      error('Please enter a valid payment amount greater than 0');
      return;
    }

    if (isKeepingSplit) {
      if (!partsSumMatches) {
        error(`Parts must add up to ₹${formatTotalDisplay(targetTotal)}`);
        return;
      }
      if (hasInvalidPartAmount) {
        error('Each split part amount must be greater than 0');
        return;
      }
    }

    if (!editReason.trim()) {
      error('Please provide a mandatory reason for editing this payment record');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        amount: newAmt,
        payment_mode: paymentMode,
        transaction_reference: reference.trim() || null,
        notes: notes.trim() || null,
        edit_reason: editReason.trim(),
      };
      if (isKeepingSplit) {
        payload.parts = parts.map((pt) => ({
          mode: pt.mode,
          amount: Math.round(parseFloat(pt.amount) * 100) / 100,
        }));
      }

      const res = await paymentApi.update(payment.id, payload);
      success(`Payment receipt ${res.payment_number} successfully updated!`);

      onClose();
      if (onSuccess) {
        onSuccess(res);
      }
    } catch (err) {
      error(err.message || 'Failed to update payment');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Payment Record"
      subtitle={`Receipt: ${payment.payment_number} • Student: ${payment.student_name || 'Student'}`}
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs flex items-center justify-between">
          <span className="text-slate-600">Original Amount Paid:</span>
          <span className="font-mono font-bold text-black text-sm">
            ₹{Number(payment.amount).toFixed(2)}
          </span>
        </div>

        <Input
          label="Corrected Payment Amount (₹)"
          type="number"
          step="0.01"
          min="1"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
        />

        {isKeepingSplit && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-black">Split Payment Parts</span>
              <span
                className={`text-xs font-mono font-semibold ${
                  partsSumMatches && !hasInvalidPartAmount
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}
              >
                Sum: ₹{roundedPartsSum.toFixed(2)} / ₹{targetTotal.toFixed(2)}
              </span>
            </div>

            <div className="space-y-2">
              {parts.map((pt, idx) => (
                <div key={pt.id || `${pt.mode}-${idx}`} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 text-xs font-semibold text-slate-700">
                    {getPaymentModeLabel(pt.mode)}
                  </span>
                  <Input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={pt.amount}
                    onChange={(e) => handlePartAmountChange(idx, e.target.value)}
                    aria-label={`${getPaymentModeLabel(pt.mode)} amount`}
                    required
                  />
                </div>
              ))}
            </div>

            {(!partsSumMatches || hasInvalidPartAmount) && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {!partsSumMatches
                    ? `Parts must add up to ₹${formatTotalDisplay(targetTotal)}`
                    : 'Each split part amount must be greater than ₹0'}
                </span>
              </div>
            )}
          </div>
        )}

        <Select
          label="Payment Mode"
          value={paymentMode}
          onChange={(e) => setPaymentMode(e.target.value)}
          options={[
            ...(isCurrentlySplit
              ? [{ value: 'SPLIT', label: `Keep Split (${formatPaymentModeSummary(payment)})` }]
              : []),
            { value: 'CASH', label: 'Cash Payment' },
            { value: 'UPI', label: 'UPI / QR Code' },
            { value: 'BANK_TRANSFER', label: 'Bank Transfer (NEFT/IMPS)' },
            { value: 'CARD', label: 'Debit / Credit Card' },
            { value: 'OTHER', label: 'Other' },
          ]}
          required
        />

        <Input
          label="Transaction Reference / UTR Number"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="e.g. UPI Ref / Bank UTR / Cheque No"
        />

        <Input
          label="Payment Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Paid in cash at reception"
        />

        <div>
          <label className="block text-xs font-semibold text-black mb-1">
            Mandatory Reason for Editing <span className="text-rose-600">*</span>
          </label>
          <textarea
            value={editReason}
            onChange={(e) => setEditReason(e.target.value)}
            placeholder="e.g. Cashier recorded ₹5000 instead of ₹4000; corrected amount after bank verification"
            rows={2}
            className="w-full rounded border border-slate-300 px-3 py-1.5 text-xs text-black bg-white focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600"
            required
            autoFocus
          />
          <span className="text-[10px] text-slate-500 block mt-0.5">
            This reason will be logged permanently in the system audit trail.
          </span>
        </div>

        <div className="pt-3 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t border-slate-100">
          <Button variant="secondary" onClick={onClose} disabled={submitting} className="w-full sm:w-auto">
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={!canSubmitParts}
            icon={Edit3}
            className="w-full sm:w-auto"
          >
            Save Changes
          </Button>
        </div>
      </form>
    </Modal>
  );
}
