import { addMonths, currentMonth, monthDiff, monthOfYear, type Month } from './months';
import { monthlyTakeHome } from './paye';
import { assignmentKey, type BudgetData, type Category, type Goal, type Pence, type RecurringRule } from './types';

/** Amount a recurring rule contributes in a given month (0 if it doesn't apply). */
/** The end month offered when the user adds an end to a rule: this month, or its start if that's later. */
export function defaultEndMonth(startMonth: Month, now: Month = currentMonth()): Month {
  return startMonth > now ? startMonth : now;
}

export function ruleAmount(rule: RecurringRule, month: Month): Pence {
  if (month < rule.startMonth) return 0;
  if (rule.endMonth && month > rule.endMonth) return 0;
  const since = monthDiff(rule.startMonth, month);
  switch (rule.frequency) {
    case 'monthly':
      return rule.amount;
    case 'weekly':
      return Math.round((rule.amount * 52) / 12);
    case 'yearly':
      return monthOfYear(month) === monthOfYear(rule.startMonth) ? rule.amount : 0;
    case 'paye':
      return rule.salary ? monthlyTakeHome(rule.salary, month) : 0;
    case 'every-n-months': {
      const n = Math.max(1, rule.interval ?? 1);
      return since % n === 0 ? rule.amount : 0;
    }
  }
}

export function recurringValue(data: BudgetData, month: Month, targetId: string): Pence {
  let total = 0;
  for (const rule of data.rules) {
    if (rule.targetId === targetId) total += ruleAmount(rule, month);
  }
  return total;
}

export function hasOverride(data: BudgetData, month: Month, targetId: string): boolean {
  return assignmentKey(month, targetId) in data.assignments;
}

export function hasRecurring(data: BudgetData, targetId: string): boolean {
  return data.rules.some((r) => r.targetId === targetId);
}

/** The amount as entered: manual override, else recurring amount, else 0. For split bills this is the full bill. */
export function fullValue(data: BudgetData, month: Month, targetId: string): Pence {
  const override = data.assignments[assignmentKey(month, targetId)];
  return override ?? recurringValue(data, month, targetId);
}

/** Your % of a split bill, or undefined if it isn't split. */
export function splitShare(data: BudgetData, targetId: string): number | undefined {
  return data.categories.find((c) => c.id === targetId)?.splitShare;
}

export function applyShare(full: Pence, share: number | undefined): Pence {
  return share === undefined ? full : Math.round((full * share) / 100);
}

/** What a cell counts for in the budget: the full amount, or your share of a split bill. */
export function cellValue(data: BudgetData, month: Month, targetId: string): Pence {
  return applyShare(fullValue(data, month, targetId), splitShare(data, targetId));
}

export function isEstimate(data: BudgetData, targetId: string): boolean {
  return !!data.categories.find((c) => c.id === targetId)?.estimate;
}

export function isConfirmed(data: BudgetData, month: Month, targetId: string): boolean {
  return !!data.confirmed[assignmentKey(month, targetId)];
}

export interface PendingEstimate {
  month: Month;
  category: Category;
  /** The full estimated amount. */
  estimate: Pence;
}

/** Estimated amounts from the plan start up to `upTo` that haven't been confirmed yet, oldest first. */
export function estimatesToConfirm(data: BudgetData, upTo: Month): PendingEstimate[] {
  const out: PendingEstimate[] = [];
  const estimated = data.categories.filter((c) => c.estimate);
  if (!estimated.length) return out;
  for (let m = data.settings.startMonth; m <= upTo; m = addMonths(m, 1)) {
    for (const category of estimated) {
      const estimate = fullValue(data, m, category.id);
      if (estimate !== 0 && !isConfirmed(data, m, category.id)) out.push({ month: m, category, estimate });
    }
  }
  return out;
}

export function monthIncome(data: BudgetData, month: Month): Pence {
  return data.incomeSources.reduce((sum, s) => sum + cellValue(data, month, s.id), 0);
}

export function monthAssigned(data: BudgetData, month: Month): Pence {
  return data.categories.reduce((sum, c) => sum + cellValue(data, month, c.id), 0);
}

export function leftToAssign(data: BudgetData, month: Month): Pence {
  return monthIncome(data, month) - monthAssigned(data, month);
}

export type AssignState = 'balanced' | 'unassigned' | 'over';

export function assignState(left: Pence): AssignState {
  if (left === 0) return 'balanced';
  return left > 0 ? 'unassigned' : 'over';
}

export function groupTotal(data: BudgetData, groupId: string, month: Month): Pence {
  return data.categories
    .filter((c) => c.groupId === groupId)
    .reduce((sum, c) => sum + cellValue(data, month, c.id), 0);
}

export function totalOver(data: BudgetData, targetId: string, months: Month[]): Pence {
  return months.reduce((sum, m) => sum + cellValue(data, m, targetId), 0);
}

/** Savings balance at the end of `month`: opening balance plus everything assigned since the plan start. */
export function savingsBalance(data: BudgetData, category: Category, month: Month): Pence {
  let balance = category.openingBalance ?? 0;
  const months = monthDiff(data.settings.startMonth, month);
  for (let i = 0; i <= months; i++) {
    balance += cellValue(data, addMonths(data.settings.startMonth, i), category.id);
  }
  return balance;
}

export function totalSavings(data: BudgetData, month: Month): Pence {
  return data.categories
    .filter((c) => c.kind === 'saving')
    .reduce((sum, c) => sum + savingsBalance(data, c, month), 0);
}

export type GoalState = 'reached' | 'on-track' | 'behind';

export interface GoalStatus {
  state: GoalState;
  current: Pence;
  projected: Pence;
  /** 0–1 share of the target saved so far. */
  progress: number;
  /** Extra needed each month (from now to target) to hit the goal; 0 unless behind. */
  extraPerMonth: Pence;
  monthsLeft: number;
}

/** Where a goal stands as of the end of `asOf`. */
export function goalStatus(data: BudgetData, goal: Goal, asOf: Month): GoalStatus {
  const category = data.categories.find((c) => c.id === goal.categoryId);
  const current = category ? savingsBalance(data, category, asOf) : 0;
  const projected = category ? savingsBalance(data, category, goal.targetMonth) : 0;
  const monthsLeft = Math.max(0, monthDiff(asOf, goal.targetMonth));
  const progress = goal.targetAmount > 0 ? Math.min(1, Math.max(0, current / goal.targetAmount)) : 1;

  let state: GoalState;
  if (current >= goal.targetAmount) state = 'reached';
  else if (monthsLeft > 0 && projected >= goal.targetAmount) state = 'on-track';
  else state = 'behind';

  const shortfall = Math.max(0, goal.targetAmount - Math.max(projected, current));
  const extraPerMonth = state === 'behind' ? Math.ceil(shortfall / Math.max(1, monthsLeft)) : 0;

  return { state, current, projected, progress, extraPerMonth, monthsLeft };
}
