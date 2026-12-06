import { parseTaxCode } from './paye';
import type { BudgetData } from './types';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const FREQUENCIES = ['monthly', 'every-n-months', 'yearly', 'weekly', 'paye'];
const ISA_TYPES = ['stocks', 'cash', 'lifetime', 'innovative'];
export const MAX_NOTE = 500;

class Invalid extends Error {}

function check(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Invalid(message);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isMonth = (v: unknown): v is string => typeof v === 'string' && MONTH.test(v);

/** True if Intl can format money in this currency; formatMoney throws a RangeError otherwise. */
function isCurrency(v: unknown): v is string {
  if (typeof v !== 'string' || !/^[A-Za-z]{3}$/.test(v)) return false;
  try {
    new Intl.NumberFormat('en-GB', { style: 'currency', currency: v });
    return true;
  } catch {
    return false;
  }
}

function list(data: Record<string, unknown>, key: string, item: (x: Record<string, unknown>, at: string) => void) {
  const arr = data[key];
  check(Array.isArray(arr), `${key} must be a list.`);
  const ids = new Set<string>();
  arr.forEach((x, i) => {
    const at = `${key}[${i}]`;
    check(isObj(x), `${at} must be an object.`);
    check(isStr(x.id), `${at} needs an id.`);
    check(!ids.has(x.id), `${at} repeats the id ${x.id}.`);
    ids.add(x.id);
    item(x, at);
  });
}

/** Checks that `value` is a well-formed budget, throwing an Error with a readable message if not. */
export function validateBudget(value: unknown): BudgetData {
  check(isObj(value), 'The budget must be an object.');
  const d = value;

  check(isObj(d.settings), 'settings is missing.');
  check(isCurrency(d.settings.currency), 'settings.currency must be a three-letter currency code, such as GBP.');
  check(isMonth(d.settings.startMonth), 'settings.startMonth must be YYYY-MM.');
  check(isInt(d.settings.visibleMonths) && d.settings.visibleMonths > 0, 'settings.visibleMonths must be a positive whole number.');
  check(
    d.settings.layout === undefined || ['range', 'month', 'compare'].includes(d.settings.layout as string),
    'settings.layout must be range, month or compare.',
  );
  check(
    d.settings.studentLoanFirstRepaymentYear === undefined ||
      (isInt(d.settings.studentLoanFirstRepaymentYear) &&
        d.settings.studentLoanFirstRepaymentYear >= 1990 &&
        d.settings.studentLoanFirstRepaymentYear <= 2100),
    'settings.studentLoanFirstRepaymentYear must be a year, such as 2019.',
  );

  list(d, 'groups', (g, at) => {
    check(typeof g.name === 'string', `${at}.name must be text.`);
    check(isInt(g.order), `${at}.order must be a whole number.`);
  });
  const groupIds = new Set((d.groups as { id: string }[]).map((g) => g.id));

  list(d, 'categories', (c, at) => {
    check(typeof c.name === 'string', `${at}.name must be text.`);
    check(groupIds.has(c.groupId as string), `${at} belongs to a group that doesn't exist.`);
    check(c.kind === 'expense' || c.kind === 'saving', `${at}.kind must be expense or saving.`);
    check(isInt(c.order), `${at}.order must be a whole number.`);
    check(c.openingBalance === undefined || isInt(c.openingBalance), `${at}.openingBalance must be whole pence.`);
    check(c.estimate === undefined || typeof c.estimate === 'boolean', `${at}.estimate must be true or false.`);
    check(
      c.splitShare === undefined || (typeof c.splitShare === 'number' && c.splitShare >= 0 && c.splitShare <= 100),
      `${at}.splitShare must be between 0 and 100.`,
    );
    if (c.isa !== undefined) {
      check(isObj(c.isa) && ISA_TYPES.includes(c.isa.type as string), `${at}.isa.type isn't recognised.`);
      check(
        c.isa.paidBeforePlan === undefined || (isInt(c.isa.paidBeforePlan) && c.isa.paidBeforePlan >= 0),
        `${at}.isa.paidBeforePlan must be whole pence.`,
      );
    }
  });
  const savingIds = new Set(
    (d.categories as { id: string; kind: string }[]).filter((c) => c.kind === 'saving').map((c) => c.id),
  );

  list(d, 'incomeSources', (s, at) => {
    check(typeof s.name === 'string', `${at}.name must be text.`);
    check(isInt(s.order), `${at}.order must be a whole number.`);
  });
  // Assignments, notes and rules are keyed by target id across both lists, so ids must not clash.
  const categoryIds = new Set((d.categories as { id: string }[]).map((c) => c.id));
  for (const s of d.incomeSources as { id: string }[]) {
    check(!categoryIds.has(s.id), `The id ${s.id} is used by both a category and an income source.`);
  }

  list(d, 'rules', (r, at) => {
    check(isStr(r.targetId), `${at}.targetId is missing.`);
    check(isInt(r.amount), `${at}.amount must be whole pence.`);
    check(FREQUENCIES.includes(r.frequency as string), `${at}.frequency isn't recognised.`);
    check(r.interval === undefined || (isInt(r.interval) && r.interval > 0), `${at}.interval must be a positive whole number.`);
    if (r.frequency === 'paye') {
      const sal = r.salary;
      check(isObj(sal), `${at} is a salary but has no salary details.`);
      check(isInt(sal.grossAnnual) && sal.grossAnnual >= 0, `${at}.salary.grossAnnual must be whole pence.`);
      for (const k of ['pensionPercent', 'employerPensionPercent'] as const) {
        const v = sal[k];
        check(typeof v === 'number' && v >= 0 && v <= 100, `${at}.salary.${k} must be between 0 and 100.`);
      }
      check(typeof sal.studentLoanPlan2 === 'boolean', `${at}.salary.studentLoanPlan2 must be true or false.`);
      check(sal.taxCode === undefined || typeof sal.taxCode === 'string', `${at}.salary.taxCode must be text.`);
      try {
        parseTaxCode(sal.taxCode as string | undefined);
      } catch (err) {
        throw new Invalid(`${at}.salary.taxCode: ${(err as Error).message}`);
      }
    }
    check(isMonth(r.startMonth), `${at}.startMonth must be YYYY-MM.`);
    check(r.endMonth === undefined || isMonth(r.endMonth), `${at}.endMonth must be YYYY-MM.`);
  });
  // A rule that ends before it starts never adds anything. Older data may hold some, so drop them rather than reject.
  d.rules = (d.rules as { startMonth: string; endMonth?: string }[]).filter(
    (r) => r.endMonth === undefined || r.endMonth >= r.startMonth,
  );

  list(d, 'goals', (g, at) => {
    check(savingIds.has(g.categoryId as string), `${at} must point at a savings category.`);
    check(typeof g.name === 'string', `${at}.name must be text.`);
    check(isInt(g.targetAmount), `${at}.targetAmount must be whole pence.`);
    check(isMonth(g.targetMonth), `${at}.targetMonth must be YYYY-MM.`);
  });

  check(isObj(d.assignments), 'assignments must be an object.');
  for (const [key, amount] of Object.entries(d.assignments)) {
    const [month, targetId, extra] = key.split('|');
    check(isMonth(month) && isStr(targetId) && extra === undefined, `Assignment key "${key}" must look like YYYY-MM|id.`);
    check(isInt(amount), `Assignment ${key} must be whole pence.`);
  }

  // Backups from before estimates existed have no `confirmed`.
  if (d.confirmed === undefined) d.confirmed = {};
  check(isObj(d.confirmed), 'confirmed must be an object.');
  for (const [key, flag] of Object.entries(d.confirmed)) {
    const [month, targetId, extra] = key.split('|');
    check(isMonth(month) && isStr(targetId) && extra === undefined, `Confirmation key "${key}" must look like YYYY-MM|id.`);
    check(flag === true, `Confirmation ${key} must be true.`);
  }

  // Backups from before notes existed have none.
  if (d.notes === undefined) d.notes = {};
  check(isObj(d.notes), 'notes must be an object.');
  for (const [key, text] of Object.entries(d.notes)) {
    const [month, targetId, extra] = key.split('|');
    check(isMonth(month) && isStr(targetId) && extra === undefined, `Note key "${key}" must look like YYYY-MM|id.`);
    check(typeof text === 'string' && text.trim() !== '' && text.length <= MAX_NOTE, `Note ${key} must be 1–${MAX_NOTE} characters.`);
  }

  return value as unknown as BudgetData;
}
