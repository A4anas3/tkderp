import React, { useState, useEffect } from 'react';
import {
  CalendarDays,
  History,
  CheckCircle2,
  AlertCircle,
  Search,
  ChevronDown,
  ChevronUp,
  CreditCard,
  User,
  BookOpen,
  Plus,
  Trash2,
  Split,
} from 'lucide-react';
import Modal from '../common/Modal';
import Input from '../common/Input';
import Select from '../common/Select';
import Button from '../common/Button';
import Badge from '../common/Badge';
import { admissionApi, paymentApi } from '../../services/allApis';
import { useToast } from '../../context/ToastContext';
import {
  PAYMENT_MODE_OPTIONS,
  formatPaymentModeSummary,
} from '../../utils/paymentModeUtils';

export default function QuickPaymentModal({
  isOpen,
  onClose,
  initialAdmissionId,
  onPaymentSuccess,
}) {
  const { success, error } = useToast();
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [admissions, setAdmissions] = useState([]);
  const [selectedAdmissionId, setSelectedAdmissionId] = useState(initialAdmissionId || '');
  const [searchFilter, setSearchFilter] = useState('');

  // Payment inputs
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [transactionRef, setTransactionRef] = useState('');
  const [notes, setNotes] = useState('');

  // Split payment mode state
  const [isSplitMode, setIsSplitMode] = useState(false);
  const [splitParts, setSplitParts] = useState([]);

  // Date to Date Coverage / Month selection
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [feePeriod, setFeePeriod] = useState('');

  // Previous payments history
  const [pastPayments, setPastPayments] = useState([]);
  const [loadingPastPayments, setLoadingPastPayments] = useState(false);
  const [showPastPayments, setShowPastPayments] = useState(false);

  // Month date helper
  const getCurrentMonthDates = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return {
      from: start.toISOString().split('T')[0],
      to: end.toISOString().split('T')[0],
      label: start.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
    };
  };

  const getNextMonthDates = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 2, 0);
    return {
      from: start.toISOString().split('T')[0],
      to: end.toISOString().split('T')[0],
      label: start.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
    };
  };

  const applyMonthPreset = (preset) => {
    if (preset === 'CURRENT') {
      const cur = getCurrentMonthDates();
      setValidFrom(cur.from);
      setValidTo(cur.to);
      setFeePeriod(cur.label);
    } else if (preset === 'NEXT') {
      const nxt = getNextMonthDates();
      setValidFrom(nxt.from);
      setValidTo(nxt.to);
      setFeePeriod(nxt.label);
    }
  };

  // Fetch pending / active admissions
  useEffect(() => {
    if (isOpen) {
      const fetchDueAdmissions = async () => {
        setLoading(true);
        try {
          const res = await admissionApi.list({ page: 1, page_size: 100 });
          let dues = (res.items || []).filter(
            (a) => Number(a.balance_due) > 0 && a.status !== 'REVOKED' && a.status !== 'CANCELLED'
          );

          if (initialAdmissionId) {
            let found = dues.find((a) => a.id === initialAdmissionId);
            if (!found) {
              try {
                const directAdm = await admissionApi.get(initialAdmissionId);
                if (directAdm) {
                  found = directAdm;
                  dues = [directAdm, ...dues.filter((d) => d.id !== directAdm.id)];
                }
              } catch (e) {
                console.error('Failed to fetch initial admission directly:', e);
              }
            }

            setAdmissions(dues);
            if (found) {
              setSelectedAdmissionId(found.id);
              setAmount(Number(found.balance_due || 0).toFixed(2));
              initPeriodFromAdmission(found);
            } else if (dues.length > 0) {
              setSelectedAdmissionId(dues[0].id);
              setAmount(Number(dues[0].balance_due || 0).toFixed(2));
              initPeriodFromAdmission(dues[0]);
            } else {
              setSelectedAdmissionId('');
              setAmount('0.00');
            }
          } else {
            setAdmissions(dues);
            setSelectedAdmissionId('');
            setAmount('0.00');
            setValidFrom('');
            setValidTo('');
            setFeePeriod('');
          }
        } catch (err) {
          error(err.message || 'Failed to load unpaid admissions');
        } finally {
          setLoading(false);
        }
      };
      fetchDueAdmissions();
    } else {
      setSearchFilter('');
      setIsSplitMode(false);
      setSplitParts([]);
    }
  }, [isOpen, initialAdmissionId]);

  const initPeriodFromAdmission = (adm) => {
    if (!adm) return;
    if (adm.valid_from && adm.valid_to) {
      setValidFrom(adm.valid_from);
      setValidTo(adm.valid_to);
      setFeePeriod(`${adm.valid_from} to ${adm.valid_to}`);
    } else {
      const cur = getCurrentMonthDates();
      setValidFrom(cur.from);
      setValidTo(cur.to);
      setFeePeriod(cur.label);
    }
  };

  // When selected admission changes, load its past payments
  useEffect(() => {
    if (selectedAdmissionId) {
      const fetchPastPayments = async () => {
        setLoadingPastPayments(true);
        try {
          const res = await paymentApi.list({
            admission_id: selectedAdmissionId,
            page_size: 20,
          });
          setPastPayments(res.items || []);
        } catch {
          setPastPayments([]);
        } finally {
          setLoadingPastPayments(false);
        }
      };
      fetchPastPayments();
    } else {
      setPastPayments([]);
    }
  }, [selectedAdmissionId]);

  const handleAdmissionChange = (id) => {
    setSelectedAdmissionId(id);
    setIsSplitMode(false);
    setSplitParts([]);
    const found = admissions.find((a) => a.id === id);
    if (found) {
      setAmount(Number(found.balance_due || 0).toFixed(2));
      initPeriodFromAdmission(found);
    } else {
      setAmount('0.00');
      setValidFrom('');
      setValidTo('');
      setFeePeriod('');
    }
  };

  const selectedAdmission = admissions.find((a) => a.id === selectedAdmissionId) || null;

  // Split payment calculations
  const targetPayAmount = selectedAdmission
    ? Math.round(Number(selectedAdmission.balance_due || 0) * 100) / 100
    : 0;
  const splitPartsSum = isSplitMode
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
  const isSplitReadyToSubmit = !isSplitMode || (areSplitPartsValid && Math.abs(splitRemainingDiff) < 0.005);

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
    const nextOption = PAYMENT_MODE_OPTIONS.find((opt) => !usedModes.has(opt.value)) || PAYMENT_MODE_OPTIONS[0];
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
      prev.map((item, i) => (i === index ? { ...item, [field]: value } : item))
    );
  };

  // Filter admissions for search
  const filteredAdmissions = admissions.filter((a) => {
    if (!searchFilter.trim()) return true;
    const term = searchFilter.toLowerCase();
    const nameMatch = (a.student_name_snapshot || '').toLowerCase().includes(term);
    const codeMatch = (a.student_code_snapshot || '').toLowerCase().includes(term);
    const mobileMatch = (a.student_mobile || '').toLowerCase().includes(term);
    const admMatch = (a.purchase_transaction_id || a.admission_number || '').toLowerCase().includes(term);
    const itemMatch = (a.items || []).some((itm) => (itm.item_name_snapshot || '').toLowerCase().includes(term));
    return nameMatch || codeMatch || mobileMatch || admMatch || itemMatch;
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    const effectiveAdm = selectedAdmission;
    if (!effectiveAdm) {
      error('Please select a course purchase record');
      return;
    }
    const payAmt = Number(effectiveAdm.balance_due || 0);
    if (isNaN(payAmt) || payAmt <= 0) {
      error('This record has zero outstanding balance due');
      return;
    }

    if (isSplitMode) {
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
        admission_id: effectiveAdm.id,
        amount: payAmt,
        payment_mode: isSplitMode ? 'SPLIT' : paymentMode,
        transaction_reference: isSplitMode ? null : (transactionRef.trim() || null),
        notes: notes.trim() || null,
        valid_from: validFrom || null,
        valid_to: validTo || null,
        fee_period: feePeriod.trim() || (validFrom && validTo ? `${validFrom} to ${validTo}` : null),
      };
      if (isSplitMode) {
        payload.parts = splitParts.map((pt) => ({
          mode: pt.mode,
          amount: Math.round(parseFloat(pt.amount) * 100) / 100,
          reference: pt.reference?.trim() || null,
        }));
      }

      const res = await paymentApi.create(payload);
      success(`Payment recorded successfully! Receipt: ${res.payment_number}`);

      // Fetch official printable receipt
      const receipt = await paymentApi.getReceipt(res.id);

      if (onPaymentSuccess) {
        onPaymentSuccess(receipt);
      }
      onClose();
    } catch (err) {
      error(err.message || 'Failed to process payment');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        selectedAdmission
          ? `Collect Fee: ${selectedAdmission.student_name_snapshot}`
          : 'Collect Outstanding Student Fee'
      }
      subtitle={
        selectedAdmission
          ? `Invoice: ${selectedAdmission.purchase_transaction_id || selectedAdmission.admission_number} • Outstanding Due: ₹${Number(selectedAdmission.balance_due || 0).toFixed(2)}`
          : 'Select an enrolled student with pending balance to collect their fee payment'
      }
      maxWidth="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500 animate-pulse">
            Loading student fee records...
          </div>
        ) : admissions.length === 0 ? (
          <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg text-xs space-y-1">
            <span className="font-bold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" /> All Fees Clear!
            </span>
            <p className="text-slate-600">
              There are currently no active course purchases with pending dues.
            </p>
          </div>
        ) : (
          <>
            {/* 1. Student / Course Purchase Search & Select (Which Fee Picker) */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 shadow-2xs">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-black flex items-center gap-1.5">
                  <User className="w-4 h-4 text-odoo-700" />
                  <span>Select Student & Outstanding Fee</span>
                  <span className="text-rose-600 font-bold">*</span>
                </label>
                <span className="text-[10px] text-slate-600 font-semibold font-mono">
                  {filteredAdmissions.length} pending record{filteredAdmissions.length !== 1 ? 's' : ''}
                </span>
              </div>

              {/* Search filter input */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Search student name, phone, course, or Txn ID..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded border border-slate-300 bg-white placeholder-slate-400 text-black font-medium focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
                />
              </div>

              {/* Dropdown picker */}
              <select
                value={selectedAdmissionId}
                onChange={(e) => handleAdmissionChange(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-black font-semibold focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
              >
                <option value="">-- Choose Student & Fee to Collect ({filteredAdmissions.length} available) --</option>
                {filteredAdmissions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.student_name_snapshot} {a.student_mobile ? `(${a.student_mobile})` : ''} — Due: ₹{Number(a.balance_due).toFixed(2)} — Inv: {a.purchase_transaction_id || a.admission_number}
                  </option>
                ))}
              </select>
            </div>

            {/* When NO student is selected yet: Show Clear Instructions */}
            {!selectedAdmission ? (
              <div className="py-8 px-4 bg-slate-50 border border-dashed border-slate-300 rounded-lg text-center space-y-2">
                <CreditCard className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs font-bold text-black">Please select a student and outstanding fee record above</p>
                <p className="text-[11px] text-slate-600 max-w-sm mx-auto">
                  Choose an enrolled student from the dropdown above to view their total billed fee, past payments, and current outstanding balance due for collection.
                </p>
              </div>
            ) : (
              <>
                {/* 2. Comprehensive Financial Breakdown Box (Shows Previously Paid Fees!) */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5 text-xs shadow-2xs">
                  {/* Header row */}
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-2">
                      <User className="w-4 h-4 text-odoo-700" />
                      <div>
                        <span className="font-bold text-black text-sm block">
                          {selectedAdmission.student_name_snapshot}
                        </span>
                        <span className="font-mono text-[10px] text-odoo-800 font-bold bg-purple-50 border border-odoo-200 px-1 py-0.2 rounded">
                          Txn: {selectedAdmission.purchase_transaction_id || selectedAdmission.admission_number}
                        </span>
                      </div>
                    </div>
                    <Badge
                      size="xs"
                      variant={
                        selectedAdmission.payment_status === 'PARTIALLY_PAID'
                          ? 'warning'
                          : selectedAdmission.payment_status === 'PAID'
                          ? 'success'
                          : 'danger'
                      }
                    >
                      {selectedAdmission.payment_status}
                    </Badge>
                  </div>

                {/* The 3 Pillars of Fee: Billed, Previously Paid, and Remaining Due */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-white border border-slate-200 rounded p-2 shadow-2xs">
                    <span className="text-[10px] text-slate-500 font-semibold uppercase block">
                      Total Billed Fee
                    </span>
                    <span className="font-mono font-bold text-black text-sm block mt-0.5">
                      ₹{Number(selectedAdmission.total_payable).toFixed(2)}
                    </span>
                  </div>

                  <div className="bg-emerald-50 border border-emerald-200 rounded p-2 shadow-2xs">
                    <span className="text-[10px] text-emerald-800 font-semibold uppercase block">
                      Previously Paid
                    </span>
                    <span className="font-mono font-bold text-emerald-700 text-sm block mt-0.5">
                      ₹{Number(selectedAdmission.amount_paid).toFixed(2)}
                    </span>
                  </div>

                  <div className="bg-rose-50 border border-rose-200 rounded p-2 shadow-2xs">
                    <span className="text-[10px] text-rose-800 font-semibold uppercase block">
                      Current Due
                    </span>
                    <span className="font-mono font-bold text-rose-700 text-sm block mt-0.5">
                      ₹{Number(selectedAdmission.balance_due).toFixed(2)}
                    </span>
                  </div>
                </div>

                {/* Enrolled Courses / Subjects Snapshot */}
                {selectedAdmission.items && selectedAdmission.items.length > 0 && (
                  <div className="pt-1.5 border-t border-slate-200">
                    <div className="flex items-center gap-1 text-[11px] font-bold text-slate-700 mb-1">
                      <BookOpen className="w-3 h-3 text-slate-500" />
                      <span>Enrolled Subjects & Faculty Snapshot:</span>
                    </div>
                    <div className="space-y-1">
                      {selectedAdmission.items.map((itm, i) => (
                        <div
                          key={i}
                          className="bg-white border border-slate-200 px-2 py-1 rounded text-[11px] flex justify-between items-center"
                        >
                          <div>
                            <span className="font-semibold text-black">{itm.item_name_snapshot}</span>
                            {(itm.teacher_name_snapshot || itm.hall_number_snapshot) && (
                              <span className="text-[10px] text-slate-500 ml-1.5">
                                {itm.teacher_name_snapshot && `Faculty: ${itm.teacher_name_snapshot}`}
                                {itm.teacher_name_snapshot && itm.hall_number_snapshot && ' • '}
                                {itm.hall_number_snapshot && `Hall: ${itm.hall_number_snapshot}`}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-slate-600 text-[10px]">
                            Due: ₹{Number(itm.balance_due).toFixed(0)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Collapsible Past Payments History */}
                <div className="pt-1 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowPastPayments(!showPastPayments)}
                    className="w-full flex items-center justify-between text-odoo-700 hover:text-odoo-900 font-semibold text-[11px] py-0.5 transition"
                  >
                    <span className="flex items-center gap-1">
                      <History className="w-3.5 h-3.5" />
                      Previous Payment Receipts ({pastPayments.length} recorded)
                    </span>
                    {showPastPayments ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>

                  {showPastPayments && (
                    <div className="mt-1.5 space-y-1 max-h-32 overflow-y-auto bg-white border border-slate-200 rounded p-2">
                      {loadingPastPayments ? (
                        <div className="text-slate-400 text-[10px] text-center py-1">Loading history...</div>
                      ) : pastPayments.length === 0 ? (
                        <div className="text-slate-500 text-[10px] italic text-center py-1">
                          No previous payments on this course purchase yet.
                        </div>
                      ) : (
                        pastPayments.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between text-[11px] py-1 border-b border-slate-100 last:border-0"
                          >
                            <div>
                              <span className="font-mono font-bold text-black">{p.payment_number}</span>
                              <span className="text-slate-500 text-[10px] ml-2">
                                {new Date(p.payment_date).toLocaleDateString('en-IN')}
                              </span>
                              <span className="text-slate-400 text-[10px] ml-1 font-sans">
                                • {formatPaymentModeSummary(p)}
                              </span>
                            </div>
                            <span className="font-mono font-bold text-emerald-800">
                              +₹{Number(p.amount).toFixed(2)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 3. Fee Month & Date-to-Date Coverage ("When to When") */}
            <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2 shadow-2xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-slate-100 pb-1.5">
                <label className="text-xs font-bold text-black flex items-center gap-1.5">
                  <CalendarDays className="w-4 h-4 text-odoo-600" />
                  Fee Coverage Period (Date to Date / When to When)
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => applyMonthPreset('CURRENT')}
                    className="text-[10px] px-2 py-0.5 rounded border border-slate-300 text-slate-700 hover:bg-purple-50 hover:text-odoo-700 transition"
                  >
                    Current Month
                  </button>
                  <button
                    type="button"
                    onClick={() => applyMonthPreset('NEXT')}
                    className="text-[10px] px-2 py-0.5 rounded border border-slate-300 text-slate-700 hover:bg-purple-50 hover:text-odoo-700 transition"
                  >
                    Next Month
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <Input
                  label="Coverage From (Start Date)"
                  type="date"
                  value={validFrom}
                  onChange={(e) => {
                    setValidFrom(e.target.value);
                    setFeePeriod(`${e.target.value} to ${validTo}`);
                  }}
                  required
                />
                <Input
                  label="Coverage To (End Date)"
                  type="date"
                  value={validTo}
                  onChange={(e) => {
                    setValidTo(e.target.value);
                    setFeePeriod(`${validFrom} to ${e.target.value}`);
                  }}
                  required
                />
              </div>

              {feePeriod && (
                <div className="text-[11px] text-slate-600 bg-slate-50 px-2 py-1 rounded font-mono">
                  Fee Period Tag: <strong className="text-odoo-900">{feePeriod}</strong>
                </div>
              )}
            </div>

            {/* 4. Full Payment Collection */}
            <div className="space-y-2">
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold text-emerald-900 uppercase tracking-wider block">
                    Full Outstanding Balance Due
                  </span>
                  <span className="text-xl font-black font-mono text-emerald-950">
                    ₹{selectedAdmission ? Number(selectedAdmission.balance_due || 0).toFixed(2) : (amount || '0.00')}
                  </span>
                  <span className="text-[11px] text-emerald-800 font-medium block mt-0.5">
                    {selectedAdmission && Number(selectedAdmission.balance_due || 0) > 0
                      ? 'Full settlement required • No partial payments permitted'
                      : 'No pending balance for this record'}
                  </span>
                </div>
                <Badge
                  variant={selectedAdmission && Number(selectedAdmission.balance_due || 0) > 0 ? 'success' : 'neutral'}
                  size="md"
                >
                  {selectedAdmission && Number(selectedAdmission.balance_due || 0) > 0 ? 'FULL SETTLEMENT' : 'ZERO DUE'}
                </Badge>
              </div>

              {!isSplitMode ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Select
                      label="Payment Mode"
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value)}
                      options={PAYMENT_MODE_OPTIONS}
                    />

                    {paymentMode !== 'CASH' ? (
                      <Input
                        label="Transaction / Reference Ref (Optional)"
                        value={transactionRef}
                        onChange={(e) => setTransactionRef(e.target.value)}
                        placeholder="e.g. UPI Ref / UTR / Cheque No"
                      />
                    ) : (
                      <Input
                        label="Payment Notes / Remarks (Optional)"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="e.g. Cash collected by cashier"
                      />
                    )}
                  </div>

                  {selectedAdmission && targetPayAmount > 0 && (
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
                  )}
                </div>
              ) : (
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

                  <Input
                    label="Payment Notes / Remarks (Optional)"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Part UPI and part cash at reception"
                  />
                </div>
              )}
            </div>

            {/* Bottom Actions */}
            <div className="pt-3 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t border-slate-100">
              <Button variant="secondary" onClick={onClose} disabled={submitting} className="w-full sm:w-auto">
                Cancel
              </Button>
              <Button
                type="submit"
                variant="success"
                loading={submitting}
                disabled={
                  submitting ||
                  !selectedAdmission ||
                  Number(selectedAdmission?.balance_due || 0) <= 0 ||
                  !isSplitReadyToSubmit
                }
                className="w-full sm:w-auto"
              >
                Confirm & Collect ₹{selectedAdmission ? Number(selectedAdmission.balance_due || 0).toFixed(2) : '0.00'} Fee
              </Button>
            </div>
              </>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}
