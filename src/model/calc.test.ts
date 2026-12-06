import { describe, expect, it } from 'vitest';
import {
  assignState,
  cellValue,
  defaultEndMonth,
  estimatesToConfirm,
  fullValue,
  goalStatus,
  leftToAssign,
  ruleAmount,
  savingsBalance,
} from './calc';
import { addMonths, monthDiff, monthRange } from './months';
import { assignmentKey, type BudgetData, type RecurringRule } from './types';

const base = (): BudgetData => ({
  settings: { currency: 'GBP', startMonth: '2026-01', visibleMonths: 12 },
  groups: [{ id: 'g', name: 'Bills', order: 0 }],
  categories: [
    { id: 'rent', groupId: 'g', name: 'Rent', kind: 'expense', order: 0 },
    { id: 'save', groupId: 'g', name: 'Emergency', kind: 'saving', order: 1, openingBalance: 100_00 },
  ],
  incomeSources: [{ id: 'pay', name: 'Salary', order: 0 }],
  rules: [
    { id: 'r1', targetId: 'pay', amount: 2000_00, frequency: 'monthly', startMonth: '2026-01' },
    { id: 'r2', targetId: 'rent', amount: 1000_00, frequency: 'monthly', startMonth: '2026-01' },
  ],
  assignments: {},
  confirmed: {},
  notes: {},
  goals: [],
});

const rule = (over: Partial<RecurringRule>): RecurringRule => ({
  id: 'x', targetId: 't', amount: 120_00, frequency: 'monthly', startMonth: '2026-03', ...over,
});

describe('months', () => {
  it('adds across year boundaries', () => {
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(monthDiff('2025-12', '2027-01')).toBe(13);
    expect(monthRange('2026-12', 2)).toEqual(['2026-12', '2027-01']);
  });
});

describe('ruleAmount', () => {
  it('respects start and end months', () => {
    const r = rule({ endMonth: '2026-05' });
    expect(ruleAmount(r, '2026-02')).toBe(0);
    expect(ruleAmount(r, '2026-03')).toBe(120_00);
    expect(ruleAmount(r, '2026-05')).toBe(120_00);
    expect(ruleAmount(r, '2026-06')).toBe(0);
  });

  it('converts weekly to a monthly equivalent', () => {
    expect(ruleAmount(rule({ frequency: 'weekly', amount: 12_00 }), '2026-04')).toBe(52_00);
  });

  it('lands yearly rules on the anniversary month', () => {
    const r = rule({ frequency: 'yearly' });
    expect(ruleAmount(r, '2026-03')).toBe(120_00);
    expect(ruleAmount(r, '2026-04')).toBe(0);
    expect(ruleAmount(r, '2027-03')).toBe(120_00);
  });

  it('repeats every n months', () => {
    const r = rule({ frequency: 'every-n-months', interval: 3 });
    expect(['2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ruleAmount(r, m))).toEqual([
      120_00, 0, 0, 120_00,
    ]);
  });
});

describe('cellValue', () => {
  it('prefers a manual override over the recurring amount', () => {
    const d = base();
    expect(cellValue(d, '2026-02', 'rent')).toBe(1000_00);
    d.assignments[assignmentKey('2026-02', 'rent')] = 0;
    expect(cellValue(d, '2026-02', 'rent')).toBe(0);
    expect(cellValue(d, '2026-03', 'rent')).toBe(1000_00);
  });

  it('is 0 with no rule or override', () => {
    expect(cellValue(base(), '2026-02', 'save')).toBe(0);
  });
});

describe('leftToAssign', () => {
  it('is income minus everything assigned', () => {
    const d = base();
    expect(leftToAssign(d, '2026-01')).toBe(1000_00);
    d.assignments[assignmentKey('2026-01', 'save')] = 1200_00;
    expect(leftToAssign(d, '2026-01')).toBe(-200_00);
    expect(assignState(leftToAssign(d, '2026-01'))).toBe('over');
    expect(assignState(0)).toBe('balanced');
    expect(assignState(1)).toBe('unassigned');
  });
});

