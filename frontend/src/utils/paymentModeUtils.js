export const PAYMENT_MODE_OPTIONS = [
  { value: 'CASH', label: 'Cash' },
  { value: 'UPI', label: 'UPI / QR' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer (NEFT/IMPS)' },
  { value: 'CARD', label: 'Debit / Credit Card' },
  { value: 'OTHER', label: 'Other' },
];

const MODE_LABELS = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank Transfer',
  CARD: 'Card',
  OTHER: 'Other',
};

export function getPaymentModeLabel(mode) {
  if (!mode) return '—';
  const key = String(mode).toUpperCase();
  return MODE_LABELS[key] || mode;
}

export function formatRupeeCompact(amount) {
  const num = Number(amount || 0);
  if (isNaN(num)) return '₹0';
  const rounded = Math.round(num * 100) / 100;
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 0.001;
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function isSplitPayment(record) {
  return Array.isArray(record?.parts) && record.parts.length > 1;
}

export function formatPaymentModeSummary(record) {
  if (isSplitPayment(record)) {
    return record.parts
      .map((pt) => `${getPaymentModeLabel(pt.mode)} ${formatRupeeCompact(pt.amount)}`)
      .join(' + ');
  }
  return record?.payment_mode || record?.mode || '—';
}
