import { cellValue } from './calc';
import { addMonths, formatMonth, type Month } from './months';
import { taxYearStart } from './paye';
import type { BudgetData, Category, IsaType, Pence } from './types';

export interface IsaLimits {
  label: string;
  allowance: Pence;
  lifetimeLimit: Pence;
}

// Source: GOV.UK. The £12,000 cash ISA cap planned for April 2027 was dropped at Budget 2026.
// Keyed by the calendar year the tax year starts in (6 April).
const LIMITS: Record<number, IsaLimits> = {
  2025: { label: '2025/26', allowance: 20_000_00, lifetimeLimit: 4_000_00 },
  2026: { label: '2026/27', allowance: 20_000_00, lifetimeLimit: 4_000_00 },
  2027: { label: '2027/28', allowance: 20_000_00, lifetimeLimit: 4_000_00 },
};
const KNOWN = Object.keys(LIMITS).map(Number).sort();

export function isaLimits(year: number): IsaLimits & { assumed: boolean } {
  if (LIMITS[year]) return { ...LIMITS[year], assumed: false };
  const nearest = year < KNOWN[0] ? KNOWN[0] : KNOWN[KNOWN.length - 1];
  return { ...LIMITS[nearest], label: `${year}/${String(year + 1).slice(2)}`, assumed: true };
}

export const ISA_TYPE_LABELS: Record<IsaType, string> = {
  stocks: 'Stocks & shares ISA',
  cash: 'Cash ISA',
  lifetime: 'Lifetime ISA',
  innovative: 'Innovative Finance ISA',
};

export const ISA_TAGS: Record<IsaType, string> = {
  stocks: 'S&S ISA',
  cash: 'cash ISA',
  lifetime: 'LISA',
  innovative: 'IF ISA',
};

/** April to March: the months whose payments fall in the tax year starting in `year`. */
export function taxYearMonths(year: number): Month[] {
  return Array.from({ length: 12 }, (_, i) => addMonths(`${year}-04`, i));
}

export interface IsaAccountYear {
  category: Category;
  /** Entered by hand for months before the plan started. */
  beforePlan: Pence;
  /** From the budget, for months the plan covers. */
  planned: Pence;
  total: Pence;
}

export interface IsaYear extends IsaLimits {
  year: number;
  assumed: boolean;
  firstMonth: Month;
  lastMonth: Month;
  accounts: IsaAccountYear[];
  total: Pence;
  remaining: Pence;
  lifetimeTotal: Pence;
  overAllowance: boolean;
  overLifetime: boolean;
}

export function isaYear(data: BudgetData, year: number): IsaYear {
  const months = taxYearMonths(year).filter((m) => m >= data.settings.startMonth);
  const planStartYear = taxYearStart(data.settings.startMonth);
  const accounts = data.categories
    .filter((c) => c.isa)
    .map((category) => {
      const beforePlan = year === planStartYear ? (category.isa!.paidBeforePlan ?? 0) : 0;
      const planned = months.reduce((sum, m) => sum + cellValue(data, m, category.id), 0);
      return { category, beforePlan, planned, total: beforePlan + planned };
    });
  const total = accounts.reduce((s, a) => s + a.total, 0);
  const lifetimeTotal = accounts.filter((a) => a.category.isa!.type === 'lifetime').reduce((s, a) => s + a.total, 0);
  const limits = isaLimits(year);
  return {
    ...limits,
    year,
    firstMonth: `${year}-04`,
    lastMonth: `${year + 1}-03`,
    accounts,
    total,
    remaining: limits.allowance - total,
    lifetimeTotal,
    overAllowance: total > limits.allowance,
    overLifetime: lifetimeTotal > limits.lifetimeLimit,
  };
}

/** "6 April 2026 to 5 April 2027". */
export function taxYearRange(year: number): string {
  return `6 April ${year} to 5 April ${year + 1}`;
}

/** Text for the paid-before-plan field, e.g. "Paid in from 6 April 2026 to the end of November 2026". */
export function beforePlanLabel(startMonth: Month): string | null {
  const year = taxYearStart(startMonth);
  if (startMonth === `${year}-04`) return null; // the plan starts with the tax year
  return `Already paid in from 6 April ${year} to the end of ${formatMonth(addMonths(startMonth, -1), 'long')}`;
}
