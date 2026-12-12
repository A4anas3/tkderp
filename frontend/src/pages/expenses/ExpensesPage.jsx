import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Plus,
  Wallet,
  Receipt,
  Users,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Tag,
  DollarSign,
  Calculator,
  Sparkles,
  Filter,
  RotateCcw,
  Printer,
  Edit2,
  Trash2,
} from 'lucide-react';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import Input from '../../components/common/Input';
import Select from '../../components/common/Select';
import Button from '../../components/common/Button';
import Badge from '../../components/common/Badge';
import PaginationBar from '../../components/common/PaginationBar';
import SalarySlipModal from '../../components/receipts/SalarySlipModal';
import { expenseApi, teacherApi } from '../../services/allApis';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { parseMonthYear } from '../../utils/calendarUtils';

const getMonthStrings = () => {
  const now = new Date();
  const cy = now.getFullYear();
  const cm = now.getMonth() + 1;
  const currentMonth = `${cy}-${String(cm).padStart(2, '0')}`;
  const prevDate = new Date(cy, cm - 2, 1);
  const lastMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
  return { currentMonth, lastMonth };
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const formatMonthLabel = (monthYearStr) => {
  const { yearNum, monthNum } = parseMonthYear(monthYearStr);
  const mName = MONTH_NAMES[monthNum - 1] || '';
  return mName ? `${mName} ${yearNum} (${monthYearStr})` : monthYearStr;
};

const formatINR = (amount) =>
  Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const sanitizeNonNegativeDays = (rawVal) => {
  if (rawVal === '' || rawVal === null || rawVal === undefined) return '';
  const parsed = parseInt(rawVal, 10);
  if (Number.isNaN(parsed)) return '0';
  return String(Math.max(0, parsed));
};

const formatPaidLeaveBreakup = (totalPaidLeave, attendancePaidLeave) => {
  const total = Math.max(0, parseInt(totalPaidLeave, 10) || 0);
  const att = Math.max(0, parseInt(attendancePaidLeave, 10) || 0);
  const diff = total - att;
  if (diff > 0) {
    return `${att} paid leave from attendance + ${diff} added by admin, fully paid`;
  }
  if (diff < 0) {
    return `${total} paid leave (${att} from attendance, ${Math.abs(diff)} reduced by admin), fully paid`;
  }
  return att > 0 ? `${att} paid leave from attendance, fully paid` : '0 paid leave, fully paid';
};

export default function ExpensesPage() {
  const { success, error } = useToast();
  const { isAdmin, isCashier } = useAuth();
  const canEditExpense = isAdmin || isCashier;
  const [activeTab, setActiveTab] = useState('daily'); // 'daily' | 'salaries' | 'categories'

  const { currentMonth: curMonthStr, lastMonth: prevMonthStr } = useMemo(() => getMonthStrings(), []);

  // Categories
  const [categories, setCategories] = useState([]);
  const [catList, setCatList] = useState([]);
  const [catPage, setCatPage] = useState(1);
  const [catTotal, setCatTotal] = useState(0);
  const [catTotalPages, setCatTotalPages] = useState(1);
  const [catLoading, setCatLoading] = useState(false);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catForm, setCatForm] = useState({ name: '', description: '', is_active: true });

  // Daily Expenses
  const [expenses, setExpenses] = useState([]);
  const [expTotal, setExpTotal] = useState(0);
  const [expTotalAmount, setExpTotalAmount] = useState(0);
  const [expPage, setExpPage] = useState(1);
  const [expSearch, setExpSearch] = useState('');
  const [expFromDate, setExpFromDate] = useState('');
  const [expToDate, setExpToDate] = useState('');
  const [expCategoryFilter, setExpCategoryFilter] = useState('ALL');
  const [expPaymentModeFilter, setExpPaymentModeFilter] = useState('ALL');
  const [expLoading, setExpLoading] = useState(true);
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [expForm, setExpForm] = useState({
    category_id: '',
    title: '',
    amount: '',
    expense_date: new Date().toISOString().split('T')[0],
    payment_mode: 'CASH',
    transaction_reference: '',
    notes: '',
  });
  const [editExpModalOpen, setEditExpModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [editExpError, setEditExpError] = useState('');
  const [editExpForm, setEditExpForm] = useState({
    category_id: '',
    title: '',
    amount: '',
    expense_date: '',
    payment_mode: 'CASH',
    transaction_reference: '',
    notes: '',
    edit_reason: '',
  });

  // Salaries
  const [salaries, setSalaries] = useState([]);
  const [salTotal, setSalTotal] = useState(0);
  const [salTotalPaidAmount, setSalTotalPaidAmount] = useState(0);
  const [salTotalSalaryAmount, setSalTotalSalaryAmount] = useState(0);
  const [salPage, setSalPage] = useState(1);
  const [salLoading, setSalLoading] = useState(true);
  const [salModalOpen, setSalModalOpen] = useState(false);
  const [salMonthFilter, setSalMonthFilter] = useState('ALL'); // 'ALL' | 'YYYY-MM'
  const [salStaffFilter, setSalStaffFilter] = useState('ALL'); // 'ALL' | 'id:<uuid>' | 'name:<name>'
  const [salStatusFilter, setSalStatusFilter] = useState('ALL'); // 'ALL' | 'PAID' | 'PENDING' | 'PARTIALLY_PAID'
  const [salSearch, setSalSearch] = useState('');
  const [salStaffOptions, setSalStaffOptions] = useState([]);
  const [salMonthOptions, setSalMonthOptions] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [salForm, setSalForm] = useState({
    employee_id: '',
    employee_name_snapshot: '',
    employee_type: 'TEACHER',
    month_year: curMonthStr,
    base_salary: '25000.00',
    holidays_count: '0',
    paid_leave_days_count: '0',
    salary_amount: '25000.00',
    paid_amount: '25000.00',
    payment_mode: 'UPI',
    payment_date: new Date().toISOString().split('T')[0],
    due_date: new Date().toISOString().split('T')[0],
    notes: '',
  });

  const [paidSalariesForMonth, setPaidSalariesForMonth] = useState([]);

  // Pay Salary Modal
  const [paySalaryModalOpen, setPaySalaryModalOpen] = useState(false);
  const [selectedSalRecord, setSelectedSalRecord] = useState(null);
  const [salTeacherAttendance, setSalTeacherAttendance] = useState(null); // { absent, paidLeave, leave } | null
  const [paySalTeacherAttendance, setPaySalTeacherAttendance] = useState(null); // { absent, paidLeave, leave } | null
  const [paySalForm, setPaySalForm] = useState({
    paid_amount: '',
    paid_leave_days_count: '0',
    payment_mode: 'UPI',
    payment_date: new Date().toISOString().split('T')[0],
    notes: '',
  });
  const [editSalModalOpen, setEditSalModalOpen] = useState(false);
  const [editingSalary, setEditingSalary] = useState(null);
  const [editSalError, setEditSalError] = useState('');
  const [editSalForm, setEditSalForm] = useState({
    salary_amount: '',
    paid_amount: '',
    due_date: '',
    payment_date: '',
    payment_mode: '',
    month_year: '',
    notes: '',
    base_salary: '',
    edit_reason: '',
  });

  const [submitting, setSubmitting] = useState(false);
  const [deletingExpense, setDeletingExpense] = useState(null);
  const [deleteExpError, setDeleteExpError] = useState('');
  const [deletingSalary, setDeletingSalary] = useState(null);
  const [deleteSalError, setDeleteSalError] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [salarySlipToShow, setSalarySlipToShow] = useState(null);

  // Load Categories (full list for dropdowns)
  const loadCategories = async () => {
    try {
      const res = await expenseApi.listCategories();
      const items = Array.isArray(res) ? res : res?.items || [];
      setCategories(items);
      if (items.length > 0 && !expForm.category_id) {
        setExpForm((prev) => ({ ...prev, category_id: items[0].id }));
      }
    } catch (err) {
      console.error('Failed to load categories:', err);
    }
  };

  // Load Paginated Categories (Tab 3)
  const loadCategoriesPage = useCallback(async () => {
    setCatLoading(true);
    try {
      const res = await expenseApi.listCategories({ page: catPage, page_size: 50 });
      if (Array.isArray(res)) {
        setCatList(res);
        setCatTotal(res.length);
        setCatTotalPages(1);
      } else {
        setCatList(res?.items || []);
        setCatTotal(res?.total ?? 0);
        setCatTotalPages(Math.max(1, res?.total_pages || 1));
      }
    } catch (err) {
      console.error('Failed to load paginated categories:', err);
    } finally {
      setCatLoading(false);
    }
  }, [catPage]);

  // Load Salary Filter Options (staff & months)
  const loadSalaryFilterOptions = useCallback(async () => {
    try {
      const res = await expenseApi.getSalaryFilterOptions();
      setSalStaffOptions(res?.staff || []);
      setSalMonthOptions(res?.months || []);
    } catch (err) {
      console.error('Failed to load salary filter options:', err);
    }
  }, []);

  // Load Expenses
  const loadExpenses = useCallback(async () => {
    setExpLoading(true);
    try {
      const params = {
        page: expPage,
        page_size: 50,
      };
      if (expSearch && expSearch.trim()) {
        params.search = expSearch.trim();
      }
      if (expFromDate) {
        params.from_date = expFromDate;
      }
      if (expToDate) {
        params.to_date = expToDate;
      }
      if (expCategoryFilter && expCategoryFilter !== 'ALL') {
        params.category_id = expCategoryFilter;
      }
      if (expPaymentModeFilter && expPaymentModeFilter !== 'ALL') {
        params.payment_mode = expPaymentModeFilter;
      }
      const res = await expenseApi.listExpenses(params);
      setExpenses(res.items || []);
      setExpTotal(res.total || 0);
      setExpTotalAmount(Number(res.total_amount ?? 0));
    } catch (err) {
      error(err.message || 'Failed to load expenses');
    } finally {
      setExpLoading(false);
    }
  }, [expPage, expSearch, expFromDate, expToDate, expCategoryFilter, expPaymentModeFilter]);

  // Load Salaries (covers current month, last month, and all months)
  const loadSalaries = useCallback(async () => {
    setSalLoading(true);
    try {
      const params = {
        page: salPage,
        page_size: 50,
      };
      if (salMonthFilter && salMonthFilter !== 'ALL') {
        params.month_year = salMonthFilter;
      }
      if (salStatusFilter && salStatusFilter !== 'ALL') {
        params.status_filter = salStatusFilter;
      }
      if (salStaffFilter && salStaffFilter !== 'ALL') {
        if (salStaffFilter.startsWith('id:')) {
          params.employee_id = salStaffFilter.slice(3);
        } else if (salStaffFilter.startsWith('name:')) {
          params.employee_name = salStaffFilter.slice(5);
        }
      }
      if (salSearch && salSearch.trim()) {
        params.search = salSearch.trim();
      }
      const res = await expenseApi.listSalaries(params);
      setSalaries(res.items || []);
      setSalTotal(res.total || 0);
      setSalTotalPaidAmount(Number(res.total_paid_amount ?? res.total_amount ?? 0));
      setSalTotalSalaryAmount(Number(res.total_salary_amount ?? 0));
    } catch (err) {
      error(err.message || 'Failed to load salary records');
    } finally {
      setSalLoading(false);
    }
  }, [salPage, salMonthFilter, salStatusFilter, salStaffFilter, salSearch]);

  useEffect(() => {
    loadCategories();
    loadSalaryFilterOptions();
    teacherApi.list({ page: 1, page_size: 100 }).then((res) => {
      setTeachers(res.items || []);
    });
  }, [loadSalaryFilterOptions]);

  const mergedSalaryMonths = useMemo(() => {
    const set = new Set([curMonthStr, prevMonthStr, ...salMonthOptions]);
    return Array.from(set).filter(Boolean).sort((a, b) => b.localeCompare(a));
  }, [curMonthStr, prevMonthStr, salMonthOptions]);

  const mergedStaffOptions = useMemo(() => {
    if (salStaffOptions.length > 0) return salStaffOptions;
    return teachers.map((t) => ({
      key: `id:${t.id}`,
      label: `${t.name} (Faculty)`,
      employee_id: t.id,
      employee_name: t.name,
      employee_type: 'TEACHER',
    }));
  }, [salStaffOptions, teachers]);

  const hasActiveExpFilters = Boolean(
    expFromDate ||
      expToDate ||
      expCategoryFilter !== 'ALL' ||
      expPaymentModeFilter !== 'ALL' ||
      expSearch.trim()
  );

  const handleResetExpFilters = () => {
    setExpFromDate('');
    setExpToDate('');
    setExpCategoryFilter('ALL');
    setExpPaymentModeFilter('ALL');
    setExpSearch('');
    setExpPage(1);
  };

  const hasActiveSalFilters = Boolean(
    salStaffFilter !== 'ALL' ||
      salMonthFilter !== 'ALL' ||
      salStatusFilter !== 'ALL' ||
      salSearch.trim()
  );

  const handleResetSalFilters = () => {
    setSalStaffFilter('ALL');
    setSalMonthFilter('ALL');
    setSalStatusFilter('ALL');
    setSalSearch('');
    setSalPage(1);
  };

  useEffect(() => {
    if (activeTab === 'daily') loadExpenses();
    if (activeTab === 'salaries') loadSalaries();
    if (activeTab === 'categories') loadCategoriesPage();
  }, [activeTab, loadExpenses, loadSalaries, loadCategoriesPage]);

  // Helper formula: Payable = monthly salary - (per-day rate x (absent days + unpaid leave days))
  // per-day rate = monthly salary / real days in that month (31/30/28/29)
  // Paid leave days and holidays are paid days, never deducted.
  const calculatePayableSalary = useCallback(
    (baseSalaryVal, monthYearVal, absentCountVal, holidaysCountVal = 0, leaveCountVal = 0, paidLeaveCountVal = 0) => {
      const base = parseFloat(baseSalaryVal) || 0;
      const { daysInMonth } = parseMonthYear(monthYearVal);
      const perDayRate = daysInMonth > 0 ? base / daysInMonth : 0;
      const absDays = Math.max(0, parseInt(absentCountVal, 10) || 0);
      const leaveDays = Math.max(0, parseInt(leaveCountVal, 10) || 0);
      const paidLeaveDays = Math.max(0, parseInt(paidLeaveCountVal, 10) || 0);
      const unpaidDays = absDays + leaveDays;
      const deduction = perDayRate * unpaidDays;
      const payable = Math.max(0, base - deduction);
      return {
        daysInMonth,
        perDayRate,
        absentDays: absDays,
        leaveDays,
        paidLeaveDays,
        unpaidDays,
        holidays: parseInt(holidaysCountVal, 10) || 0,
        deduction,
        payable: Math.round(payable * 100) / 100,
      };
    },
    []
  );

  // Fetch teacher attendance breakup when teacher or month changes in create salary form
  useEffect(() => {
    if (salForm.employee_type !== 'TEACHER' || !salForm.employee_name_snapshot) {
      setSalTeacherAttendance(null);
      setSalForm((prev) =>
        prev.paid_leave_days_count === '0' ? prev : { ...prev, paid_leave_days_count: '0' }
      );
      return;
    }
    const matched = teachers.find(
      (t) => t.name.toLowerCase() === salForm.employee_name_snapshot.trim().toLowerCase()
    );
    if (!matched) {
      setSalTeacherAttendance(null);
      setSalForm((prev) =>
        prev.paid_leave_days_count === '0' ? prev : { ...prev, paid_leave_days_count: '0' }
      );
      return;
    }
    let active = true;
    teacherApi
      .getTeacherAttendance(matched.id, { month_year: salForm.month_year })
      .then((res) => {
        if (!active) return;
        const absCnt = res.absent_days_count ?? 0;
        const paidLvCnt = res.paid_leave_days_count ?? 0;
        const lvCnt = res.leave_days_count ?? 0;
        setSalTeacherAttendance({ absent: absCnt, paidLeave: paidLvCnt, leave: lvCnt });
        // Auto-calculate payable and default paid leave from attendance
        setSalForm((prev) => {
          const calc = calculatePayableSalary(
            prev.base_salary,
            prev.month_year,
            absCnt,
            prev.holidays_count,
            lvCnt,
            paidLvCnt
          );
          return {
            ...prev,
            employee_id: matched.id,
            paid_leave_days_count: String(paidLvCnt),
            salary_amount: calc.payable.toFixed(2),
            paid_amount: calc.payable.toFixed(2),
          };
        });
      })
      .catch(() => {
        if (!active) return;
        setSalTeacherAttendance({ absent: 0, paidLeave: 0, leave: 0 });
        setSalForm((prev) => ({ ...prev, paid_leave_days_count: '0' }));
      });
    return () => {
      active = false;
    };
  }, [salForm.employee_name_snapshot, salForm.month_year, salForm.employee_type, teachers, calculatePayableSalary]);

  // Load paid salary records for the selected month to show informational 'Already paid' note
  useEffect(() => {
    if (!salModalOpen || !salForm.month_year) return;
    let isCurrent = true;
    expenseApi
      .listSalaries({
        month_year: salForm.month_year.trim(),
        status_filter: 'PAID',
        page_size: 100,
      })
      .then((res) => {
        if (isCurrent) {
          setPaidSalariesForMonth(res?.items || []);
        }
      })
      .catch((err) => {
        console.warn('Failed to fetch paid salaries for month:', err);
      });
    return () => {
      isCurrent = false;
    };
  }, [salModalOpen, salForm.month_year]);

  // Informational check: has this employee already received paid salary for the selected month?
  const isAlreadyPaid = useMemo(() => {
    const rawName = salForm.employee_name_snapshot?.trim();
    if (!rawName) return false;
    const normName = rawName.toLowerCase();
    const empId = salForm.employee_id;
    const curMonth = salForm.month_year?.trim();

    // Check all candidates across paidSalariesForMonth and loaded salaries
    const candidateList = [...paidSalariesForMonth, ...salaries];
    return candidateList.some((r) => {
      if (r.month_year !== curMonth) return false;
      const isPaid =
        r.status === 'PAID' ||
        (Number(r.paid_amount || 0) > 0 &&
          Number(r.paid_amount || 0) >= Number(r.salary_amount || 0));
      if (!isPaid) return false;

      if (empId && r.employee_id && String(r.employee_id) === String(empId)) {
        return true;
      }
      const rName = r.employee_name_snapshot?.trim()?.toLowerCase();
      return rName && rName === normName;
    });
  }, [salForm.employee_name_snapshot, salForm.employee_id, salForm.month_year, paidSalariesForMonth, salaries]);

  // Explicit auto-calculate action triggered by user button
  const handleAutoCalculate = () => {
    const attPaidLv = salTeacherAttendance?.paidLeave ?? 0;
    const editedPaidLv = Math.max(0, parseInt(salForm.paid_leave_days_count, 10) || 0);
    const calc = calculatePayableSalary(
      salForm.base_salary,
      salForm.month_year,
      salTeacherAttendance?.absent ?? 0,
      salForm.holidays_count,
      salTeacherAttendance?.leave ?? 0,
      editedPaidLv
    );
    setSalForm((prev) => ({
      ...prev,
      salary_amount: calc.payable.toFixed(2),
      paid_amount: calc.payable.toFixed(2),
    }));
    const paidLeaveDesc = formatPaidLeaveBreakup(calc.paidLeaveDays, attPaidLv);
    success(
      `Payable auto-calculated: ₹${calc.payable.toFixed(2)} (${calc.absentDays} absent + ${calc.leaveDays} leave deducted at ₹${calc.perDayRate.toFixed(2)}/day, ${paidLeaveDesc}, ${calc.holidays} holidays fully paid)`
    );
  };

  // Create Category
  const handleCreateCategory = async (e) => {
    e.preventDefault();
    if (!catForm.name.trim()) return;
    setSubmitting(true);
    try {
      await expenseApi.createCategory({
        name: catForm.name.trim(),
        description: catForm.description.trim() || null,
        is_active: true,
      });
      success(`Expense category created: ${catForm.name}`);
      setCatModalOpen(false);
      setCatForm({ name: '', description: '', is_active: true });
      loadCategories();
      loadCategoriesPage();
    } catch (err) {
      error(err.message || 'Failed to create category');
    } finally {
      setSubmitting(false);
    }
  };

  // Create Daily Expense
  const handleCreateExpense = async (e) => {
    e.preventDefault();
    if (!expForm.title.trim() || !expForm.amount) {
      error('Title and amount are required');
      return;
    }
    setSubmitting(true);
    try {
      await expenseApi.createExpense({
        category_id: expForm.category_id,
        title: expForm.title.trim(),
        amount: parseFloat(expForm.amount),
        expense_date: expForm.expense_date,
        payment_mode: expForm.payment_mode,
        transaction_reference: expForm.transaction_reference.trim() || null,
        notes: expForm.notes.trim() || null,
      });
      success('Daily expense recorded');
      setExpModalOpen(false);
      setExpForm({
        category_id: categories[0]?.id || '',
        title: '',
        amount: '',
        expense_date: new Date().toISOString().split('T')[0],
        payment_mode: 'CASH',
        transaction_reference: '',
        notes: '',
      });
      loadExpenses();
    } catch (err) {
      error(err.message || 'Failed to record expense');
    } finally {
      setSubmitting(false);
    }
  };

  // Edit Daily Expense
  const handleOpenEditExpense = (exp) => {
    setEditingExpense(exp);
    setEditExpForm({
      category_id: exp.category_id || '',
      title: exp.title || '',
      amount: exp.amount != null ? String(exp.amount) : '',
      expense_date: exp.expense_date || new Date().toISOString().split('T')[0],
      payment_mode: exp.payment_mode || 'CASH',
      transaction_reference: exp.transaction_reference || '',
      notes: exp.notes || '',
      edit_reason: '',
    });
    setEditExpError('');
    setEditExpModalOpen(true);
  };

  const handleCloseEditExpense = () => {
    setEditExpModalOpen(false);
    setEditingExpense(null);
    setEditExpError('');
  };

  const handleUpdateExpense = async (e) => {
    e.preventDefault();
    if (!editingExpense) return;

    if (!editExpForm.title.trim() || editExpForm.title.trim().length < 2) {
      const msg = 'Expense title is required (at least 2 characters)';
      setEditExpError(msg);
      error(msg);
      return;
    }
    if (!editExpForm.category_id) {
      const msg = 'Please select an expense category';
      setEditExpError(msg);
      error(msg);
      return;
    }
    const parsedAmt = parseFloat(editExpForm.amount);
    if (editExpForm.amount === '' || isNaN(parsedAmt) || parsedAmt <= 0) {
      const msg = 'Amount must be greater than 0';
      setEditExpError(msg);
      error(msg);
      return;
    }
    if (!editExpForm.expense_date) {
      const msg = 'Expense date is required';
      setEditExpError(msg);
      error(msg);
      return;
    }
    if (!editExpForm.edit_reason.trim()) {
      const msg = 'Reason for editing is required';
      setEditExpError(msg);
      error(msg);
      return;
    }

    setEditExpError('');
    setSubmitting(true);
    try {
      await expenseApi.updateExpense(editingExpense.id, {
        category_id: editExpForm.category_id,
        title: editExpForm.title.trim(),
        amount: parsedAmt,
        expense_date: editExpForm.expense_date,
        payment_mode: editExpForm.payment_mode,
        transaction_reference: editExpForm.transaction_reference.trim() || null,
        notes: editExpForm.notes.trim() || null,
        edit_reason: editExpForm.edit_reason.trim(),
      });
      success('Expense updated successfully');
      handleCloseEditExpense();
      await loadExpenses();
    } catch (err) {
      const msg = err.message || 'Failed to update expense';
      setEditExpError(msg);
      error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  // Delete Daily Expense
  const handleOpenDeleteExpense = (exp) => {
    setDeleteExpError('');
    setDeletingExpense(exp);
  };

  const handleCloseDeleteExpense = () => {
    if (deleteLoading) return;
    setDeletingExpense(null);
    setDeleteExpError('');
  };

  const handleConfirmDeleteExpense = async () => {
    if (!deletingExpense) return;
    setDeleteExpError('');
    setDeleteLoading(true);
    try {
      await expenseApi.deleteExpense(deletingExpense.id);
      success(`Expense deleted: ${deletingExpense.title}`);
      setDeletingExpense(null);
      if (expenses.length === 1 && expPage > 1) {
        setExpPage((p) => p - 1);
      } else {
        await loadExpenses();
      }
    } catch (err) {
      const msg = err.message || 'Failed to delete expense';
      setDeleteExpError(msg);
      error(msg);
    } finally {
      setDeleteLoading(false);
    }
  };

  // Create Salary Record & Disburse Payment in One Click
  const handleCreateSalary = async (e) => {
    e.preventDefault();
    if (!salForm.employee_name_snapshot.trim() || !salForm.salary_amount) {
      error('Employee name and salary amount are required');
      return;
    }

    const paidAmt = parseFloat(salForm.paid_amount);
    if (!salForm.paid_amount || isNaN(paidAmt) || paidAmt <= 0) {
      error('Paid amount must be greater than 0');
      return;
    }

    setSubmitting(true);
    let createdRecord = null;
    try {
      const finalPaidLeave =
        salForm.employee_type === 'TEACHER'
          ? Math.max(0, parseInt(salForm.paid_leave_days_count, 10) || 0)
          : undefined;
      createdRecord = await expenseApi.createSalary({
        employee_id: salForm.employee_id || undefined,
        employee_name_snapshot: salForm.employee_name_snapshot.trim(),
        employee_type: salForm.employee_type,
        month_year: salForm.month_year,
        salary_amount: parseFloat(salForm.salary_amount),
        due_date: salForm.due_date,
        base_salary: salForm.base_salary ? parseFloat(salForm.base_salary) : undefined,
        holidays_count: parseInt(salForm.holidays_count, 10) || 0,
        paid_leave_days_count: finalPaidLeave,
        notes: salForm.notes.trim() || null,
      });
    } catch (err) {
      error(err.message || 'Failed to create salary record');
      setSubmitting(false);
      return;
    }

    try {
      const mode = salForm.payment_mode || 'UPI';
      const payDate = salForm.payment_date || new Date().toISOString().split('T')[0];
      await expenseApi.paySalary(createdRecord.id, {
        paid_amount: paidAmt,
        payment_mode: mode,
        payment_date: payDate,
        notes: salForm.notes.trim() || null,
      });
      success(`Salary payment recorded via ${mode} for ${salForm.employee_name_snapshot}`);
      setSalModalOpen(false);
      setSalForm({
        employee_id: '',
        employee_name_snapshot: '',
        employee_type: 'TEACHER',
        month_year: curMonthStr,
        base_salary: '25000.00',
        holidays_count: '0',
        paid_leave_days_count: '0',
        salary_amount: '25000.00',
        paid_amount: '25000.00',
        payment_mode: 'UPI',
        payment_date: new Date().toISOString().split('T')[0],
        due_date: new Date().toISOString().split('T')[0],
        notes: '',
      });
      loadSalaries();
      loadSalaryFilterOptions();
    } catch (payErr) {
      error(`Salary record created, but payment failed: ${payErr.message || 'Payment recording failed'}. Record remains PENDING.`);
      setSalModalOpen(false);
      loadSalaries();
      loadSalaryFilterOptions();
    } finally {
      setSubmitting(false);
    }
  };

  // Pay Salary
  const handleOpenPaySalary = async (record) => {
    setSelectedSalRecord(record);
    const balance = Number(record.salary_amount) - Number(record.paid_amount);
    const hasStoredPaidLeave =
      record.paid_leave_days_count !== null && record.paid_leave_days_count !== undefined;
    const initialPaidLeave = hasStoredPaidLeave
      ? Math.max(0, Number(record.paid_leave_days_count))
      : 0;
    const initialAttPaidLeave =
      record.attendance_paid_leave_days_count !== null &&
      record.attendance_paid_leave_days_count !== undefined
        ? Math.max(0, Number(record.attendance_paid_leave_days_count))
        : initialPaidLeave;
    setPaySalForm({
      paid_amount: balance > 0 ? balance.toFixed(2) : '0.00',
      paid_leave_days_count: String(initialPaidLeave),
      payment_mode: 'UPI',
      payment_date: new Date().toISOString().split('T')[0],
      notes: '',
    });
    setPaySalTeacherAttendance(
      record.absent_days_count !== null && record.absent_days_count !== undefined
        ? {
            absent: record.absent_days_count ?? 0,
            paidLeave: initialAttPaidLeave,
            leave: record.leave_days_count ?? 0,
          }
        : null
    );
    setPaySalaryModalOpen(true);

    if (record.employee_type === 'TEACHER') {
      const matchTeacher =
        teachers.find((t) => record.employee_id && t.id === record.employee_id) ||
        teachers.find((t) => t.name.toLowerCase() === record.employee_name_snapshot.toLowerCase());
      const targetTeacherId = record.employee_id || matchTeacher?.id;
      if (targetTeacherId) {
        try {
          const att = await teacherApi.getTeacherAttendance(targetTeacherId, {
            month_year: record.month_year,
          });
          const attPaidLv = att.paid_leave_days_count ?? 0;
          setPaySalTeacherAttendance({
            absent: att.absent_days_count ?? 0,
            paidLeave: attPaidLv,
            leave: att.leave_days_count ?? 0,
          });
          if (!hasStoredPaidLeave) {
            setPaySalForm((prev) => ({
              ...prev,
              paid_leave_days_count: String(attPaidLv),
            }));
          }
        } catch (e) {
          console.error('Error fetching teacher attendance counts:', e);
        }
      }
    }
  };

  const handlePaySalarySubmit = async (e) => {
    e.preventDefault();
    if (!selectedSalRecord) return;
    setSubmitting(true);
    try {
      const payload = {
        paid_amount: parseFloat(paySalForm.paid_amount),
        payment_mode: paySalForm.payment_mode,
        payment_date: paySalForm.payment_date,
        notes: paySalForm.notes.trim() || null,
      };
      if (selectedSalRecord.employee_type === 'TEACHER') {
        payload.paid_leave_days_count = Math.max(
          0,
          parseInt(paySalForm.paid_leave_days_count, 10) || 0
        );
      }
      await expenseApi.paySalary(selectedSalRecord.id, payload);
      success(`Salary payment recorded via ${paySalForm.payment_mode} for ${selectedSalRecord.employee_name_snapshot}`);
      setPaySalaryModalOpen(false);
      loadSalaries();
    } catch (err) {
      error(err.message || 'Failed to record salary payment');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenSalarySlip = async (record) => {
    try {
      const slipData = await expenseApi.getSalarySlip(record.id);
      setSalarySlipToShow(slipData);
    } catch (err) {
      error(err.message || 'Failed to load salary slip');
    }
  };

  // Edit Salary Entry
  const handleOpenEditSalary = (record) => {
    setEditingSalary(record);
    setEditSalForm({
      salary_amount: record.salary_amount != null ? String(record.salary_amount) : '',
      paid_amount: record.paid_amount != null ? String(record.paid_amount) : '0.00',
      due_date: record.due_date || '',
      payment_date: record.payment_date || '',
      payment_mode: record.payment_mode || '',
      month_year: record.month_year || '',
      notes: record.notes || '',
      base_salary: record.base_salary != null ? String(record.base_salary) : '',
      edit_reason: '',
    });
    setEditSalError('');
    setEditSalModalOpen(true);
  };

  const handleCloseEditSalary = () => {
    setEditSalModalOpen(false);
    setEditingSalary(null);
    setEditSalError('');
  };

  const handleUpdateSalary = async (e) => {
    e.preventDefault();
    if (!editingSalary) return;

    const cleanMonth = editSalForm.month_year.trim();
    if (!/^\d{4}-\d{2}$/.test(cleanMonth)) {
      const msg = 'Month must be in YYYY-MM format (e.g. 2026-12)';
      setEditSalError(msg);
      error(msg);
      return;
    }
    const monthPart = parseInt(cleanMonth.split('-')[1], 10);
    if (monthPart < 1 || monthPart > 12) {
      const msg = 'Month must be between 01 and 12';
      setEditSalError(msg);
      error(msg);
      return;
    }

    const parsedPayable = parseFloat(editSalForm.salary_amount);
    if (editSalForm.salary_amount === '' || isNaN(parsedPayable) || parsedPayable < 0) {
      const msg = 'Payable salary amount must be 0 or greater';
      setEditSalError(msg);
      error(msg);
      return;
    }

    const parsedPaid = parseFloat(editSalForm.paid_amount);
    if (editSalForm.paid_amount === '' || isNaN(parsedPaid) || parsedPaid < 0) {
      const msg = 'Paid amount must be 0 or greater';
      setEditSalError(msg);
      error(msg);
      return;
    }

    if (parsedPaid > parsedPayable) {
      const msg = 'Paid amount cannot exceed payable salary';
      setEditSalError(msg);
      error(msg);
      return;
    }

    let parsedBase = null;
    if (editSalForm.base_salary !== '' && editSalForm.base_salary !== null) {
      parsedBase = parseFloat(editSalForm.base_salary);
      if (isNaN(parsedBase) || parsedBase < 0) {
        const msg = 'Base salary must be 0 or greater';
        setEditSalError(msg);
        error(msg);
        return;
      }
    }

    if (!editSalForm.due_date) {
      const msg = 'Due date is required';
      setEditSalError(msg);
      error(msg);
      return;
    }

    if (parsedPaid > 0 && !editSalForm.payment_mode && editingSalary.payment_mode) {
      const msg = 'Please select a payment mode when paid amount is greater than 0';
      setEditSalError(msg);
      error(msg);
      return;
    }

    if (!editSalForm.edit_reason.trim()) {
      const msg = 'Reason for editing is required';
      setEditSalError(msg);
      error(msg);
      return;
    }

    const payload = {
      salary_amount: parsedPayable,
      paid_amount: parsedPaid,
      due_date: editSalForm.due_date,
      payment_date: editSalForm.payment_date || null,
      month_year: cleanMonth,
      notes: editSalForm.notes.trim() || null,
      base_salary: parsedBase,
      edit_reason: editSalForm.edit_reason.trim(),
    };
    if (editSalForm.payment_mode) {
      payload.payment_mode = editSalForm.payment_mode;
    } else if (editingSalary.payment_mode) {
      payload.payment_mode = null;
    }

    setEditSalError('');
    setSubmitting(true);
    try {
      await expenseApi.updateSalary(editingSalary.id, payload);
      success('Salary record updated successfully');
      handleCloseEditSalary();
      await loadSalaries();
      loadSalaryFilterOptions();
    } catch (err) {
      const msg = err.message || 'Failed to update salary record';
      setEditSalError(msg);
      error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  // Delete Salary Entry
  const handleOpenDeleteSalary = (record) => {
    setDeleteSalError('');
    setDeletingSalary(record);
  };

  const handleCloseDeleteSalary = () => {
    if (deleteLoading) return;
    setDeletingSalary(null);
    setDeleteSalError('');
  };

  const handleConfirmDeleteSalary = async () => {
    if (!deletingSalary) return;
    setDeleteSalError('');
    setDeleteLoading(true);
    try {
      await expenseApi.deleteSalary(deletingSalary.id);
      success(`Salary entry deleted for ${deletingSalary.employee_name_snapshot}`);
      setDeletingSalary(null);
      if (salaries.length === 1 && salPage > 1) {
        setSalPage((p) => p - 1);
      } else {
        await loadSalaries();
      }
      loadSalaryFilterOptions();
    } catch (err) {
      const msg = err.message || 'Failed to delete salary record';
      setDeleteSalError(msg);
      error(msg);
    } finally {
      setDeleteLoading(false);
    }
  };

  const expenseColumns = [
    {
      header: 'Title / Description',
      render: (exp) => (
        <div>
          <span className="font-bold text-black block">{exp.title}</span>
          <span className="text-[11px] text-slate-500 font-medium">
            Category: <strong className="text-slate-700">{exp.category_name}</strong>
          </span>
        </div>
      ),
    },
    {
      header: 'Amount',
      className: 'text-right font-mono font-bold text-rose-800 text-sm w-32',
      render: (exp) => `-₹${Number(exp.amount).toFixed(2)}`,
    },
    {
      header: 'Payment Mode',
      render: (exp) => (
        <div className="text-xs">
          <Badge size="xs" variant="neutral">
            {exp.payment_mode}
          </Badge>
          {exp.transaction_reference && (
            <span className="text-[11px] text-slate-500 block font-mono">
              Ref: {exp.transaction_reference}
            </span>
          )}
        </div>
      ),
    },
    {
      header: 'Expense Date',
      accessor: 'expense_date',
      className: 'font-mono text-xs w-28',
    },
    {
      header: 'Notes',
      accessor: 'notes',
      className: 'text-xs text-slate-500 max-w-xs truncate',
    },
    ...(canEditExpense
      ? [
          {
            header: 'Actions',
            className: 'text-right w-40 whitespace-nowrap',
            render: (exp) => (
              <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                <Button
                  size="xs"
                  variant="amber"
                  icon={Edit2}
                  onClick={() => handleOpenEditExpense(exp)}
                  title="Edit Expense"
                >
                  Edit
                </Button>
                <Button
                  size="xs"
                  variant="danger-soft"
                  icon={Trash2}
                  onClick={() => handleOpenDeleteExpense(exp)}
                  title="Delete Expense"
                >
                  Delete
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const salaryColumns = [
    {
      header: 'Staff / Faculty Name',
      render: (s) => (
        <div>
          <span className="font-bold text-black block">{s.employee_name_snapshot}</span>
          <span className="text-[11px] text-slate-500">
            Type: {s.employee_type} • Month: <strong className="font-mono text-black">{s.month_year}</strong>
          </span>
        </div>
      ),
    },
    {
      header: 'Payable Salary',
      className: 'text-right font-mono font-bold text-black w-32',
      render: (s) => `₹${Number(s.salary_amount).toFixed(2)}`,
    },
    {
      header: 'Paid Amount',
      className: 'text-right font-mono font-bold text-emerald-800 w-32',
      render: (s) => `₹${Number(s.paid_amount).toFixed(2)}`,
    },
    {
      header: 'Payment Mode',
      className: 'text-center w-28',
      render: (s) =>
        s.payment_mode ? (
          <Badge
            size="xs"
            variant={s.payment_mode === 'UPI' ? 'info' : s.payment_mode === 'CASH' ? 'warning' : 'neutral'}
          >
            {s.payment_mode}
          </Badge>
        ) : (
          <span className="text-slate-400 text-xs font-mono">—</span>
        ),
    },
    {
      header: 'Attendance',
      className: 'text-center w-36',
      render: (s) => {
        if (s.employee_type !== 'TEACHER') {
          return <span className="text-slate-400 text-xs">—</span>;
        }
        const cal = parseMonthYear(s.month_year);
        const absCnt = s.absent_days_count ?? 0;
        const paidLvCnt = s.paid_leave_days_count ?? 0;
        const attPaidLvCnt = s.attendance_paid_leave_days_count ?? paidLvCnt;
        const adminAddedPaidLv = s.admin_added_paid_leave_days_count ?? 0;
        const lvCnt = s.leave_days_count ?? 0;
        const holCnt = s.holidays_count ?? 0;
        const unpaidCnt = absCnt + lvCnt;
        const presCnt = Math.max(0, cal.daysInMonth - (absCnt + attPaidLvCnt + lvCnt));
        const paidLeaveTooltip =
          adminAddedPaidLv !== 0
            ? `${attPaidLvCnt} paid leave in attendance ${adminAddedPaidLv > 0 ? `+ ${adminAddedPaidLv}` : adminAddedPaidLv} admin`
            : `${paidLvCnt} paid leave`;
        return (
          <div className="flex flex-col items-center gap-0.5">
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                unpaidCnt > 0
                  ? 'bg-rose-100 text-rose-800 border border-rose-300'
                  : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
              }`}
              title={`${absCnt} absent, ${lvCnt} unpaid leave, ${paidLeaveTooltip} in ${s.month_year} (${presCnt} / ${cal.daysInMonth} present). Paid leave & holidays are paid days.`}
            >
              {absCnt} abs{lvCnt > 0 ? ` + ${lvCnt} lv` : ''}
            </span>
            {(paidLvCnt > 0 || adminAddedPaidLv !== 0) && (
              <span className="text-[10px] text-sky-700 font-medium">
                {paidLvCnt} paid leave
                {adminAddedPaidLv !== 0
                  ? ` (${attPaidLvCnt} att ${adminAddedPaidLv > 0 ? `+ ${adminAddedPaidLv}` : adminAddedPaidLv} admin)`
                  : ''}
              </span>
            )}
            {holCnt > 0 && (
              <span className="text-[10px] text-slate-500 font-medium">
                {holCnt} {holCnt === 1 ? 'holiday' : 'holidays'} (paid)
              </span>
            )}
          </div>
        );
      },
    },
    {
      header: 'Due Date',
      accessor: 'due_date',
      className: 'font-mono text-xs w-28',
    },
    {
      header: 'Status',
      className: 'text-center w-28',
      render: (s) => {
        const variants = {
          PAID: 'success',
          PARTIALLY_PAID: 'warning',
          PENDING: 'danger',
        };
        return (
          <Badge size="xs" variant={variants[s.status] || 'neutral'}>
            {s.status}
          </Badge>
        );
      },
    },
    {
      header: 'Actions',
      className: 'text-right w-64 whitespace-nowrap',
      render: (s) => (
        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
          <Button
            size="xs"
            variant="indigo"
            icon={Printer}
            onClick={() => handleOpenSalarySlip(s)}
            title="View, Print & Share Salary Slip"
          >
            Slip
          </Button>
          {canEditExpense && (
            <>
              <Button
                size="xs"
                variant="amber"
                icon={Edit2}
                onClick={() => handleOpenEditSalary(s)}
                title="Edit Salary Entry"
              >
                Edit
              </Button>
              <Button
                size="xs"
                variant="danger-soft"
                icon={Trash2}
                onClick={() => handleOpenDeleteSalary(s)}
                title="Delete Salary Entry"
              >
                Delete
              </Button>
            </>
          )}
          {s.status !== 'PAID' ? (
            <Button size="xs" variant="success-soft" onClick={() => handleOpenPaySalary(s)}>
              Pay Salary
            </Button>
          ) : (
            <Badge size="xs" variant="success">
              Paid
            </Badge>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h1 className="text-xl font-bold text-black tracking-tight">Expenses & Salary Outflows</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Record daily institute operational costs, teacher & staff payroll, and custom expense heads
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {activeTab === 'daily' && (
            <Button variant="primary" icon={Plus} onClick={() => setExpModalOpen(true)} className="w-full sm:w-auto">
              Add Daily Expense
            </Button>
          )}
          {activeTab === 'salaries' && (
            <Button variant="primary" icon={Plus} onClick={() => setSalModalOpen(true)} className="w-full sm:w-auto">
              Create Salary Entry
            </Button>
          )}
          {activeTab === 'categories' && (
            <Button variant="primary" icon={Plus} onClick={() => setCatModalOpen(true)} className="w-full sm:w-auto">
              Add Category
            </Button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap border-b border-slate-200 gap-1 pb-1">
        <button
          onClick={() => {
            setActiveTab('daily');
            setExpPage(1);
          }}
          className={`px-3 py-2 min-h-[36px] text-xs font-bold border-b-2 transition cursor-pointer ${
            activeTab === 'daily'
              ? 'border-odoo-600 text-odoo-700 bg-purple-50/50 rounded-t-lg'
              : 'border-transparent text-slate-600 hover:text-black hover:bg-slate-100 rounded-t-lg'
          }`}
        >
          Daily Miscellaneous Expenses
        </button>
        <button
          onClick={() => {
            setActiveTab('salaries');
            setSalPage(1);
          }}
          className={`px-3 py-2 min-h-[36px] text-xs font-bold border-b-2 transition cursor-pointer ${
            activeTab === 'salaries'
              ? 'border-odoo-600 text-odoo-700 bg-purple-50/50 rounded-t-lg'
              : 'border-transparent text-slate-600 hover:text-black hover:bg-slate-100 rounded-t-lg'
          }`}
        >
          Faculty & Staff Payroll
        </button>
        <button
          onClick={() => {
            setActiveTab('categories');
            setCatPage(1);
          }}
          className={`px-3 py-2 min-h-[36px] text-xs font-bold border-b-2 transition cursor-pointer ${
            activeTab === 'categories'
              ? 'border-odoo-600 text-odoo-700 bg-purple-50/50 rounded-t-lg'
              : 'border-transparent text-slate-600 hover:text-black hover:bg-slate-100 rounded-t-lg'
          }`}
        >
          Expense Categories
        </button>
      </div>

      {/* Tab 1: Daily Expenses */}
      {activeTab === 'daily' && (
        <div className="space-y-3">
          <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Filter className="w-3.5 h-3.5 text-odoo-600" />
                <span>Filter Daily Expenses</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-500 font-medium">
                  Showing {expenses.length} of {expTotal} expenses
                </span>
                {hasActiveExpFilters && (
                  <button
                    type="button"
                    onClick={handleResetExpFilters}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:text-rose-800 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Clear Filters
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  From Date
                </label>
                <input
                  type="date"
                  aria-label="From Date"
                  value={expFromDate}
                  onChange={(e) => {
                    setExpFromDate(e.target.value);
                    setExpPage(1);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-black focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  To Date
                </label>
                <input
                  type="date"
                  aria-label="To Date"
                  value={expToDate}
                  onChange={(e) => {
                    setExpToDate(e.target.value);
                    setExpPage(1);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-black focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Expense Category
                </label>
                <select
                  aria-label="Expense Category"
                  value={expCategoryFilter}
                  onChange={(e) => {
                    setExpCategoryFilter(e.target.value);
                    setExpPage(1);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-black focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
                >
                  <option value="ALL">All Categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Payment Mode
                </label>
                <select
                  aria-label="Payment Mode"
                  value={expPaymentModeFilter}
                  onChange={(e) => {
                    setExpPaymentModeFilter(e.target.value);
                    setExpPage(1);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-black focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
                >
                  <option value="ALL">All Modes</option>
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CARD">Card</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4 text-rose-700" />
              </div>
              <div>
                <span className="text-xs font-bold text-slate-800 block">Total Expenses</span>
                <span className="text-[11px] text-slate-500">
                  {expFromDate && expToDate
                    ? `${expFromDate} to ${expToDate}`
                    : expFromDate
                      ? `From ${expFromDate}`
                      : expToDate
                        ? `Up to ${expToDate}`
                        : 'All dates'}{' '}
                  • {expTotal} {expTotal === 1 ? 'expense' : 'expenses'}
                </span>
              </div>
            </div>
            <div className={`text-right transition-opacity ${expLoading ? 'opacity-60' : ''}`}>
              <span className="text-lg font-mono font-bold text-rose-800">
                ₹{formatINR(expTotalAmount)}
              </span>
            </div>
          </div>

          <DataTable
            columns={expenseColumns}
            data={expenses}
            total={expTotal}
            page={expPage}
            pageSize={50}
            alwaysShowPagination
            onPageChange={(p) => setExpPage(p)}
            searchValue={expSearch}
            onSearchChange={(val) => {
              setExpSearch(val);
              setExpPage(1);
            }}
            onRefresh={loadExpenses}
            loading={expLoading}
            searchPlaceholder="Search expense by title or reference..."
            emptyMessage={
              hasActiveExpFilters
                ? 'No daily expenses match the selected filters.'
                : 'No daily expenses recorded.'
            }
          />
        </div>
      )}

      {/* Tab 2: Monthly Salaries (Covers Last Month, Current Month, and All Months) */}
      {activeTab === 'salaries' && (
        <div className="space-y-3">
          <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-bold text-slate-700 mr-1">Period Quick Filter:</span>
                <button
                  type="button"
                  onClick={() => {
                    setSalMonthFilter('ALL');
                    setSalPage(1);
                  }}
                  className={`px-2.5 py-1 text-xs rounded-md font-semibold transition cursor-pointer ${
                    salMonthFilter === 'ALL'
                      ? 'bg-odoo-700 text-white shadow-2xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  All Months
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSalMonthFilter(curMonthStr);
                    setSalPage(1);
                  }}
                  className={`px-2.5 py-1 text-xs rounded-md font-semibold transition cursor-pointer ${
                    salMonthFilter === curMonthStr
                      ? 'bg-odoo-700 text-white shadow-2xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Current Month ({curMonthStr})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSalMonthFilter(prevMonthStr);
                    setSalPage(1);
                  }}
                  className={`px-2.5 py-1 text-xs rounded-md font-semibold transition cursor-pointer ${
                    salMonthFilter === prevMonthStr
                      ? 'bg-odoo-700 text-white shadow-2xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Last Month ({prevMonthStr})
                </button>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-500 font-medium">
                  Showing {salaries.length} of {salTotal} payroll entries
                </span>
                {hasActiveSalFilters && (
                  <button
                    type="button"
                    onClick={handleResetSalFilters}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:text-rose-800 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Clear Filters
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Staff Member
                </label>
                <select
                  aria-label="Staff Member"
                  value={salStaffFilter}
                  onChange={(e) => {
                    setSalStaffFilter(e.target.value);
                    setSalPage(1);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-black focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
                >
                  <option value="ALL">All Staff & Faculty</option>
                  {mergedStaffOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Month
                </label>
                <select
                  aria-label="Month"
                  value={salMonthFilter}
                  onChange={(e) => {
                    setSalMonthFilter(e.target.value);
                    setSalPage(1);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-black focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
                >
                  <option value="ALL">All Months</option>
                  {mergedSalaryMonths.map((m) => (
                    <option key={m} value={m}>
                      {formatMonthLabel(m)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Payment Status
                </label>
                <select
                  aria-label="Payment Status"
                  value={salStatusFilter}
                  onChange={(e) => {
                    setSalStatusFilter(e.target.value);
                    setSalPage(1);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-black focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600 shadow-2xs"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PAID">Paid</option>
                  <option value="PENDING">Pending</option>
                  <option value="PARTIALLY_PAID">Partially Paid</option>
                </select>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4 text-indigo-700" />
              </div>
              <div>
                <span className="text-xs font-bold text-slate-800 block">Total Payroll</span>
                <span className="text-[11px] text-slate-500">
                  {salMonthFilter !== 'ALL' ? formatMonthLabel(salMonthFilter) : 'All months'} •{' '}
                  {salTotal} {salTotal === 1 ? 'entry' : 'entries'}
                </span>
              </div>
            </div>
            <div className={`text-right transition-opacity ${salLoading ? 'opacity-60' : ''}`}>
              <span className="text-lg font-mono font-bold text-indigo-900 block leading-tight">
                ₹{formatINR(salTotalPaidAmount)}
              </span>
              <span className="text-[11px] font-mono text-slate-500 block mt-0.5">
                Payable: ₹{formatINR(salTotalSalaryAmount)}
              </span>
            </div>
          </div>

          <DataTable
            columns={salaryColumns}
            data={salaries}
            total={salTotal}
            page={salPage}
            pageSize={50}
            alwaysShowPagination
            onPageChange={(p) => setSalPage(p)}
            searchValue={salSearch}
            onSearchChange={(val) => {
              setSalSearch(val);
              setSalPage(1);
            }}
            onRefresh={loadSalaries}
            loading={salLoading}
            searchPlaceholder="Search payroll by employee name..."
            emptyMessage={
              hasActiveSalFilters
                ? 'No salary records match the selected filters.'
                : 'No salary records found for this period.'
            }
          />
        </div>
      )}

      {/* Tab 3: Categories */}
      {activeTab === 'categories' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {catList.map((c) => (
              <div
                key={c.id}
                className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-xs flex items-center justify-between"
              >
                <div>
                  <span className="font-bold text-sm text-black block">{c.name}</span>
                  <span className="text-xs text-slate-500">{c.description || 'General expense category'}</span>
                </div>
                <Badge size="xs" variant={c.is_active ? 'success' : 'neutral'}>
                  {c.is_active ? 'Active' : 'Archived'}
                </Badge>
              </div>
            ))}
          </div>

          <PaginationBar
            page={catPage}
            pageSize={50}
            total={catTotal}
            totalPages={catTotalPages}
            onPageChange={(p) => setCatPage(p)}
            loading={catLoading}
            itemLabel="categories"
            className="rounded-lg border border-slate-200"
          />
        </div>
      )}

      {/* Add Expense Modal */}
      <Modal
        isOpen={expModalOpen}
        onClose={() => setExpModalOpen(false)}
        title="Record Daily Institute Expense"
        subtitle="Quick entry for electricity, stationery, tea, maintenance & bills"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateExpense} className="space-y-3">
          <Input
            label="Expense Title / Description"
            value={expForm.title}
            onChange={(e) => setExpForm({ ...expForm, title: e.target.value })}
            placeholder="e.g. Tea & Refreshments for Faculty"
            required
            autoFocus
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-black mb-1">Category</label>
              <select
                value={expForm.category_id}
                onChange={(e) => setExpForm({ ...expForm, category_id: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-black focus:outline-none focus:border-odoo-600"
                required
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <Input
              label="Amount (₹)"
              type="number"
              step="0.01"
              min="0.01"
              value={expForm.amount}
              onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
              placeholder="e.g. 150.00"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Expense Date"
              type="date"
              value={expForm.expense_date}
              onChange={(e) => setExpForm({ ...expForm, expense_date: e.target.value })}
              required
            />

            <Select
              label="Payment Mode"
              value={expForm.payment_mode}
              onChange={(e) => setExpForm({ ...expForm, payment_mode: e.target.value })}
              options={[
                { value: 'CASH', label: 'Cash' },
                { value: 'UPI', label: 'UPI' },
                { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
                { value: 'CARD', label: 'Card' },
                { value: 'OTHER', label: 'Other' },
              ]}
            />
          </div>

          <Input
            label="Transaction Reference (Optional)"
            value={expForm.transaction_reference}
            onChange={(e) => setExpForm({ ...expForm, transaction_reference: e.target.value })}
            placeholder="e.g. UPI Ref / Bill No"
          />

          <Input
            label="Internal Notes (Optional)"
            value={expForm.notes}
            onChange={(e) => setExpForm({ ...expForm, notes: e.target.value })}
            placeholder="e.g. Paid to canteen vendor"
          />

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button variant="secondary" onClick={() => setExpModalOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submitting}>
              Record Expense
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Expense Modal */}
      <Modal
        isOpen={editExpModalOpen}
        onClose={handleCloseEditExpense}
        title="Edit Expense"
        subtitle="Update expense details — all changes are recorded in the audit log"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleUpdateExpense} noValidate className="space-y-3">
          {editExpError && (
            <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{editExpError}</span>
            </div>
          )}

          <Input
            label="Expense Title / Description"
            value={editExpForm.title}
            onChange={(e) => {
              setEditExpForm({ ...editExpForm, title: e.target.value });
              if (editExpError) setEditExpError('');
            }}
            placeholder="e.g. Tea & Refreshments for Faculty"
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-black mb-1">
                Category <span className="text-rose-600">*</span>
              </label>
              <select
                value={editExpForm.category_id}
                onChange={(e) => {
                  setEditExpForm({ ...editExpForm, category_id: e.target.value });
                  if (editExpError) setEditExpError('');
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-black focus:outline-none focus:border-odoo-600"
                required
              >
                <option value="">Select category...</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <Input
              label="Amount (₹)"
              type="number"
              step="0.01"
              min="0.01"
              value={editExpForm.amount}
              onChange={(e) => {
                setEditExpForm({ ...editExpForm, amount: e.target.value });
                if (editExpError) setEditExpError('');
              }}
              placeholder="e.g. 150.00"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Expense Date"
              type="date"
              value={editExpForm.expense_date}
              onChange={(e) => {
                setEditExpForm({ ...editExpForm, expense_date: e.target.value });
                if (editExpError) setEditExpError('');
              }}
              required
            />

            <Select
              label="Payment Mode"
              value={editExpForm.payment_mode}
              onChange={(e) => {
                setEditExpForm({ ...editExpForm, payment_mode: e.target.value });
                if (editExpError) setEditExpError('');
              }}
              options={[
                { value: 'CASH', label: 'Cash' },
                { value: 'UPI', label: 'UPI' },
                { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
                { value: 'CARD', label: 'Card' },
                { value: 'OTHER', label: 'Other' },
              ]}
            />
          </div>

          <Input
            label="Transaction Reference (Optional)"
            value={editExpForm.transaction_reference}
            onChange={(e) => {
              setEditExpForm({ ...editExpForm, transaction_reference: e.target.value });
              if (editExpError) setEditExpError('');
            }}
            placeholder="e.g. UPI Ref / Bill No"
          />

          <Input
            label="Internal Notes (Optional)"
            value={editExpForm.notes}
            onChange={(e) => {
              setEditExpForm({ ...editExpForm, notes: e.target.value });
              if (editExpError) setEditExpError('');
            }}
            placeholder="e.g. Paid to canteen vendor"
          />

          <div>
            <label className="block text-xs font-semibold text-black mb-1">
              Reason for Editing <span className="text-rose-600">*</span>
            </label>
            <textarea
              value={editExpForm.edit_reason}
              onChange={(e) => {
                setEditExpForm({ ...editExpForm, edit_reason: e.target.value });
                if (editExpError) setEditExpError('');
              }}
              placeholder="e.g. Corrected bill amount after verifying receipt"
              rows={2}
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-xs text-black bg-white focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600"
              required
              autoFocus
            />
            <span className="text-[10px] text-slate-500 block mt-0.5">
              This reason will be logged permanently in the system audit trail.
            </span>
          </div>

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button variant="secondary" onClick={handleCloseEditExpense} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submitting} icon={Edit2}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create Salary Entry Modal */}
      <Modal
        isOpen={salModalOpen}
        onClose={() => setSalModalOpen(false)}
        title="Create Monthly Salary Entry"
        subtitle="Auto-calculate teacher or staff payroll payable from real calendar attendance"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreateSalary} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-black mb-1">
              Select Faculty / Staff Member
            </label>
            <div className="space-y-2">
              <select
                value={salForm.employee_name_snapshot}
                onChange={(e) => {
                  const val = e.target.value;
                  const matched = teachers.find((t) => t.name === val);
                  setSalForm((prev) => ({
                    ...prev,
                    employee_name_snapshot: val,
                    employee_id: matched ? matched.id : '',
                    employee_type: 'TEACHER',
                  }));
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-black focus:outline-none focus:border-odoo-600"
              >
                <option value="">Select registered faculty...</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name} ({t.specialization})
                  </option>
                ))}
              </select>

              <Input
                label="Or Enter Custom Employee Name"
                value={salForm.employee_name_snapshot}
                onChange={(e) => {
                  const val = e.target.value;
                  const matched = teachers.find(
                    (t) => t.name.toLowerCase() === val.trim().toLowerCase()
                  );
                  setSalForm((prev) => ({
                    ...prev,
                    employee_name_snapshot: val,
                    employee_id: matched ? matched.id : '',
                  }));
                }}
                placeholder="e.g. Office Attendant / Sweeper"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Staff Role"
              value={salForm.employee_type}
              onChange={(e) => setSalForm({ ...salForm, employee_type: e.target.value })}
              options={[
                { value: 'TEACHER', label: 'Faculty / Teacher' },
                { value: 'STAFF', label: 'Administrative / Support Staff' },
              ]}
            />

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-black">Salary Month</label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSalForm((prev) => ({ ...prev, month_year: curMonthStr }))}
                    className={`text-[9px] px-1 py-0.5 rounded font-mono font-bold transition cursor-pointer ${
                      salForm.month_year === curMonthStr
                        ? 'bg-odoo-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Current ({curMonthStr})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSalForm((prev) => ({ ...prev, month_year: prevMonthStr }))}
                    className={`text-[9px] px-1 py-0.5 rounded font-mono font-bold transition cursor-pointer ${
                      salForm.month_year === prevMonthStr
                        ? 'bg-odoo-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Last ({prevMonthStr})
                  </button>
                </div>
              </div>
              <Input
                value={salForm.month_year}
                onChange={(e) => setSalForm({ ...salForm, month_year: e.target.value })}
                placeholder="YYYY-MM (e.g. 2026-11)"
                required
              />
              {isAlreadyPaid && (
                <span className="text-[10px] text-amber-600 font-medium block mt-0.5">
                  Already paid
                </span>
              )}
            </div>
          </div>

          {/* Base Monthly Salary and Holidays Count */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Input
                label="Base Monthly Salary (₹)"
                type="number"
                step="0.01"
                min="0.01"
                value={salForm.base_salary}
                onChange={(e) => {
                  const bVal = e.target.value;
                  const editedPaidLv = Math.max(0, parseInt(salForm.paid_leave_days_count, 10) || 0);
                  const calc = calculatePayableSalary(
                    bVal,
                    salForm.month_year,
                    salTeacherAttendance?.absent ?? 0,
                    salForm.holidays_count,
                    salTeacherAttendance?.leave ?? 0,
                    editedPaidLv
                  );
                  setSalForm((prev) => ({
                    ...prev,
                    base_salary: bVal,
                    salary_amount: calc.payable.toFixed(2),
                    paid_amount: calc.payable.toFixed(2),
                  }));
                }}
                placeholder="e.g. 25000.00"
                required
              />
              <span className="text-[10px] text-slate-500 block mt-0.5">
                Full-month contractual salary
              </span>
            </div>

            <div>
              <Input
                label="Holidays in Month (Paid Days)"
                type="number"
                min="0"
                max="31"
                value={salForm.holidays_count}
                onChange={(e) => {
                  const hVal = e.target.value;
                  const editedPaidLv = Math.max(0, parseInt(salForm.paid_leave_days_count, 10) || 0);
                  const calc = calculatePayableSalary(
                    salForm.base_salary,
                    salForm.month_year,
                    salTeacherAttendance?.absent ?? 0,
                    hVal,
                    salTeacherAttendance?.leave ?? 0,
                    editedPaidLv
                  );
                  setSalForm((prev) => ({
                    ...prev,
                    holidays_count: hVal,
                    salary_amount: calc.payable.toFixed(2),
                    paid_amount: calc.payable.toFixed(2),
                  }));
                }}
                placeholder="e.g. 4"
              />
              <span className="text-[10px] text-emerald-700 font-medium block mt-0.5">
                Holidays are paid days, never deducted as absent
              </span>
            </div>
          </div>

          {/* Teacher Attendance & Salary Auto-calculation Breakdown Card */}
          {salForm.employee_type === 'TEACHER' && (() => {
            const absCnt = salTeacherAttendance?.absent ?? 0;
            const attPaidLvCnt = salTeacherAttendance?.paidLeave ?? 0;
            const lvCnt = salTeacherAttendance?.leave ?? 0;
            const editedPaidLvCnt = Math.max(0, parseInt(salForm.paid_leave_days_count, 10) || 0);
            const adminDeltaPaidLv = editedPaidLvCnt - attPaidLvCnt;
            const paidLeaveBreakupText = formatPaidLeaveBreakup(editedPaidLvCnt, attPaidLvCnt);
            const calc = calculatePayableSalary(
              salForm.base_salary,
              salForm.month_year,
              absCnt,
              salForm.holidays_count,
              lvCnt,
              editedPaidLvCnt
            );
            const handleSalPaidLeaveChange = (rawVal) => {
              const sanitized = sanitizeNonNegativeDays(rawVal);
              const nextPaidLv = Math.max(0, parseInt(sanitized, 10) || 0);
              const nextCalc = calculatePayableSalary(
                salForm.base_salary,
                salForm.month_year,
                absCnt,
                salForm.holidays_count,
                lvCnt,
                nextPaidLv
              );
              setSalForm((prev) => ({
                ...prev,
                paid_leave_days_count: sanitized,
                salary_amount: nextCalc.payable.toFixed(2),
                paid_amount: nextCalc.payable.toFixed(2),
              }));
            };
            return (
              <div className="p-3 bg-gradient-to-br from-indigo-50/70 to-purple-50/70 border border-indigo-200 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span className="font-bold text-slate-900">
                      Attendance & Payroll Engine ({salForm.month_year})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                        calc.unpaidDays > 0
                          ? 'bg-rose-100 text-rose-800 border border-rose-300'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      }`}
                    >
                      {absCnt} absent + {lvCnt} leave
                    </span>
                    {(editedPaidLvCnt > 0 || attPaidLvCnt > 0) && (
                      <span className="px-2 py-0.5 rounded-full font-bold text-[11px] bg-sky-100 text-sky-800 border border-sky-300">
                        {editedPaidLvCnt} paid leave
                        {adminDeltaPaidLv !== 0
                          ? ` (${attPaidLvCnt} att ${adminDeltaPaidLv > 0 ? `+ ${adminDeltaPaidLv}` : `- ${Math.abs(adminDeltaPaidLv)}`} admin)`
                          : ''}
                      </span>
                    )}
                    <Button
                      type="button"
                      size="xs"
                      variant="primary"
                      icon={Calculator}
                      onClick={handleAutoCalculate}
                      title="Auto-calculate payable using real calendar per-day rate formula"
                    >
                      Auto-calculate
                    </Button>
                  </div>
                </div>

                <div className="bg-white/90 p-2.5 rounded-lg border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="sal-paid-leave-input"
                      className="block text-[11px] font-bold text-slate-800"
                    >
                      Paid Leave Days (Attendance + Extra)
                    </label>
                    <span className="text-[10px] text-sky-800 font-medium block mt-0.5">
                      {paidLeaveBreakupText}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      id="sal-paid-leave-input"
                      aria-label="Paid Leave Days"
                      type="number"
                      min="0"
                      max="31"
                      step="1"
                      value={salForm.paid_leave_days_count}
                      onChange={(e) => handleSalPaidLeaveChange(e.target.value)}
                      onBlur={() => {
                        if (salForm.paid_leave_days_count === '') {
                          handleSalPaidLeaveChange('0');
                        }
                      }}
                      className="w-20 rounded border border-sky-300 bg-white px-2.5 py-1 text-xs font-mono font-bold text-slate-900 text-right focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600"
                    />
                    {editedPaidLvCnt !== attPaidLvCnt && (
                      <button
                        type="button"
                        onClick={() => handleSalPaidLeaveChange(String(attPaidLvCnt))}
                        className="text-[10px] font-semibold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
                        title={`Reset to attendance default (${attPaidLvCnt})`}
                      >
                        Reset ({attPaidLvCnt})
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] pt-1 border-t border-indigo-100">
                  <div className="bg-white/80 p-2 rounded-lg border border-indigo-100">
                    <span className="text-slate-500 block text-[10px]">Real Calendar</span>
                    <span className="font-mono font-bold text-slate-900">
                      {calc.daysInMonth} days
                    </span>
                  </div>
                  <div className="bg-white/80 p-2 rounded-lg border border-indigo-100">
                    <span className="text-slate-500 block text-[10px]">Per-Day Rate</span>
                    <span className="font-mono font-bold text-slate-900">
                      ₹{calc.perDayRate.toFixed(2)}
                    </span>
                  </div>
                  <div className="bg-white/80 p-2 rounded-lg border border-indigo-100">
                    <span className="text-slate-500 block text-[10px]">Unpaid Deduction</span>
                    <span className="font-mono font-bold text-rose-700">
                      -₹{calc.deduction.toFixed(2)}
                    </span>
                  </div>
                  <div className="bg-white/80 p-2 rounded-lg border border-indigo-100">
                    <span className="text-slate-500 block text-[10px]">Paid Leave</span>
                    <span className="font-mono font-bold text-sky-700 block">
                      {calc.paidLeaveDays} days (₹0)
                    </span>
                    {adminDeltaPaidLv !== 0 && (
                      <span className="text-[9px] text-sky-700 font-medium block">
                        {attPaidLvCnt} att {adminDeltaPaidLv > 0 ? `+ ${adminDeltaPaidLv}` : `- ${Math.abs(adminDeltaPaidLv)}`} admin
                      </span>
                    )}
                  </div>
                  <div className="bg-white/80 p-2 rounded-lg border border-indigo-100">
                    <span className="text-slate-500 block text-[10px]">Holidays (Paid)</span>
                    <span className="font-mono font-bold text-emerald-700">
                      {calc.holidays} days (₹0)
                    </span>
                  </div>
                </div>

                <div className="text-[11px] text-slate-600 bg-white/60 p-2 rounded-lg border border-indigo-100/60 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      Formula: <code className="bg-slate-100 px-1 py-0.5 rounded font-mono text-[10px]">₹{Number(salForm.base_salary || 0).toFixed(0)} - (₹{calc.perDayRate.toFixed(2)} × ({calc.absentDays} absent + {calc.leaveDays} leave))</code>
                    </span>
                    <span className="font-bold text-indigo-900 font-mono shrink-0">
                      = ₹{calc.payable.toFixed(2)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Payable auto-calculated: ₹{calc.payable.toFixed(2)} ({calc.absentDays} absent + {calc.leaveDays} leave deducted at ₹{calc.perDayRate.toFixed(2)}/day, {paidLeaveBreakupText}, {calc.holidays} holidays fully paid)
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Input
                label="Payable Salary Amount (₹)"
                type="number"
                step="0.01"
                min="0.01"
                value={salForm.salary_amount}
                onChange={(e) => {
                  const val = e.target.value;
                  setSalForm((prev) => ({
                    ...prev,
                    salary_amount: val,
                    paid_amount: val,
                  }));
                }}
                required
              />
              <span className="text-[10px] text-slate-500 block mt-0.5">
                Auto-calculated payable amount (attendance deductions applied)
              </span>
            </div>

            <div>
              <Input
                label="Paid Amount (₹)"
                type="number"
                step="0.01"
                value={salForm.paid_amount}
                onChange={(e) => setSalForm({ ...salForm, paid_amount: e.target.value })}
                placeholder="e.g. 25000.00"
              />
              <span className="text-[10px] text-slate-500 block mt-0.5">
                Actual disbursed amount (editable for partial payment)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Payment Mode"
              value={salForm.payment_mode}
              onChange={(e) => setSalForm({ ...salForm, payment_mode: e.target.value })}
              options={[
                { value: 'UPI', label: 'UPI' },
                { value: 'CASH', label: 'Cash' },
              ]}
            />

            <Input
              label="Payment Date"
              type="date"
              value={salForm.payment_date}
              onChange={(e) => setSalForm({ ...salForm, payment_date: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Due Date"
              type="date"
              value={salForm.due_date}
              onChange={(e) => setSalForm({ ...salForm, due_date: e.target.value })}
              required
            />

            <Input
              label="Internal Notes (Optional)"
              value={salForm.notes}
              onChange={(e) => setSalForm({ ...salForm, notes: e.target.value })}
              placeholder="e.g. Month-end faculty payout"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button variant="secondary" onClick={() => setSalModalOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submitting}>
              Pay Salary
            </Button>
          </div>
        </form>
      </Modal>

      {/* Pay Salary Modal */}
      <Modal
        isOpen={paySalaryModalOpen}
        onClose={() => setPaySalaryModalOpen(false)}
        title="Disburse Salary Payment"
        subtitle={`Record payout for ${selectedSalRecord?.employee_name_snapshot} (${selectedSalRecord?.month_year})`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handlePaySalarySubmit} className="space-y-3">
          {selectedSalRecord?.employee_type === 'TEACHER' && paySalTeacherAttendance !== null && (() => {
            const cal = parseMonthYear(selectedSalRecord.month_year);
            const absCnt = paySalTeacherAttendance.absent ?? 0;
            const attPaidLvCnt = paySalTeacherAttendance.paidLeave ?? 0;
            const lvCnt = paySalTeacherAttendance.leave ?? 0;
            const editedPaidLvCnt = Math.max(0, parseInt(paySalForm.paid_leave_days_count, 10) || 0);
            const adminDeltaPaidLv = editedPaidLvCnt - attPaidLvCnt;
            const paidLeaveBreakupText = formatPaidLeaveBreakup(editedPaidLvCnt, attPaidLvCnt);
            const unpaidCnt = absCnt + lvCnt;
            const pres = Math.max(0, cal.daysInMonth - (absCnt + attPaidLvCnt + lvCnt));
            const liveCalc =
              selectedSalRecord.base_salary != null
                ? calculatePayableSalary(
                    selectedSalRecord.base_salary,
                    selectedSalRecord.month_year,
                    absCnt,
                    selectedSalRecord.holidays_count ?? 0,
                    lvCnt,
                    editedPaidLvCnt
                  )
                : null;
            return (
              <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-lg space-y-2.5 text-xs text-amber-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-amber-600 shrink-0" />
                    <div>
                      <span className="font-bold">
                        Teacher Attendance ({selectedSalRecord.month_year})
                      </span>
                      <p className="text-[11px] text-amber-800">
                        {pres} present • {absCnt} absent • {attPaidLvCnt} paid leave • {lvCnt} unpaid leave ({cal.daysInMonth} days)
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-2.5 py-1 rounded-full font-bold text-xs ${
                        unpaidCnt > 0
                          ? 'bg-rose-100 text-rose-800 border border-rose-300'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      }`}
                    >
                      {unpaidCnt} unpaid {unpaidCnt === 1 ? 'day' : 'days'}
                    </span>
                    {(editedPaidLvCnt > 0 || attPaidLvCnt > 0) && (
                      <span className="px-2 py-1 rounded-full font-bold text-xs bg-sky-100 text-sky-800 border border-sky-300">
                        {editedPaidLvCnt} paid lv
                        {adminDeltaPaidLv !== 0
                          ? ` (${attPaidLvCnt} att ${adminDeltaPaidLv > 0 ? `+ ${adminDeltaPaidLv}` : `- ${Math.abs(adminDeltaPaidLv)}`} admin)`
                          : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="bg-white/90 p-2 rounded border border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="pay-sal-paid-leave-input"
                      className="block text-[11px] font-bold text-slate-800"
                    >
                      Paid Leave Days (Attendance + Extra)
                    </label>
                    <span className="text-[10px] text-sky-800 font-medium block mt-0.5">
                      {paidLeaveBreakupText}
                    </span>
                    {liveCalc && (
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        Payable: ₹{liveCalc.payable.toFixed(2)} ({liveCalc.absentDays} absent + {liveCalc.leaveDays} leave deducted, {liveCalc.holidays} holidays paid)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      id="pay-sal-paid-leave-input"
                      aria-label="Paid Leave Days"
                      type="number"
                      min="0"
                      max="31"
                      step="1"
                      value={paySalForm.paid_leave_days_count}
                      onChange={(e) =>
                        setPaySalForm((prev) => ({
                          ...prev,
                          paid_leave_days_count: sanitizeNonNegativeDays(e.target.value),
                        }))
                      }
                      onBlur={() => {
                        if (paySalForm.paid_leave_days_count === '') {
                          setPaySalForm((prev) => ({ ...prev, paid_leave_days_count: '0' }));
                        }
                      }}
                      className="w-20 rounded border border-amber-300 bg-white px-2 py-1 text-xs font-mono font-bold text-slate-900 text-right focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600"
                    />
                    {editedPaidLvCnt !== attPaidLvCnt && (
                      <button
                        type="button"
                        onClick={() =>
                          setPaySalForm((prev) => ({
                            ...prev,
                            paid_leave_days_count: String(attPaidLvCnt),
                          }))
                        }
                        className="text-[10px] font-semibold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
                        title={`Reset to attendance default (${attPaidLvCnt})`}
                      >
                        Reset ({attPaidLvCnt})
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          <Input
            label="Payout Amount (₹)"
            type="number"
            step="0.01"
            value={paySalForm.paid_amount}
            onChange={(e) => setPaySalForm({ ...paySalForm, paid_amount: e.target.value })}
            required
            autoFocus
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Payment Mode"
              value={paySalForm.payment_mode}
              onChange={(e) => setPaySalForm({ ...paySalForm, payment_mode: e.target.value })}
              options={[
                { value: 'UPI', label: 'UPI' },
                { value: 'CASH', label: 'Cash' },
                { value: 'BANK_TRANSFER', label: 'Bank Transfer (NEFT/IMPS)' },
                { value: 'OTHER', label: 'Cheque / Other' },
              ]}
            />

            <Input
              label="Payment Date"
              type="date"
              value={paySalForm.payment_date}
              onChange={(e) => setPaySalForm({ ...paySalForm, payment_date: e.target.value })}
              required
            />
          </div>

          <Input
            label="Payment Reference / Notes"
            value={paySalForm.notes}
            onChange={(e) => setPaySalForm({ ...paySalForm, notes: e.target.value })}
            placeholder="e.g. UPI Ref / Cash voucher no"
          />

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button
              variant="secondary"
              onClick={() => setPaySalaryModalOpen(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" variant="success" loading={submitting}>
              Confirm Salary Payout
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Salary Modal */}
      <Modal
        isOpen={editSalModalOpen}
        onClose={handleCloseEditSalary}
        title="Edit Salary Entry"
        subtitle={`Update payroll for ${editingSalary?.employee_name_snapshot || ''} — all changes are recorded in the audit log`}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleUpdateSalary} noValidate className="space-y-3">
          {editSalError && (
            <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{editSalError}</span>
            </div>
          )}

          {editingSalary && (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-black">{editingSalary.employee_name_snapshot}</span>
                <span className="text-slate-500 ml-2">({editingSalary.employee_type})</span>
              </div>
              <span className="text-[11px] text-slate-500">
                Person &amp; attendance counts stay unchanged
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Salary Month (YYYY-MM)"
              value={editSalForm.month_year}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, month_year: e.target.value });
                if (editSalError) setEditSalError('');
              }}
              placeholder="e.g. 2026-12"
              required
            />

            <Input
              label="Base Monthly Salary (₹)"
              type="number"
              step="0.01"
              min="0"
              value={editSalForm.base_salary}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, base_salary: e.target.value });
                if (editSalError) setEditSalError('');
              }}
              placeholder="Optional (e.g. 25000.00)"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Payable Salary (₹)"
              type="number"
              step="0.01"
              min="0"
              value={editSalForm.salary_amount}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, salary_amount: e.target.value });
                if (editSalError) setEditSalError('');
              }}
              placeholder="e.g. 25000.00"
              required
            />

            <Input
              label="Paid Amount (₹)"
              type="number"
              step="0.01"
              min="0"
              value={editSalForm.paid_amount}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, paid_amount: e.target.value });
                if (editSalError) setEditSalError('');
              }}
              placeholder="e.g. 25000.00"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Due Date"
              type="date"
              value={editSalForm.due_date}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, due_date: e.target.value });
                if (editSalError) setEditSalError('');
              }}
              required
            />

            <Input
              label="Payment Date"
              type="date"
              value={editSalForm.payment_date}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, payment_date: e.target.value });
                if (editSalError) setEditSalError('');
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Payment Mode"
              placeholder="Not Set"
              value={editSalForm.payment_mode}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, payment_mode: e.target.value });
                if (editSalError) setEditSalError('');
              }}
              options={[
                { value: 'CASH', label: 'Cash' },
                { value: 'UPI', label: 'UPI' },
                { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
                { value: 'CARD', label: 'Card' },
                { value: 'OTHER', label: 'Other' },
              ]}
            />

            <Input
              label="Internal Notes (Optional)"
              value={editSalForm.notes}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, notes: e.target.value });
                if (editSalError) setEditSalError('');
              }}
              placeholder="e.g. Corrected payout amount"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-black mb-1">
              Reason for Editing <span className="text-rose-600">*</span>
            </label>
            <textarea
              value={editSalForm.edit_reason}
              onChange={(e) => {
                setEditSalForm({ ...editSalForm, edit_reason: e.target.value });
                if (editSalError) setEditSalError('');
              }}
              placeholder="e.g. Corrected payable/paid salary amount after reviewing payout"
              rows={2}
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-xs text-black bg-white focus:outline-none focus:border-odoo-600 focus:ring-1 focus:ring-odoo-600"
              required
              autoFocus
            />
            <span className="text-[10px] text-slate-500 block mt-0.5">
              This reason will be logged permanently in the system audit trail.
            </span>
          </div>

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button variant="secondary" onClick={handleCloseEditSalary} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submitting} icon={Edit2}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Category Modal */}
      <Modal
        isOpen={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title="Add Expense Category"
        subtitle="Define new dynamic category for operational expenses"
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleCreateCategory} className="space-y-3">
          <Input
            label="Category Name"
            value={catForm.name}
            onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
            placeholder="e.g. Electricity & Water"
            required
            autoFocus
          />

          <Input
            label="Description (Optional)"
            value={catForm.description}
            onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
            placeholder="e.g. Utility bills"
          />

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button variant="secondary" onClick={() => setCatModalOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submitting}>
              Save Category
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Expense Confirmation Modal */}
      <Modal
        isOpen={Boolean(deletingExpense)}
        onClose={handleCloseDeleteExpense}
        title="Delete Expense"
        subtitle="Confirm removal — a full snapshot is preserved in the audit log"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          {deleteExpError && (
            <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{deleteExpError}</span>
            </div>
          )}

          <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-900">
            Are you sure you want to delete this expense? It will be removed from the expenses list, totals, and financial reports, while remaining permanently in the system audit trail.
          </div>

          {deletingExpense && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-3">
                <span className="text-slate-500 font-semibold">Title</span>
                <span className="font-bold text-black text-right">{deletingExpense.title}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 font-semibold">Amount</span>
                <span className="font-mono font-bold text-rose-800">₹{formatINR(deletingExpense.amount)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 font-semibold">Expense Date</span>
                <span className="font-mono font-semibold text-black">{deletingExpense.expense_date}</span>
              </div>
              {deletingExpense.category_name && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 font-semibold">Category</span>
                  <span className="font-semibold text-slate-800">{deletingExpense.category_name}</span>
                </div>
              )}
              {deletingExpense.payment_mode && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 font-semibold">Payment Mode</span>
                  <span className="font-mono font-semibold text-slate-800">{deletingExpense.payment_mode}</span>
                </div>
              )}
            </div>
          )}

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button variant="secondary" onClick={handleCloseDeleteExpense} disabled={deleteLoading}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              icon={Trash2}
              loading={deleteLoading}
              onClick={handleConfirmDeleteExpense}
            >
              Confirm Delete
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Salary Entry Confirmation Modal */}
      <Modal
        isOpen={Boolean(deletingSalary)}
        onClose={handleCloseDeleteSalary}
        title="Delete Salary Entry"
        subtitle="Confirm removal — a full snapshot is preserved in the audit log"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          {deleteSalError && (
            <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{deleteSalError}</span>
            </div>
          )}

          <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-900">
            Are you sure you want to delete this payroll entry? It will be removed from the payroll table, totals, and financial reports, while remaining permanently in the system audit trail.
          </div>

          {deletingSalary && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-3">
                <span className="text-slate-500 font-semibold">Staff / Faculty</span>
                <span className="font-bold text-black text-right">{deletingSalary.employee_name_snapshot}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 font-semibold">Month</span>
                <span className="font-mono font-semibold text-black">{deletingSalary.month_year}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 font-semibold">Payable / Paid</span>
                <span className="font-mono font-bold text-rose-800">
                  ₹{formatINR(deletingSalary.salary_amount)} / ₹{formatINR(deletingSalary.paid_amount)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 font-semibold">
                  {deletingSalary.payment_date ? 'Payment Date' : 'Due Date'}
                </span>
                <span className="font-mono font-semibold text-black">
                  {deletingSalary.payment_date || deletingSalary.due_date}
                </span>
              </div>
            </div>
          )}

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <Button variant="secondary" onClick={handleCloseDeleteSalary} disabled={deleteLoading}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              icon={Trash2}
              loading={deleteLoading}
              onClick={handleConfirmDeleteSalary}
            >
              Confirm Delete
            </Button>
          </div>
        </div>
      </Modal>

      {/* Printable Salary Slip Modal */}
      <SalarySlipModal
        isOpen={!!salarySlipToShow}
        onClose={() => setSalarySlipToShow(null)}
        slip={salarySlipToShow}
      />
    </div>
  );
}
