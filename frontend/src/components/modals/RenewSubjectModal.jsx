import React, { useState, useEffect, useCallback } from 'react';
import Modal from '../common/Modal';
import Button from '../common/Button';
import Input from '../common/Input';
import Select from '../common/Select';
import { RefreshCw, CalendarDays, CreditCard, AlertCircle, CheckCircle2, Plus, Trash2, Split } from 'lucide-react';
import { admissionApi, teacherApi } from '../../services/allApis';
import { useToast } from '../../context/ToastContext';
import { computeRollingCycle, formatIndianDate, computeGapDays } from '../../utils/dateCycleUtils';
import { PAYMENT_MODE_OPTIONS } from '../../utils/paymentModeUtils';

export default function RenewSubjectModal({
  isOpen,
  onClose,
  student,
  item, // active or historical item being renewed
  onSuccess,
}) {
  const { success, error } = useToast();
  const [teachers, setTeachers] = useState([]);
  const [teacherId, setTeacherId] = useState('');
  const [durationMode, setDurationMode] = useState('months'); // 'months', 'custom'
  const [customMonths, setCustomMonths] = useState(1);
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [fee, setFee] = useState('');
  const [discountType, setDiscountType] = useState('NONE');
  const [discountValue, setDiscountValue] = useState('0');
  const [priceOverrideReason, setPriceOverrideReason] = useState('');

  // Authoritative Backend Calculation State
  const [calculation, setCalculation] = useState(null);
  const [calcLoading, setCalcLoading] = useState(false);

  // Payment settlement state: 'FULL', 'PARTIAL', 'DUE'
  const [paymentOption, setPaymentOption] = useState('FULL');
  const [customPaidAmount, setCustomPaidAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [transactionRef, setTransactionRef] = useState('');
  const [isSplitMode, setIsSplitMode] = useState(false);
  const [splitParts, setSplitParts] = useState([]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      loadTeachers();
    }
  }, [isOpen]);

  const loadTeachers = async () => {
    try {
      const res = await teacherApi.list({ status: 'ACTIVE', status_filter: 'ACTIVE', page_size: 100 });
      setTeachers((res.items || []).filter((t) => t.status === 'ACTIVE'));
    } catch (e) {
      console.error(e);
    }
  };

  const fetchBackendCalculation = useCallback(
    async ({
      newFrom,
      newTo,
      newFee,
      newDiscountType,
      newDiscountValue,
      overrideReason,
      updateFeeState = true,
      currentPayOption,
    } = {}) => {
      const targetFrom = newFrom !== undefined ? newFrom : validFrom;
      const targetTo = newTo !== undefined ? newTo : validTo;
      if (!item?.subject_id || !targetFrom || !targetTo) return;

      try {
        setCalcLoading(true);
        const reqPayload = {
          subject_id: item.subject_id,
          student_id: student?.id,
          valid_from: targetFrom,
          valid_to: targetTo,
          discount_type: newDiscountType !== undefined ? newDiscountType : discountType,
          discount_value: parseFloat(newDiscountValue !== undefined ? newDiscountValue : discountValue) || 0,
        };

        const targetFee = newFee !== undefined ? newFee : fee;
        if (targetFee !== null && targetFee !== undefined && String(targetFee).trim() !== '') {
          reqPayload.fee = parseFloat(targetFee);
          const reason = overrideReason !== undefined ? overrideReason : priceOverrideReason;
          if (reason) {
            reqPayload.price_override_reason = reason;
          }
        }

        const res = await admissionApi.calculateRenewal(reqPayload);
        setCalculation(res);

        if (updateFeeState) {
          setFee(String(res.fee));
        }

        const opt = currentPayOption !== undefined ? currentPayOption : paymentOption;
        const net = Number(res.net_payable);
        if (opt === 'FULL') {
          setCustomPaidAmount(String(net));
        } else if (opt === 'DUE') {
          setCustomPaidAmount('0');
        }
      } catch (err) {
        console.error('Failed to calculate renewal payable from backend:', err);
      } finally {
        setCalcLoading(false);
      }
    },
    [item, student, validFrom, validTo, fee, discountType, discountValue, priceOverrideReason, paymentOption]
  );

  useEffect(() => {
    if (isOpen && item) {
      setTeacherId(item.teacher_id || '');
      setDurationMode('months');
      setCustomMonths(1);
      setDiscountType('NONE');
      setDiscountValue('0');
      setPaymentOption('FULL');
      setPaymentMode('CASH');
      setTransactionRef('');
      setIsSplitMode(false);
      setSplitParts([]);
      setNotes('');
      setPriceOverrideReason('');

      // Continuous start date: day after previous valid_to, or today if none
      let startStr = new Date().toISOString().split('T')[0];
      if (item.valid_to) {
        const parts = item.valid_to.split('T')[0].split('-');
        if (parts.length === 3) {
          const prevEnd = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
          prevEnd.setDate(prevEnd.getDate() + 1);
          const pad = (n) => String(n).padStart(2, '0');
          startStr = `${prevEnd.getFullYear()}-${pad(prevEnd.getMonth() + 1)}-${pad(prevEnd.getDate())}`;
        }
      }
      setValidFrom(startStr);

      // Rolling month cycle end date
      const rolling = computeRollingCycle(startStr, 1);
      const endStr = rolling ? rolling.endDate : startStr;
      setValidTo(endStr);

      fetchBackendCalculation({
        newFrom: startStr,
        newTo: endStr,
        newFee: null,
        newDiscountType: 'NONE',
        newDiscountValue: '0',
        updateFeeState: true,
        currentPayOption: 'FULL',
      });
    }
  }, [isOpen, item]);

  const handleMonthsChange = (mVal) => {
    const m = Math.min(3, Math.max(1, parseInt(mVal, 10) || 1));
    setCustomMonths(m);
    setDurationMode('months');
    if (!validFrom) return;

    const rolling = computeRollingCycle(validFrom, m);
    const endStr = rolling ? rolling.endDate : validTo;
    setValidTo(endStr);

    fetchBackendCalculation({
      newFrom: validFrom,
      newTo: endStr,
      newFee: null,
      updateFeeState: true,
      currentPayOption: paymentOption,
    });
  };

  const handleValidFromChange = (e) => {
    const newFrom = e.target.value;
    setValidFrom(newFrom);
    if (newFrom && durationMode === 'months') {
      const rolling = computeRollingCycle(newFrom, customMonths);
      const endStr = rolling ? rolling.endDate : validTo;
      setValidTo(endStr);
      fetchBackendCalculation({
        newFrom,
        newTo: endStr,
        newFee: null,
        updateFeeState: true,
        currentPayOption: paymentOption,
      });
    } else if (newFrom && validTo) {
      fetchBackendCalculation({
        newFrom,
        newTo: validTo,
        newFee: null,
        updateFeeState: true,
        currentPayOption: paymentOption,
      });
    }
  };

  const handleValidToChange = (e) => {
    const newTo = e.target.value;
    setValidTo(newTo);
    setDurationMode('custom');
    if (validFrom && newTo && newTo >= validFrom) {
      fetchBackendCalculation({
        newFrom: validFrom,
        newTo,
        newFee: null,
        updateFeeState: true,
        currentPayOption: paymentOption,
      });
    }
  };

  const handleDiscountTypeChange = (newType) => {
    setDiscountType(newType);
    fetchBackendCalculation({
      newDiscountType: newType,
      updateFeeState: false,
      currentPayOption: paymentOption,
    });
  };

  const handleDiscountValueChange = (newVal) => {
    setDiscountValue(newVal);
    fetchBackendCalculation({
      newDiscountValue: newVal,
      updateFeeState: false,
      currentPayOption: paymentOption,
    });
  };

  const handleFeeChange = (newFee) => {
    setFee(newFee);
    fetchBackendCalculation({
      newFee,
      updateFeeState: false,
      currentPayOption: paymentOption,
    });
  };

  const currentNetPayable = calculation ? Number(calculation.net_payable) : (parseFloat(fee) || 0);
  const actualPaidAmount = paymentOption === 'FULL'
    ? currentNetPayable
    : paymentOption === 'DUE'
    ? 0
    : Math.min(Math.max(0, parseFloat(customPaidAmount) || 0), currentNetPayable);
  const balanceDueAmount = Math.max(0, currentNetPayable - actualPaidAmount);

  // Split payment calculations (applies only to amount collected now)
  const collectingPaymentNow = paymentOption !== 'DUE' && actualPaidAmount > 0;
  const targetPayAmount = collectingPaymentNow
    ? Math.round(actualPaidAmount * 100) / 100
    : 0;
  const effectiveSplitMode = isSplitMode && collectingPaymentNow;
  const splitPartsSum = effectiveSplitMode
    ? Math.round(
        splitParts.reduce((acc, pt) => {
          const val = parseFloat(pt.amount);
          return acc + (isNaN(val) || val <= 0 ? 0 : Math.round(val * 100) / 100);
        }, 0) * 100
      ) / 100
    : 0;
  const splitRemainingDiff = Math.round((targetPayAmount - splitPartsSum) * 100) / 100;
  const areSplitPartsValid =
    splitParts.length >= 2 &&
    splitParts.every((pt) => {
      const val = parseFloat(pt.amount);
      return Boolean(pt.mode) && !isNaN(val) && Math.round(val * 100) / 100 > 0;
    });
  const isSplitReadyToSubmit =
    !effectiveSplitMode || (areSplitPartsValid && Math.abs(splitRemainingDiff) < 0.005);

  const handleEnableSplitMode = () => {
    const secondMode = paymentMode === 'UPI' ? 'CASH' : 'UPI';
    setIsSplitMode(true);
    setSplitParts([
      { mode: paymentMode, amount: '', reference: transactionRef || '' },
      { mode: secondMode, amount: '', reference: '' },
    ]);
  };

  const handleDisableSplitMode = (fallbackPart = null) => {
    if (fallbackPart) {
      setPaymentMode(fallbackPart.mode || 'CASH');
      setTransactionRef(fallbackPart.reference || '');
    }
    setIsSplitMode(false);
    setSplitParts([]);
  };

  const handleAddSplitLine = () => {
    const usedModes = new Set(splitParts.map((p) => p.mode));
    const nextOption =
      PAYMENT_MODE_OPTIONS.find((opt) => !usedModes.has(opt.value)) || PAYMENT_MODE_OPTIONS[0];
    setSplitParts([...splitParts, { mode: nextOption.value, amount: '', reference: '' }]);
  };

  const handleRemoveSplitLine = (index) => {
    const next = splitParts.filter((_, i) => i !== index);
    if (next.length <= 1) {
      handleDisableSplitMode(next[0] || null);
      return;
    }
    setSplitParts(next);
  };

  const handleSplitLineChange = (index, field, value) => {
    setSplitParts((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [field]: value } : row))
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validFrom || !validTo) {
      error('Please specify valid start and end dates');
      return;
    }
    if (validTo < validFrom) {
      error('End date cannot be earlier than start date');
      return;
    }
    const feeNum = parseFloat(fee);
    if (isNaN(feeNum) || feeNum <= 0) {
      error('Please enter a valid course fee');
      return;
    }

    const authoritativeNet = calculation ? Number(calculation.net_payable) : feeNum;
    const isPriceOverridden = calculation && feeNum !== Number(calculation.computed_standard_fee);
    if (isPriceOverridden && !priceOverrideReason.trim()) {
      error(`Price override reason is required when fee (₹${feeNum}) differs from standard fee (₹${calculation.computed_standard_fee})`);
      return;
    }

    if (effectiveSplitMode) {
      if (splitParts.length < 2) {
        error('Split payment requires at least 2 payment mode lines');
        return;
      }
      for (const pt of splitParts) {
        const ptAmt = Math.round((parseFloat(pt.amount) || 0) * 100) / 100;
        if (!pt.mode || ptAmt <= 0) {
          error('Every split payment line must have a valid mode and amount greater than zero');
          return;
        }
      }
      if (Math.abs(splitRemainingDiff) >= 0.005) {
        error(`Split parts total (₹${splitPartsSum.toFixed(2)}) must equal payment total (₹${targetPayAmount.toFixed(2)})`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload = {
        student_id: student.id,
        subject_id: item.subject_id,
        teacher_id: teacherId || undefined,
        valid_from: validFrom,
        valid_to: validTo,
        months: durationMode === 'months' ? customMonths : 1,
        fee: feeNum,
        price_override_reason: isPriceOverridden ? priceOverrideReason.trim() : undefined,
        discount_type: discountType,
        discount_value: parseFloat(discountValue) || 0,
        notes: notes.trim() || `Renewal for ${item.subject_name}`,
      };

      if (collectingPaymentNow) {
        payload.initial_payment = {
          amount: actualPaidAmount,
          payment_mode: effectiveSplitMode ? 'SPLIT' : paymentMode,
          transaction_reference: effectiveSplitMode ? undefined : (transactionRef.trim() || undefined),
          notes: `Renewal fee collection for ${item.subject_name}`,
        };
        if (effectiveSplitMode) {
          payload.initial_payment.parts = splitParts.map((pt) => ({
            mode: pt.mode,
            amount: Math.round(parseFloat(pt.amount) * 100) / 100,
            reference: pt.reference?.trim() || null,
          }));
        }
      }

      const res = await admissionApi.renewSubject(payload);
      success(`Successfully renewed ${item.subject_name}! New invoice & receipt slip generated.`);
      onSuccess?.(res);
      onClose();
    } catch (err) {
      error(err.message || 'Failed to renew subject');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen || !item) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Renew Subject: ${item.subject_name}`}
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Info Banner */}
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-950 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm text-emerald-900">Subject: {item.subject_name}</span>
            <span className="font-mono text-emerald-800 font-bold bg-white px-2 py-0.5 rounded border border-emerald-300">
              {student?.name} ({student?.student_code})
            </span>
          </div>
          {item.valid_to && (() => {
            const gapDays = computeGapDays(item.valid_to, validFrom);
            return (
              <p className="text-slate-600 text-[11px] pt-0.5">
                Previous Cycle Ended: <strong className="text-black font-mono">{formatIndianDate(item.valid_to)}</strong>
                {' '}• Renewal starts: <strong className="text-emerald-800 font-mono">{formatIndianDate(validFrom)}</strong>
                {gapDays > 0 && (
                  <span className="ml-1.5 inline-block text-amber-800 font-bold bg-amber-100 px-1.5 py-0.2 rounded border border-amber-300">
                    {gapDays}d gap (not counted as active)
                  </span>
                )}
              </p>
            );
          })()}
        </div>

        {/* Teacher Assignment */}
        <div className="text-xs">
          <label className="block text-slate-700 font-bold mb-1">
            Assigned Teacher / Faculty
          </label>
          <select
            value={teacherId}
            onChange={(e) => setTeacherId(e.target.value)}
            className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-black focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white"
          >
            <option value="">Select Faculty / Keep Existing</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.teacher_code}) {t.specialization ? `— ${t.specialization}` : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Renewal Duration Presets (1m, 2m, 3m, Custom) */}
        <div className="space-y-1.5">
          <label className="block text-slate-700 font-bold text-xs">
            Billing Duration (Whole Months Cycle)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {[
              { m: 1, label: '1 Month (30d)' },
              { m: 2, label: '2 Months (60d)' },
              { m: 3, label: '3 Months (90d)' },
            ].map((preset) => (
              <button
                key={preset.m}
                type="button"
                onClick={() => handleMonthsChange(preset.m)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                  durationMode === 'months' && customMonths === preset.m
                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {preset.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setDurationMode('custom')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                durationMode === 'custom'
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              Custom Dates
            </button>
          </div>
        </div>

        {/* Date Pickers */}
        <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200">
          <div>
            <label className="block text-slate-700 font-bold mb-1">
              Valid From (Start) <span className="text-rose-600">*</span>
            </label>
            <input
              type="date"
              value={validFrom}
              onChange={handleValidFromChange}
              className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-black font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white font-mono"
              required
            />
          </div>

          <div>
            <label className="block text-slate-700 font-bold mb-1">
              Valid To (End) <span className="text-rose-600">*</span>
            </label>
            <input
              type="date"
              value={validTo}
              onChange={handleValidToChange}
              className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-black font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white font-mono"
              required
            />
          </div>
        </div>

        {/* Pricing & Discount */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-slate-700 font-bold mb-1">Fee (₹)</label>
              <input
                type="number"
                min="0"
                step="any"
                value={fee}
                onChange={(e) => handleFeeChange(e.target.value)}
                className="w-full border border-slate-300 rounded px-2 py-1 text-xs text-black font-semibold bg-white"
                required
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Discount</label>
              <select
                value={discountType}
                onChange={(e) => handleDiscountTypeChange(e.target.value)}
                className="w-full border border-slate-300 rounded px-2 py-1 text-xs text-black bg-white"
              >
                <option value="NONE">None</option>
                <option value="FIXED">Fixed (₹)</option>
                <option value="PERCENTAGE">Percent (%)</option>
              </select>
            </div>

            {discountType !== 'NONE' && (
              <div>
                <label className="block text-slate-700 font-bold mb-1">Discount Value</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={discountValue}
                  onChange={(e) => handleDiscountValueChange(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2 py-1 text-xs text-black font-semibold bg-white"
                />
              </div>
            )}
          </div>

          {/* Price Override Reason if changed */}
          {calculation && parseFloat(fee) !== Number(calculation.computed_standard_fee) && (
            <div className="pt-1">
              <label className="block text-amber-800 font-bold mb-1 text-[11px]">
                Price Override Reason <span className="text-rose-600">*</span>
                <span className="font-normal text-slate-500 ml-1">
                  (Standard fee: ₹{Number(calculation.computed_standard_fee).toFixed(2)})
                </span>
              </label>
              <input
                type="text"
                placeholder="Reason for changing standard fee..."
                value={priceOverrideReason}
                onChange={(e) => {
                  setPriceOverrideReason(e.target.value);
                  fetchBackendCalculation({ overrideReason: e.target.value, updateFeeState: false });
                }}
                className="w-full border border-amber-300 rounded px-2 py-1 text-xs text-black bg-amber-50 focus:outline-none focus:ring-1 focus:ring-amber-500"
                required
              />
            </div>
          )}

          <div className="flex justify-between items-center pt-1 border-t border-slate-200 font-bold">
            <span className="text-slate-600">Net Payable for Renewal:</span>
            <span className="text-emerald-700 text-sm font-mono">
              ₹{currentNetPayable.toFixed(2)}
              {calcLoading && <span className="text-[10px] text-slate-400 ml-1 font-normal font-sans">(calculating...)</span>}
            </span>
          </div>
        </div>

        {/* Payment Settlement Mode (Full vs Partial vs Pay Later) */}
        <div className="border border-slate-200 rounded-lg p-3 space-y-3 text-xs bg-white">
          <label className="block text-xs font-bold text-slate-800">
            Payment Settlement Mode <span className="text-rose-600">*</span>
          </label>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => {
                setPaymentOption('FULL');
                setCustomPaidAmount(String(currentNetPayable));
              }}
              className={`p-2 rounded-lg border text-xs font-bold transition flex flex-col items-center justify-center gap-0.5 ${
                paymentOption === 'FULL'
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <span>Paid in Full</span>
              <span className="text-[10px] font-mono">₹{currentNetPayable.toFixed(2)}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPaymentOption('PARTIAL');
                if (customPaidAmount === '' || Number(customPaidAmount) === currentNetPayable || Number(customPaidAmount) === 0) {
                  setCustomPaidAmount(String(Math.round(currentNetPayable / 2)));
                }
              }}
              className={`p-2 rounded-lg border text-xs font-bold transition flex flex-col items-center justify-center gap-0.5 ${
                paymentOption === 'PARTIAL'
                  ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <span>Partial Payment</span>
              <span className="text-[10px] font-mono">Pay part now</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPaymentOption('DUE');
                setCustomPaidAmount('0');
              }}
              className={`p-2 rounded-lg border text-xs font-bold transition flex flex-col items-center justify-center gap-0.5 ${
                paymentOption === 'DUE'
                  ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <span>Pay Later (Due)</span>
              <span className="text-[10px] font-mono">Collect ₹0 now</span>
            </button>
          </div>

          {paymentOption === 'PARTIAL' && (
            <div className="p-2.5 bg-amber-50/60 border border-amber-200 rounded-lg space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
                <div>
                  <label className="block text-[11px] font-bold text-amber-950 mb-0.5">
                    Amount Paid Now (₹) <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={currentNetPayable}
                    step="0.01"
                    value={customPaidAmount}
                    onChange={(e) => setCustomPaidAmount(e.target.value)}
                    placeholder="Enter amount collected..."
                    className="w-full rounded border border-amber-300 bg-white px-2.5 py-1 text-xs font-mono font-bold text-black focus:outline-none focus:border-amber-600"
                  />
                </div>
                <div className="bg-white border border-amber-200 rounded p-1.5 text-[11px] space-y-0.5">
                  <div className="flex justify-between text-slate-600">
                    <span>Course Fee:</span>
                    <span className="font-mono font-bold text-black">₹{currentNetPayable.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-800 font-semibold">
                    <span>Paid Now:</span>
                    <span className="font-mono">₹{actualPaidAmount.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-0.5 font-bold text-amber-900">
                    <span>Balance Due:</span>
                    <span className="font-mono text-amber-700">₹{balanceDueAmount.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Payment Mode (when collecting payment) */}
          {collectingPaymentNow && (
            !isSplitMode ? (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-600 font-medium mb-1">Payment Mode</label>
                    <select
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2 py-1 text-xs text-black bg-white"
                    >
                      <option value="CASH">Cash</option>
                      <option value="UPI">UPI / QR Code</option>
                      <option value="CARD">Debit / Credit Card</option>
                      <option value="BANK_TRANSFER">Bank Transfer / NEFT</option>
                      <option value="OTHER">Other</option>
                    </select>
                  </div>

                  {paymentMode !== 'CASH' && (
                    <div>
                      <label className="block text-slate-600 font-medium mb-1">
                        Transaction / UPI Ref No.
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. UPI Ref / UTR / Cheque No."
                        value={transactionRef}
                        onChange={(e) => setTransactionRef(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2 py-1 text-xs text-black bg-white"
                      />
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleEnableSplitMode}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-odoo-700 hover:text-odoo-900 bg-purple-50 hover:bg-purple-100 border border-odoo-200 px-2.5 py-1 rounded transition cursor-pointer"
                  >
                    <Split className="w-3.5 h-3.5" />
                    <span>Split across multiple modes (e.g. UPI + Cash)</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="pt-2 border-t border-slate-100">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="text-xs font-bold text-black flex items-center gap-1.5">
                      <Split className="w-4 h-4 text-odoo-700" />
                      Split Payment Breakdown
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAddSplitLine}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded transition cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Line</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDisableSplitMode(splitParts[0] || null)}
                        className="text-[11px] font-semibold text-slate-600 hover:text-black underline cursor-pointer"
                      >
                        Single Mode
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {splitParts.map((pt, idx) => (
                      <div
                        key={idx}
                        className="bg-white border border-slate-200 rounded-md p-2 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                      >
                        <div className="sm:col-span-4">
                          <Select
                            label={`Mode #${idx + 1}`}
                            value={pt.mode}
                            onChange={(e) => handleSplitLineChange(idx, 'mode', e.target.value)}
                            options={PAYMENT_MODE_OPTIONS}
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <Input
                            label="Amount (₹)"
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={pt.amount}
                            onChange={(e) => handleSplitLineChange(idx, 'amount', e.target.value)}
                            placeholder="0.00"
                            required
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <Input
                            label={pt.mode === 'CASH' ? 'Notes (Opt.)' : 'Ref (Opt.)'}
                            value={pt.reference}
                            onChange={(e) => handleSplitLineChange(idx, 'reference', e.target.value)}
                            placeholder={pt.mode === 'CASH' ? 'Cash note' : 'UTR / Ref'}
                          />
                        </div>
                        <div className="sm:col-span-1 flex items-center justify-end gap-1 pb-0.5">
                          {splitRemainingDiff > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const curVal = Math.round((parseFloat(pt.amount) || 0) * 100) / 100;
                                const nextVal = Math.round((curVal + splitRemainingDiff) * 100) / 100;
                                handleSplitLineChange(idx, 'amount', nextVal.toFixed(2));
                              }}
                              title={`Fill remaining ₹${splitRemainingDiff.toFixed(2)}`}
                              className="text-[10px] font-mono font-bold text-odoo-700 hover:text-odoo-900 bg-purple-50 border border-odoo-200 px-1.5 py-1 rounded sm:hidden"
                            >
                              +₹{splitRemainingDiff.toFixed(0)}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveSplitLine(idx)}
                            title="Remove payment line"
                            className="p-1.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded border border-transparent hover:border-rose-200 transition cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Running total & remaining difference indicator */}
                  <div
                    className={`rounded-md p-2.5 border text-xs flex flex-wrap items-center justify-between gap-2 ${
                      isSplitReadyToSubmit
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                        : 'bg-amber-50 border-amber-300 text-amber-950'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span>
                        Parts Total:{' '}
                        <strong className="font-mono">₹{splitPartsSum.toFixed(2)}</strong>
                      </span>
                      <span className="text-slate-400">|</span>
                      <span>
                        Required:{' '}
                        <strong className="font-mono">₹{targetPayAmount.toFixed(2)}</strong>
                      </span>
                    </div>
                    <div className="font-mono font-bold flex items-center gap-1">
                      {Math.abs(splitRemainingDiff) < 0.005 && areSplitPartsValid ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                          <span className="text-emerald-800">Matched Exactly</span>
                        </>
                      ) : splitRemainingDiff > 0 ? (
                        <>
                          <AlertCircle className="w-3.5 h-3.5 text-amber-700" />
                          <span className="text-amber-900">
                            Remaining: ₹{splitRemainingDiff.toFixed(2)}
                          </span>
                        </>
                      ) : splitRemainingDiff < 0 ? (
                        <>
                          <AlertCircle className="w-3.5 h-3.5 text-rose-700" />
                          <span className="text-rose-800">
                            Excess: ₹{Math.abs(splitRemainingDiff).toFixed(2)}
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-3.5 h-3.5 text-amber-700" />
                          <span className="text-amber-900">Enter valid amounts &gt; 0</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )
          )}
        </div>

        {/* Internal Notes */}
        <div>
          <label className="block text-slate-700 font-medium mb-1 text-xs">
            Internal Notes <span className="text-slate-400 font-normal">(Optional)</span>
          </label>
          <input
            type="text"
            placeholder="e.g. Renewed cycle, fee collected at desk"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-black bg-white"
          />
        </div>

        {/* Modal Actions */}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-slate-200">
          <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={submitting} className="w-full sm:w-auto">
            Cancel
          </Button>
          <Button
            type="submit"
            variant="success"
            size="sm"
            icon={RefreshCw}
            loading={submitting || calcLoading}
            disabled={!isSplitReadyToSubmit}
            className="w-full sm:w-auto"
          >
            Confirm Renewal
          </Button>
        </div>
      </form>
    </Modal>
  );
}
