import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  CalendarCheck2,
  AlertCircle,
  RotateCcw,
  UserCheck,
  MessageSquareText,
} from 'lucide-react';
import Button from '../common/Button';
import Modal from '../common/Modal';
import { teacherApi } from '../../services/allApis';
import { useToast } from '../../context/ToastContext';
import { parseMonthYear } from '../../utils/calendarUtils';

const QUICK_REASONS = [
  'Sick Leave',
  'Personal Work',
  'Emergency',
  'Holiday',
  'Family Function',
  'Official Duty',
];

const ATTENDANCE_STATUS_META = {
  ABSENT: {
    key: 'ABSENT',
    label: 'Absent',
    shortNote: 'Unpaid — deducted from salary',
    cardClass: 'bg-rose-50/90 border-rose-300 hover:border-rose-400 hover:bg-rose-100/80 shadow-xs',
    dayNumClass: 'text-rose-700',
    badgeClass: 'bg-rose-600 text-white',
    reasonClass: 'text-rose-900',
    markedByClass: 'text-rose-700/90',
    rowClass: 'hover:bg-rose-50/80',
    dateTextClass: 'text-rose-800',
    optionActiveClass: 'bg-rose-600 text-white border-rose-600 shadow-2xs',
    optionHoverClass: 'hover:bg-rose-50 hover:border-rose-300 hover:text-rose-800',
    Icon: XCircle,
    iconClass: 'text-rose-600',
  },
  PAID_LEAVE: {
    key: 'PAID_LEAVE',
    label: 'Paid Leave',
    shortNote: 'Paid — no salary deduction',
    cardClass: 'bg-sky-50/90 border-sky-300 hover:border-sky-400 hover:bg-sky-100/80 shadow-xs',
    dayNumClass: 'text-sky-700',
    badgeClass: 'bg-sky-600 text-white',
    reasonClass: 'text-sky-900',
    markedByClass: 'text-sky-700/90',
    rowClass: 'hover:bg-sky-50/80',
    dateTextClass: 'text-sky-800',
    optionActiveClass: 'bg-sky-600 text-white border-sky-600 shadow-2xs',
    optionHoverClass: 'hover:bg-sky-50 hover:border-sky-300 hover:text-sky-800',
    Icon: CalendarCheck2,
    iconClass: 'text-sky-600',
  },
  LEAVE: {
    key: 'LEAVE',
    label: 'Leave',
    shortNote: 'Unpaid leave — deducted like absent',
    cardClass: 'bg-amber-50/90 border-amber-300 hover:border-amber-400 hover:bg-amber-100/80 shadow-xs',
    dayNumClass: 'text-amber-700',
    badgeClass: 'bg-amber-600 text-white',
    reasonClass: 'text-amber-900',
    markedByClass: 'text-amber-700/90',
    rowClass: 'hover:bg-amber-50/80',
    dateTextClass: 'text-amber-800',
    optionActiveClass: 'bg-amber-600 text-white border-amber-600 shadow-2xs',
    optionHoverClass: 'hover:bg-amber-50 hover:border-amber-300 hover:text-amber-800',
    Icon: AlertCircle,
    iconClass: 'text-amber-600',
  },
};

const MARKABLE_STATUSES = ['ABSENT', 'PAID_LEAVE', 'LEAVE'];

function normalizeStatus(status) {
  const s = (status || 'ABSENT').toString().trim().toUpperCase();
  return ATTENDANCE_STATUS_META[s] ? s : 'ABSENT';
}

