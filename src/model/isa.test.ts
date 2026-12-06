import { describe, expect, it } from 'vitest';
import { beforePlanLabel, isaLimits, isaYear, taxYearMonths } from './isa';
import { assignmentKey, type BudgetData } from './types';

const data = (): BudgetData => ({
  settings: { currency: 'GBP', startMonth: '2026-12', visibleMonths: 12 },
  groups: [{ id: 'g', name: 'Savings', order: 0 }],
  categories: [
    { id: 'ss', groupId: 'g', name: 'S&S ISA', kind: 'saving', order: 0, isa: { type: 'stocks', paidBeforePlan: 8_000_00 } },
    { id: 'cash', groupId: 'g', name: 'Cash ISA', kind: 'saving', order: 1, isa: { type: 'cash' } },
    { id: 'lisa', groupId: 'g', name: 'LISA', kind: 'saving', order: 2, isa: { type: 'lifetime' } },
    { id: 'pot', groupId: 'g', name: 'Rainy day', kind: 'saving', order: 3 },
  ],
  incomeSources: [],
  rules: [
    { id: 'r1', targetId: 'ss', amount: 1_000_00, frequency: 'monthly', startMonth: '2026-12' },
    { id: 'r2', targetId: 'cash', amount: 500_00, frequency: 'monthly', startMonth: '2026-12' },
    { id: 'r3', targetId: 'lisa', amount: 333_33, frequency: 'monthly', startMonth: '2026-12' },
    { id: 'r4', targetId: 'pot', amount: 999_00, frequency: 'monthly', startMonth: '2026-12' },
  ],
  assignments: {},
  confirmed: {},
  notes: {},
  goals: [],
});

describe('ISA allowance', () => {
  it('runs April to March', () => {
    expect(taxYearMonths(2026)[0]).toBe('2026-04');
    expect(taxYearMonths(2026)[11]).toBe('2027-03');
  });

  it('adds up tagged categories for the plan months plus anything paid before the plan', () => {
    const y = isaYear(data(), 2026); // Dec 2026 to Mar 2027 = 4 months
    expect(y.accounts.map((a) => [a.category.id, a.beforePlan, a.planned])).toEqual([
      ['ss', 8_000_00, 4_000_00],
      ['cash', 0, 2_000_00],
      ['lisa', 0, 1_333_32],
    ]);
    expect(y.total).toBe(15_333_32);
    expect(y.remaining).toBe(4_666_68);
    expect(y.overAllowance).toBe(false);
  });

  it('only counts the before-plan amount in the tax year the plan starts in', () => {
    const y = isaYear(data(), 2027);
    expect(y.accounts[0].beforePlan).toBe(0);
    expect(y.total).toBe(12 * (1_000_00 + 500_00 + 333_33));
  });

  it('flags going over the allowance and the Lifetime ISA limit', () => {
    const d = data();
    d.assignments[assignmentKey('2027-03', 'ss')] = 5_000_00;
    d.assignments[assignmentKey('2027-01', 'lisa')] = 3_500_00;
    const y = isaYear(d, 2026);
    expect(y.overAllowance).toBe(true);
    expect(y.remaining).toBeLessThan(0);
    expect(y.overLifetime).toBe(true);
  });

  it('counts only your share of a split category', () => {
    const d = data();
    d.categories[1].splitShare = 50;
    expect(isaYear(d, 2026).accounts[1].planned).toBe(1_000_00);
  });

  it('assumes the latest known limits for later years', () => {
    expect(isaLimits(2030)).toMatchObject({ allowance: 20_000_00, assumed: true, label: '2030/31' });
  });

  it('describes the before-plan period', () => {
    expect(beforePlanLabel('2026-12')).toBe('Already paid in from 6 April 2026 to the end of November 2026');
    expect(beforePlanLabel('2026-04')).toBeNull();
    expect(beforePlanLabel('2027-02')).toBe('Already paid in from 6 April 2026 to the end of January 2027');
  });
});
