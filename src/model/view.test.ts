import { describe, expect, it } from 'vitest';
import { viewMonths } from './view';

describe('viewMonths', () => {
  it('shows a run of months in range view', () => {
    expect(viewMonths('range', '2026-12', 3, '2026-01').months).toEqual(['2026-12', '2027-01', '2027-02']);
  });

  it('shows one month in month view', () => {
    expect(viewMonths('month', '2027-02', 12, '2026-12')).toEqual({ months: ['2027-02'], focus: '2027-02', minFocus: '2026-12' });
  });

  it('shows the month before and the focus month in compare view, across a year boundary', () => {
    expect(viewMonths('compare', '2027-01', 12, '2026-06').months).toEqual(['2026-12', '2027-01']);
  });

  it('never starts before the plan', () => {
    expect(viewMonths('range', '2026-01', 6, '2026-12').months[0]).toBe('2026-12');
    expect(viewMonths('month', '2026-01', 6, '2026-12').months).toEqual(['2026-12']);
    const compare = viewMonths('compare', '2026-12', 6, '2026-12');
    expect(compare.months).toEqual(['2026-12', '2027-01']);
    expect(compare.minFocus).toBe('2027-01');
  });
});
