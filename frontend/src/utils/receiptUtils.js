/**
 * Net payment allocation rows per subject for receipt display.
 * Groups rows by admission_item_id (falling back to item_name), sums allocated_amount,
 * preserves first-appearance order and timing/hall/teacher metadata from the first row,
 * and hides rows whose net amount is zero.
 */
export function netReceiptAllocations(allocations) {
  if (!Array.isArray(allocations) || allocations.length === 0) {
    return [];
  }

  const bySubject = new Map();

  for (const row of allocations) {
    if (!row) continue;

    const hasItemId =
      row.admission_item_id !== null &&
      row.admission_item_id !== undefined &&
      row.admission_item_id !== '';
    const key = hasItemId
      ? `id:${row.admission_item_id}`
      : `name:${row.item_name ?? row.subject_name ?? ''}`;

    const rawAmount = Number(row.allocated_amount ?? row.amount ?? 0);
    const amount = Number.isFinite(rawAmount) ? rawAmount : 0;

    if (!bySubject.has(key)) {
      bySubject.set(key, {
        ...row,
        allocated_amount: amount,
      });
    } else {
      const existing = bySubject.get(key);
      existing.allocated_amount += amount;
    }
  }

  const result = [];
  for (const entry of bySubject.values()) {
    const roundedNet = Math.round(entry.allocated_amount * 100) / 100;
    if (roundedNet === 0) continue;
    result.push({
      ...entry,
      allocated_amount: roundedNet,
      ...(entry.amount !== undefined ? { amount: roundedNet } : {}),
    });
  }

  return result;
}