function formatDisplayDate(dateStr) {
  if (!dateStr) return '';
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function buildRecordsMap(records) {
  const map = {};
  if (!Array.isArray(records)) return map;
  for (const rec of records) {
    if (rec && rec.date) {
      const key = typeof rec.date === 'string' ? rec.date.slice(0, 10) : String(rec.date);
      map[key] = { ...rec, status: normalizeStatus(rec.status) };
    }
  }
  return map;
}

function normalizeDateList(list) {
  if (!Array.isArray(list)) return [];
  return list.map((d) => (typeof d === 'string' ? d.slice(0, 10) : String(d)));
}

/**
 * TeacherAttendanceCalendar
 * Monthly calendar view for a teacher. Unmarked days default to Present.
 * Days can be marked as Absent (deducted), Paid Leave (fully paid), or Leave (unpaid, deducted).
 */
export default function TeacherAttendanceCalendar({
  teacherId,
  teacherName,
  monthYear: propMonthYear,
  initialMonthYear,
  onAttendanceChange,
  onMonthChange,
}) {
  const { success, error } = useToast();

  const getCurrentMonthYear = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  };

  const [internalMonthYear, setInternalMonthYear] = useState(
    propMonthYear || initialMonthYear || getCurrentMonthYear()
  );
  const [absentDays, setAbsentDays] = useState([]); // Array of 'YYYY-MM-DD'
  const [paidLeaveDays, setPaidLeaveDays] = useState([]); // Array of 'YYYY-MM-DD'
  const [leaveDays, setLeaveDays] = useState([]); // Array of 'YYYY-MM-DD'
  const [recordsByDate, setRecordsByDate] = useState({}); // { 'YYYY-MM-DD': TeacherAttendanceRecordResponse }
  const [loading, setLoading] = useState(true);
  const [togglingDate, setTogglingDate] = useState(null);

  // Modal state when marking or editing a day
  const [modalDate, setModalDate] = useState(null);
  const [modalExistingStatus, setModalExistingStatus] = useState(null);
  const [selectedStatus, setSelectedStatus] = useState('ABSENT');
  const [reasonInput, setReasonInput] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [submittingModal, setSubmittingModal] = useState(false);

  // Active month is prop if provided, else internal state
  const activeMonthYear = propMonthYear || internalMonthYear;

  // Sync internal state when initialMonthYear changes (if propMonthYear not provided)
  useEffect(() => {
    if (initialMonthYear && !propMonthYear) {
      setInternalMonthYear(initialMonthYear);
    }
  }, [initialMonthYear, propMonthYear]);

  // Keep callbacks in refs to avoid recreating callbacks or triggering effects
  const onAttendanceChangeRef = useRef(onAttendanceChange);
  useEffect(() => {
    onAttendanceChangeRef.current = onAttendanceChange;
  }, [onAttendanceChange]);

  const onMonthChangeRef = useRef(onMonthChange);
  useEffect(() => {
    onMonthChangeRef.current = onMonthChange;
  }, [onMonthChange]);

  // Real calendar calculations for selected month & year
  const { yearNum, monthNum, daysInMonth } = parseMonthYear(activeMonthYear);
  const firstDayOfWeek = new Date(yearNum, monthNum - 1, 1).getDay(); // 0 is Sun

  const monthLabel = new Date(yearNum, monthNum - 1, 1).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  const totalAbsent = absentDays.length;
  const totalPaidLeave = paidLeaveDays.length;
  const totalLeave = leaveDays.length;
  const totalUnpaid = totalAbsent + totalLeave;
  const totalMarked = totalAbsent + totalPaidLeave + totalLeave;
  const totalPresent = Math.max(0, daysInMonth - totalMarked);

  const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const notifyParent = useCallback(
    (absCnt, paidLvCnt, lvCnt) => {
      if (!onAttendanceChangeRef.current) return;
      const presCnt = Math.max(0, daysInMonth - (absCnt + paidLvCnt + lvCnt));
      onAttendanceChangeRef.current(absCnt, presCnt, daysInMonth, teacherId, {
        absent_days_count: absCnt,
        paid_leave_days_count: paidLvCnt,
        leave_days_count: lvCnt,
        present_days_count: presCnt,
      });
    },
    [daysInMonth, teacherId]
  );

  const applyAttendanceResponse = useCallback((res) => {
    const abs = normalizeDateList(res?.absent_days || res?.absent_dates);
    const paidLv = normalizeDateList(res?.paid_leave_days || res?.paid_leave_dates);
    const lv = normalizeDateList(res?.leave_days || res?.leave_dates);
    setAbsentDays(abs);
    setPaidLeaveDays(paidLv);
    setLeaveDays(lv);
    setRecordsByDate(buildRecordsMap(res?.records));
    return { abs, paidLv, lv };
  }, []);

  // Load attendance records for teacher & activeMonthYear
  const loadAttendance = useCallback(async () => {
    if (!teacherId || !activeMonthYear) return;
    setLoading(true);
    try {
      const res = await teacherApi.getTeacherAttendance(teacherId, { month_year: activeMonthYear });
      applyAttendanceResponse(res);
    } catch (err) {
      console.error('Failed to load teacher attendance:', err);
      error(err.message || 'Failed to load teacher attendance');
    } finally {
      setLoading(false);
    }
  }, [teacherId, activeMonthYear, error, applyAttendanceResponse]);

  useEffect(() => {
    loadAttendance();
  }, [loadAttendance]);

  const updateMonth = (newMy) => {
    setInternalMonthYear(newMy);
    if (onMonthChangeRef.current) {
      onMonthChangeRef.current(newMy);
    }
  };

  // Navigate months
  const handlePrevMonth = () => {
    const parts = (activeMonthYear || '').split('-');
    if (parts.length !== 2) return;
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const date = new Date(y, m - 2, 1);
    const newY = date.getFullYear();
    const newM = String(date.getMonth() + 1).padStart(2, '0');
    updateMonth(`${newY}-${newM}`);
  };

  const handleNextMonth = () => {
    const parts = (activeMonthYear || '').split('-');
    if (parts.length !== 2) return;
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const date = new Date(y, m, 1);
    const newY = date.getFullYear();
    const newM = String(date.getMonth() + 1).padStart(2, '0');
    updateMonth(`${newY}-${newM}`);
  };

  const closeModal = () => {
    if (submittingModal) return;
    setModalDate(null);
    setModalExistingStatus(null);
    setSelectedStatus('ABSENT');
    setReasonInput('');
    setReasonError('');
  };

  // Handle clicking a day cell:
  // - Present day -> open modal to choose Absent / Paid Leave / Leave + reason
  // - Marked day -> open modal with Restore Present button or switch state/reason
  const handleDayClick = (dateStr) => {
    if (togglingDate || submittingModal) return;
    const existingRec = recordsByDate[dateStr];
    setModalDate(dateStr);
    if (existingRec) {
      const st = normalizeStatus(existingRec.status);
      setModalExistingStatus(st);
      setSelectedStatus(st);
      setReasonInput(existingRec.reason || '');
    } else {
      setModalExistingStatus(null);
      setSelectedStatus('ABSENT');
      setReasonInput('');
    }
    setReasonError('');
  };

  // Restore a marked day back to Present (deletes row)
  const togglePresentDay = async (dateStr) => {
    setTogglingDate(dateStr);

    const prevAbsent = absentDays;
    const prevPaidLeave = paidLeaveDays;
    const prevLeave = leaveDays;
    const prevRecordsByDate = recordsByDate;

    const newAbsent = absentDays.filter((d) => d !== dateStr);
    const newPaidLeave = paidLeaveDays.filter((d) => d !== dateStr);
    const newLeave = leaveDays.filter((d) => d !== dateStr);
    const nextRecords = { ...recordsByDate };
    delete nextRecords[dateStr];

    // Optimistic update
    setAbsentDays(newAbsent);
    setPaidLeaveDays(newPaidLeave);
    setLeaveDays(newLeave);
    setRecordsByDate(nextRecords);
    notifyParent(newAbsent.length, newPaidLeave.length, newLeave.length);

    try {
      const res = await teacherApi.toggleAttendance(teacherId, { date: dateStr });
      const { abs, paidLv, lv } = applyAttendanceResponse(res);
      notifyParent(abs.length, paidLv.length, lv.length);
      success(`Marked present on ${dateStr}`);
      if (modalDate === dateStr) {
        setModalDate(null);
        setModalExistingStatus(null);
        setReasonInput('');
      }
    } catch (err) {
      // Rollback on failure
      setAbsentDays(prevAbsent);
      setPaidLeaveDays(prevPaidLeave);
      setLeaveDays(prevLeave);
      setRecordsByDate(prevRecordsByDate);
      notifyParent(prevAbsent.length, prevPaidLeave.length, prevLeave.length);
      error(err.message || 'Failed to update attendance');
    } finally {
      setTogglingDate(null);
    }
  };

  // Confirm marking/updating a day as Absent, Paid Leave, or Leave
  const handleConfirmMark = async (e) => {
    e.preventDefault();
    if (!modalDate || submittingModal) return;

    const trimmedReason = reasonInput.trim();
    if (!trimmedReason) {
      setReasonError('Please select or enter a reason.');
      return;
    }

    setSubmittingModal(true);
    setTogglingDate(modalDate);
    setReasonError('');

    try {
      const res = await teacherApi.toggleAttendance(teacherId, {
        date: modalDate,
        status: selectedStatus,
        reason: trimmedReason,
      });
      const { abs, paidLv, lv } = applyAttendanceResponse(res);
      notifyParent(abs.length, paidLv.length, lv.length);
      const label = ATTENDANCE_STATUS_META[selectedStatus]?.label || selectedStatus;
      success(`Marked ${label} on ${modalDate} (${trimmedReason})`);
      setModalDate(null);
      setModalExistingStatus(null);
      setReasonInput('');
    } catch (err) {
      error(err.message || 'Failed to update attendance');
    } finally {
      setSubmittingModal(false);
      setTogglingDate(null);
    }
  };

  // Clear all marked days (mark all present)
  const handleMarkAllPresent = async () => {
    if (!teacherId || totalMarked === 0) return;
    try {
      const res = await teacherApi.saveMonthlyAttendance(teacherId, {
        month_year: activeMonthYear,
        absent_dates: [],
        absent_days: [],
        paid_leave_dates: [],
        leave_dates: [],
      });
      const { abs, paidLv, lv } = applyAttendanceResponse(res);
      notifyParent(abs.length, paidLv.length, lv.length);
      success('All days marked present for this month');
    } catch (err) {
      error(err.message || 'Failed to clear attendance marks');
    }
  };

  const sortedMarkedDates = Object.keys(recordsByDate).sort();

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
      {/* Month Navigation & Metrics Bar */}
      <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-50/70">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-bold text-slate-900 text-base">
              {teacherName ? `${teacherName} — Attendance` : 'Monthly Attendance View'}
            </h3>
            <span className="text-xs px-2 py-0.5 rounded-full bg-purple-100 text-[#714B67] font-semibold font-mono">
              {monthLabel}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Rule: Unmarked days default to Present. Mark days as Absent (deducted), Paid Leave (fully paid), or Leave (unpaid, deducted).
          </p>
        </div>

        {/* Month Selector Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-white border border-slate-300 rounded-lg p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 hover:bg-slate-100 rounded text-slate-600 transition"
              title="Previous Month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <input
              type="month"
              value={activeMonthYear}
              onChange={(e) => e.target.value && updateMonth(e.target.value)}
              className="text-xs font-bold text-slate-800 bg-transparent px-2 py-1 outline-none font-mono cursor-pointer"
            />
            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 hover:bg-slate-100 rounded text-slate-600 transition"
              title="Next Month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <Button
            size="xs"
            variant="secondary"
            onClick={loadAttendance}
            loading={loading}
            title="Reload attendance"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </Button>

          {totalMarked > 0 && (
            <Button
              size="xs"
              variant="outline"
              onClick={handleMarkAllPresent}
              className="text-xs text-emerald-700 hover:bg-emerald-50 border-emerald-300"
            >
              Mark All Present
            </Button>
          )}
        </div>
      </div>

      {/* Monthly Summary KPI Banner */}
      <div className="px-4 py-3 bg-gradient-to-r from-purple-50 via-slate-50 to-emerald-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="bg-white/80 p-2.5 rounded-lg border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
            Selected Month
          </span>
          <span className="font-mono font-bold text-slate-900 text-sm mt-0.5 block truncate">
            {monthLabel}
          </span>
          <span className="text-[10px] text-slate-500 font-mono">{daysInMonth} days</span>
        </div>

        <div className="bg-white/80 p-2.5 rounded-lg border border-emerald-200 shadow-2xs">
          <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">
            Present Days
          </span>
          <span className="font-mono font-black text-emerald-800 text-base mt-0.5 block">
            {totalPresent} / {daysInMonth}
          </span>
          <span className="text-[10px] text-emerald-700">Paid</span>
        </div>

        <div className="bg-white/80 p-2.5 rounded-lg border border-rose-200 shadow-2xs">
          <span className="text-[10px] font-bold text-rose-700 uppercase tracking-wider block">
            Unpaid (Deducted)
          </span>
          <span className="font-mono font-black text-rose-700 text-base mt-0.5 block">
            {totalUnpaid} {totalUnpaid === 1 ? 'day' : 'days'}
          </span>
          <span className="text-[10px] text-rose-600">
            {totalAbsent} absent + {totalLeave} leave
          </span>
        </div>

        <div className="bg-white/80 p-2.5 rounded-lg border border-rose-200 shadow-2xs">
          <span className="text-[10px] font-bold text-rose-600 uppercase tracking-wider block">
            Absent
          </span>
          <span className="font-mono font-black text-rose-700 text-base mt-0.5 block">
            {totalAbsent} {totalAbsent === 1 ? 'day' : 'days'}
          </span>
          <span className="text-[10px] text-rose-600">Deducted</span>
        </div>

        <div className="bg-white/80 p-2.5 rounded-lg border border-sky-200 shadow-2xs">
          <span className="text-[10px] font-bold text-sky-700 uppercase tracking-wider block">
            Paid Leave
          </span>
          <span className="font-mono font-black text-sky-700 text-base mt-0.5 block">
            {totalPaidLeave} {totalPaidLeave === 1 ? 'day' : 'days'}
          </span>
          <span className="text-[10px] text-sky-600">Fully paid</span>
        </div>

        <div className="bg-white/80 p-2.5 rounded-lg border border-amber-200 shadow-2xs">
          <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">
            Leave (Unpaid)
          </span>
          <span className="font-mono font-black text-amber-700 text-base mt-0.5 block">
            {totalLeave} {totalLeave === 1 ? 'day' : 'days'}
          </span>
          <span className="text-[10px] text-amber-600">Deducted</span>
        </div>
      </div>

      {/* Interactive Calendar Grid */}
      <div className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span className="font-medium">
            Click a present day to mark <strong>Absent</strong>, <strong>Paid Leave</strong>, or <strong>Leave</strong> (with reason), or click a marked day to restore <strong>Present</strong> or change its state.
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
              <span className="w-3 h-3 rounded-sm bg-emerald-100 border border-emerald-400 inline-block" />
              Present (Default)
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
              <span className="w-3 h-3 rounded-sm bg-rose-100 border border-rose-500 inline-block" />
              Absent (Deducted)
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
              <span className="w-3 h-3 rounded-sm bg-sky-100 border border-sky-500 inline-block" />
              Paid Leave (Paid)
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
              <span className="w-3 h-3 rounded-sm bg-amber-100 border border-amber-500 inline-block" />
              Leave (Unpaid)
            </span>
          </div>
        </div>

        {/* Calendar Day Header */}
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2 mb-1.5 text-center">
          {daysOfWeek.map((day, idx) => (
            <div
              key={day}
              className={`py-1.5 text-xs font-bold uppercase tracking-wider rounded ${
                idx === 0 ? 'text-rose-600 bg-rose-50/50' : 'text-slate-600 bg-slate-100/70'
              }`}
            >
              {day}
            </div>
          ))}
        </div>

        {/* Calendar Days Matrix */}
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {/* Empty cells before month start */}
          {Array.from({ length: firstDayOfWeek }).map((_, i) => (
            <div
              key={`empty-${i}`}
              className="min-h-[92px] sm:min-h-[108px] rounded-lg bg-slate-50/40 border border-dashed border-slate-200"
            />
          ))}

          {/* Month days */}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const dayNum = i + 1;
            const dayStr = String(dayNum).padStart(2, '0');
            const dateStr = `${activeMonthYear}-${dayStr}`;
            const record = recordsByDate[dateStr];
            const meta = record ? ATTENDANCE_STATUS_META[normalizeStatus(record.status)] : null;
            const reasonText = record?.reason?.trim();
            const markedByText = record?.marked_by?.trim();
            const isToggling = togglingDate === dateStr;
            const dayOfWeek = new Date(yearNum, monthNum - 1, dayNum).getDay();
            const isSunday = dayOfWeek === 0;
            const StatusIcon = meta ? meta.Icon : CheckCircle2;

            const tooltipText = meta
              ? `${meta.label}${reasonText ? ` — ${reasonText}` : ''}${
                  markedByText ? ` • Marked by ${markedByText}` : ''
                } (click to edit or restore Present)`
              : `Present on ${dateStr} (click to mark Absent, Paid Leave, or Leave)`;

            return (
              <button
                key={dateStr}
                type="button"
                onClick={() => handleDayClick(dateStr)}
                disabled={isToggling}
                title={tooltipText}
                className={`relative min-h-[92px] sm:min-h-[108px] p-2 rounded-xl text-left border transition-all cursor-pointer flex flex-col justify-between gap-1 group ${
                  meta
                    ? meta.cardClass
                    : 'bg-white hover:bg-emerald-50/40 border-slate-200 hover:border-emerald-300'
                }`}
              >
                {/* Day Number and Status Indicator */}
                <div className="flex items-center justify-between w-full">
                  <span
                    className={`font-mono text-sm sm:text-base font-bold ${
                      meta
                        ? meta.dayNumClass
                        : isSunday
                        ? 'text-rose-500'
                        : 'text-slate-800 group-hover:text-emerald-700'
                    }`}
                  >
                    {dayNum}
                  </span>

                  <StatusIcon
                    className={`w-4 h-4 shrink-0 ${
                      meta
                        ? meta.iconClass
                        : 'text-emerald-500 opacity-40 group-hover:opacity-100 transition-opacity'
                    }`}
                  />
                </div>

                {/* Status Badge + Reason / Marked By */}
                <div className="w-full space-y-1 min-w-0">
                  {meta ? (
                    <>
                      <div
                        className={`w-full text-center py-0.5 px-1 rounded font-bold text-[10px] tracking-wide uppercase shadow-2xs ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </div>
                      {reasonText && (
                        <p className={`text-[10px] font-semibold truncate leading-tight ${meta.reasonClass}`}>
                          {reasonText}
                        </p>
                      )}
                      {markedByText && (
                        <p className={`text-[9px] font-medium truncate leading-tight ${meta.markedByClass}`}>
                          By {markedByText}
                        </p>
                      )}
                    </>
                  ) : (
                    <div className="w-full text-center py-0.5 px-1 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[10px] tracking-wide uppercase">
                      Present
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Marked Days Detail Panel */}
        {sortedMarkedDates.length > 0 && (
          <div className="mt-5 border-t border-slate-200 pt-4">
            <div className="flex items-center justify-between mb-2.5">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <MessageSquareText className="w-3.5 h-3.5 text-slate-600" />
                <span>Marked Days Details ({sortedMarkedDates.length})</span>
              </h4>
              <span className="text-[11px] text-slate-500">
                Includes status, reason, and who marked each day
              </span>
            </div>

            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/40 overflow-hidden">
              {sortedMarkedDates.map((dateStr) => {
                const rec = recordsByDate[dateStr];
                const meta = ATTENDANCE_STATUS_META[normalizeStatus(rec?.status)];
                const reasonText = rec?.reason?.trim();
                const markedByText = rec?.marked_by?.trim();
                const markedByEmp = rec?.marked_by_employee_id?.trim();

                return (
                  <div
                    key={dateStr}
                    className={`px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs transition ${meta.rowClass}`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-mono font-bold ${meta.dateTextClass}`}>
                          {formatDisplayDate(dateStr)}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] uppercase ${meta.badgeClass}`}>
                          {meta.label}
                        </span>
                        <span className="font-semibold text-slate-900">
                          — {reasonText || 'No reason recorded'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 text-[11px] text-slate-600">
                        <UserCheck className="w-3 h-3 text-slate-500 shrink-0" />
                        <span>
                          Marked by{' '}
                          <strong className="text-slate-800">
                            {markedByText || 'Unknown'}
                          </strong>
                          {markedByEmp ? (
                            <span className="font-mono text-[10px] text-slate-500 ml-1">
                              ({markedByEmp})
                            </span>
                          ) : null}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => handleDayClick(dateStr)}
                        disabled={togglingDate === dateStr}
                      >
                        Change
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => togglePresentDay(dateStr)}
                        disabled={togglingDate === dateStr}
                        className="text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                      >
                        Mark Present
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Mark / Edit Attendance Day Modal */}
      <Modal
        isOpen={Boolean(modalDate)}
        onClose={closeModal}
        title={
          modalExistingStatus
            ? `Update Attendance — ${teacherName || 'Teacher'}`
            : `Mark Attendance — ${teacherName || 'Teacher'}`
        }
        subtitle={modalDate ? `Date: ${formatDisplayDate(modalDate)} (${modalDate})` : ''}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleConfirmMark} className="space-y-4">
          {/* Status Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-800 mb-1.5">
              Day Status <span className="text-rose-600">*</span>
            </label>
            <div className="grid grid-cols-3 gap-2">
              {MARKABLE_STATUSES.map((stKey) => {
                const meta = ATTENDANCE_STATUS_META[stKey];
                const isSelected = selectedStatus === stKey;
                return (
                  <button
                    key={stKey}
                    type="button"
                    onClick={() => setSelectedStatus(stKey)}
                    className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                      isSelected
                        ? meta.optionActiveClass
                        : `bg-white text-slate-700 border-slate-300 ${meta.optionHoverClass}`
                    }`}
                  >
                    <span className="block text-xs font-bold">{meta.label}</span>
                    <span
                      className={`block text-[10px] leading-tight mt-0.5 ${
                        isSelected ? 'text-white/90' : 'text-slate-500'
                      }`}
                    >
                      {stKey === 'PAID_LEAVE' ? 'Paid day' : 'Unpaid (deducted)'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-800 mb-1.5">
              Reason <span className="text-rose-600">*</span>
            </label>

            {/* Quick-pick options */}
            <div className="flex flex-wrap gap-1.5 mb-2.5">
              {QUICK_REASONS.map((option) => {
                const isSelected = reasonInput.trim().toLowerCase() === option.toLowerCase();
                const activeMeta = ATTENDANCE_STATUS_META[selectedStatus];
                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => {
                      setReasonInput(option);
                      setReasonError('');
                    }}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                      isSelected
                        ? activeMeta.optionActiveClass
                        : `bg-slate-50 text-slate-700 border-slate-300 ${activeMeta.optionHoverClass}`
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>

            <textarea
              rows={3}
              value={reasonInput}
              onChange={(e) => {
                setReasonInput(e.target.value);
                if (reasonError && e.target.value.trim()) {
                  setReasonError('');
                }
              }}
              placeholder="Enter reason or note (e.g. Sick Leave, Personal Work, Official Duty)..."
              autoFocus
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-odoo-600 focus:ring-2 focus:ring-odoo-500/20"
            />
            {reasonError && (
              <p className="mt-1 text-xs font-semibold text-rose-600">{reasonError}</p>
            )}
            <p className="mt-1 text-[11px] text-slate-500">
              {ATTENDANCE_STATUS_META[selectedStatus]?.shortNote}. Who marks it is recorded automatically.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <div>
              {modalExistingStatus && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => togglePresentDay(modalDate)}
                  disabled={submittingModal || togglingDate === modalDate}
                  className="text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                >
                  Restore Present
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={closeModal}
                disabled={submittingModal}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={selectedStatus === 'ABSENT' ? 'danger' : 'primary'}
                size="sm"
                loading={submittingModal}
                disabled={!reasonInput.trim() || submittingModal}
              >
                {modalExistingStatus
                  ? `Save (${ATTENDANCE_STATUS_META[selectedStatus]?.label})`
                  : `Mark ${ATTENDANCE_STATUS_META[selectedStatus]?.label}`}
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