describe('savingsBalance', () => {
  it('accumulates from the opening balance', () => {
    const d = base();
    d.rules.push({ id: 'r3', targetId: 'save', amount: 50_00, frequency: 'monthly', startMonth: '2026-01' });
    const save = d.categories[1];
    expect(savingsBalance(d, save, '2026-01')).toBe(150_00);
    expect(savingsBalance(d, save, '2026-06')).toBe(400_00);
  });
});

describe('goalStatus', () => {
  const withSaving = (monthly: number) => {
    const d = base();
    d.rules.push({ id: 'r3', targetId: 'save', amount: monthly, frequency: 'monthly', startMonth: '2026-01' });
    return d;
  };
  const goal = { id: 'goal', categoryId: 'save', name: 'Fund', targetAmount: 1000_00, targetMonth: '2026-12' };

  it('is on track when the projection meets the target', () => {
    const s = goalStatus(withSaving(100_00), goal, '2026-01');
    expect(s.state).toBe('on-track');
    expect(s.current).toBe(200_00);
    expect(s.projected).toBe(1300_00);
    expect(s.progress).toBeCloseTo(0.2);
  });

  it('reports the extra monthly amount needed when behind', () => {
    const s = goalStatus(withSaving(50_00), goal, '2026-01');
    expect(s.state).toBe('behind');
    expect(s.projected).toBe(700_00);
    expect(s.monthsLeft).toBe(11);
    expect(s.extraPerMonth).toBe(Math.ceil(300_00 / 11));
  });

  it('is reached once the balance hits the target', () => {
    const s = goalStatus(withSaving(100_00), goal, '2026-09');
    expect(s.state).toBe('reached');
    expect(s.progress).toBe(1);
  });

  it('handles a missing category', () => {
    const s = goalStatus(base(), { ...goal, categoryId: 'nope' }, '2026-01');
    expect(s.state).toBe('behind');
    expect(s.current).toBe(0);
  });
});

describe('split bills', () => {
  it('counts your share in the budget but keeps the full amount', () => {
    const d = base();
    d.categories[0].splitShare = 50;
    d.assignments[assignmentKey('2026-02', 'rent')] = 1001_01;
    expect(fullValue(d, '2026-01', 'rent')).toBe(1000_00);
    expect(cellValue(d, '2026-01', 'rent')).toBe(500_00);
    expect(cellValue(d, '2026-02', 'rent')).toBe(500_51); // rounded to the nearest penny
    expect(leftToAssign(d, '2026-01')).toBe(1500_00);
  });

  it('supports uneven splits', () => {
    const d = base();
    d.categories[0].splitShare = 60;
    expect(cellValue(d, '2026-01', 'rent')).toBe(600_00);
  });
});

describe('estimatesToConfirm', () => {
  it('lists unconfirmed estimated months up to a month, oldest first', () => {
    const d = base();
    d.categories[0].estimate = true;
    d.confirmed[assignmentKey('2026-02', 'rent')] = true;
    d.assignments[assignmentKey('2026-03', 'rent')] = 0;
    const pending = estimatesToConfirm(d, '2026-04');
    expect(pending.map((p) => p.month)).toEqual(['2026-01', '2026-04']);
    expect(pending[0].estimate).toBe(1000_00);
  });

  it('is empty when nothing is estimated', () => {
    expect(estimatesToConfirm(base(), '2026-12')).toEqual([]);
  });
});

describe('defaultEndMonth', () => {
  it('offers this month for a rule that has already started', () => {
    expect(defaultEndMonth('2025-01', '2026-12')).toBe('2026-12');
  });

  it('offers the start month for a rule that starts later', () => {
    expect(defaultEndMonth('2027-03', '2026-12')).toBe('2027-03');
  });
});
