import type { Month } from './months';

// All money amounts are integer pence to avoid floating-point drift.
export type Pence = number;

export interface Settings {
  currency: string;
  /** First month of the plan; savings balances accumulate from here. */
  startMonth: Month;
  visibleMonths: number;
  /** How the budget grid is laid out; missing means 'range'. */
  layout?: BudgetLayout;
  /** The year of the April you were first due to repay a Plan 2 student loan; it's written off 30 years later. */
  studentLoanFirstRepaymentYear?: number;
}

/** 'range' shows `visibleMonths` months, 'month' one month, 'compare' a month and the one before it. */
export type BudgetLayout = 'range' | 'month' | 'compare';

export interface Group {
  id: string;
  name: string;
  order: number;
}

export type CategoryKind = 'expense' | 'saving';

export interface Category {
  id: string;
  groupId: string;
  name: string;
  kind: CategoryKind;
  order: number;
  /** Savings categories only: balance held before the plan's start month. */
  openingBalance?: Pence;
  /** Amounts are estimates until each month is confirmed with the actual bill. */
  estimate?: boolean;
  /** Bill shared with someone else: amounts are entered in full and this % is your share. */
  splitShare?: number;
  /** Money assigned here is paid into an ISA and counts towards the yearly allowance. */
  isa?: IsaDetails;
}

export type IsaType = 'stocks' | 'cash' | 'lifetime' | 'innovative';

export interface IsaDetails {
  type: IsaType;
  /** Paid into this ISA earlier in the tax year that the plan starts in, before the plan's first month. */
  paidBeforePlan?: Pence;
}

export interface IncomeSource {
  id: string;
  name: string;
  order: number;
}

/** 'paye' is a UK salary: the monthly amount is take-home pay worked out from `salary`. */
export type Frequency = 'monthly' | 'every-n-months' | 'yearly' | 'weekly' | 'paye';

export interface SalaryDetails {
  grossAnnual: Pence;
  /** Your pension contribution as a % of gross, taken by salary sacrifice (before tax and NI). */
  pensionPercent: number;
  /** Employer's contribution as a % of gross. Shown for information; it doesn't affect take-home pay. */
  employerPensionPercent: number;
  studentLoanPlan2: boolean;
  /** PAYE tax code, e.g. "1257L" or "BR". Blank means the standard allowance, tapered above £100k. */
  taxCode?: string;
}

export interface RecurringRule {
  id: string;
  /** Id of a category or income source. */
  targetId: string;
  amount: Pence;
  frequency: Frequency;
  /** Only used for 'every-n-months'. */
  interval?: number;
  /** Only used for 'paye'; `amount` is unused for those. */
  salary?: SalaryDetails;
  startMonth: Month;
  endMonth?: Month;
}

export interface Goal {
  id: string;
  categoryId: string;
  name: string;
  targetAmount: Pence;
  targetMonth: Month;
}

export interface BudgetData {
  settings: Settings;
  groups: Group[];
  categories: Category[];
  incomeSources: IncomeSource[];
  rules: RecurringRule[];
  /** Manual overrides keyed by `${month}|${targetId}`. */
  assignments: Record<string, Pence>;
  /** Months of estimated categories whose actual amount has been confirmed, keyed like `assignments`. */
  confirmed: Record<string, true>;
  /** Notes on individual cells (why a bill changed, what a one-off was), keyed like `assignments`. */
  notes: Record<string, string>;
  goals: Goal[];
}

export const assignmentKey = (month: Month, targetId: string) => `${month}|${targetId}`;
