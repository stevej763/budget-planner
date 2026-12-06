// Months are stored as 'YYYY-MM' strings so they sort and compare lexically.
export type Month = string;

export function toMonth(date: Date): Month {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function currentMonth(): Month {
  return toMonth(new Date());
}

function parts(m: Month): [number, number] {
  const [y, mo] = m.split('-').map(Number);
  return [y, mo - 1];
}

export function addMonths(m: Month, n: number): Month {
  const [y, mo] = parts(m);
  const total = y * 12 + mo + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** Number of months from a to b (positive when b is later). */
export function monthDiff(a: Month, b: Month): number {
  const [ya, ma] = parts(a);
  const [yb, mb] = parts(b);
  return (yb - ya) * 12 + (mb - ma);
}

export function monthRange(start: Month, count: number): Month[] {
  return Array.from({ length: count }, (_, i) => addMonths(start, i));
}

export function monthOfYear(m: Month): number {
  return parts(m)[1];
}

export function formatMonth(m: Month, style: 'short' | 'long' = 'short'): string {
  const [y, mo] = parts(m);
  const d = new Date(y, mo, 1);
  return style === 'short'
    ? d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })
    : d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}
