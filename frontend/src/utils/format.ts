export function formatCurrency(value?: number | string | null): string {
  if (value == null) return '-';
  const num = typeof value === 'string' ? parseFloat(value) : value;
  if (isNaN(num)) return '-';
  // Cents only when there are any; rounding them away would make a list and the
  // total under it disagree.
  const cijfers = Number.isInteger(Math.round(num * 100) / 100) ? 0 : 2;
  return new Intl.NumberFormat('nl-NL', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: cijfers,
    maximumFractionDigits: cijfers,
  }).format(num);
}

/**
 * Format currency in compact form for dashboard cards and summaries.
 * Examples: € 96,9M, € 1,2M, € 450K, € 12.500
 */
/**
 * Calculate utilization percentage from budget and realized values.
 * Returns null if budget is zero or missing.
 */
export function calculateUtilization(
  budget?: number | string | null,
  gerealiseerd?: number | string | null,
): number | null {
  const b = typeof budget === 'string' ? parseFloat(budget) : (budget ?? 0);
  const g = typeof gerealiseerd === 'string' ? parseFloat(gerealiseerd) : (gerealiseerd ?? 0);
  if (!b || b <= 0) return null;
  return (g / b) * 100;
}

export function formatCurrencyCompact(value?: number | string | null): string {
  if (value == null) return '-';
  const num = typeof value === 'string' ? parseFloat(value) : value;
  if (isNaN(num)) return '-';
  const abs = Math.abs(num);
  const sign = num < 0 ? '- ' : '';
  if (abs >= 1_000_000) {
    const mln = abs / 1_000_000;
    const formatted = new Intl.NumberFormat('nl-NL', {
      minimumFractionDigits: mln >= 100 ? 0 : 1,
      maximumFractionDigits: mln >= 100 ? 0 : 1,
    }).format(mln);
    return `${sign}€\u00A0${formatted}\u00A0mln`;
  }
  if (abs >= 10_000) {
    const k = Math.round(abs / 1_000);
    const formatted = new Intl.NumberFormat('nl-NL').format(k);
    return `${sign}€\u00A0${formatted}K`;
  }
  return formatCurrency(value);
}

/** Format a number as a Dutch percentage with one decimal, e.g. `52,0%`. */
export function formatPercentage(value: number): string {
  return `${new Intl.NumberFormat('nl-NL', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value)}%`;
}
