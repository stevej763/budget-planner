import { describe, expect, it } from 'vitest';
import { sampleData } from './seed';
import { averageRepaymentFromSlc, plan2RepaymentFromSalary, plan2WriteOff, projectLoan } from './studentLoan';

describe('projectLoan', () => {
  it('pays off a loan with no interest in whole months, the last one smaller', () => {
    const p = projectLoan({ balance: 1_000_00, annualRatePercent: 0, monthlyRepayment: 300_00, start: '2026-12' });
    expect(p.paidOff).toBe('2027-04');
    expect(p.points.map((x) => x.balance)).toEqual([1_000_00, 700_00, 400_00, 100_00, 0]);
    expect(p).toMatchObject({ totalRepaid: 1_000_00, totalInterest: 0, remaining: 0, writtenOff: null, growing: false });
  });

  it('adds interest each month before the repayment', () => {
    // 12% a year is 1% a month: £1,000 → £1,010, less £500 → £510 → £515.10, less £500 → £15.10 → £15.25.
    const p = projectLoan({ balance: 1_000_00, annualRatePercent: 12, monthlyRepayment: 500_00, start: '2026-01' });
    expect(p.points.map((x) => x.balance)).toEqual([1_000_00, 510_00, 15_10, 0]);
    expect(p.totalInterest).toBe(10_00 + 5_10 + 15);
    expect(p.totalRepaid).toBe(1_000_00 + p.totalInterest);
    expect(p.paidOff).toBe('2026-04');
  });

  it('stops at write-off with the balance still owed', () => {
    const p = projectLoan({ balance: 50_000_00, annualRatePercent: 4.1, monthlyRepayment: 100_00, start: '2026-12', writeOff: '2049-04' });
    expect(p.paidOff).toBeNull();
    expect(p.writtenOff).toBe('2049-04');
    expect(p.points.at(-1)!.month).toBe('2049-03');
    expect(p.remaining).toBeGreaterThan(50_000_00);
    expect(p.growing).toBe(true);
  });

  it('pays off before write-off when repayments are high enough', () => {
    const p = projectLoan({ balance: 10_000_00, annualRatePercent: 4.1, monthlyRepayment: 500_00, start: '2026-12', writeOff: '2049-04' });
    expect(p.paidOff! < '2029-01').toBe(true);
    expect(p.writtenOff).toBeNull();
  });

  it('gives up after 50 years with no write-off date', () => {
    const p = projectLoan({ balance: 10_000_00, annualRatePercent: 5, monthlyRepayment: 0, start: '2026-12' });
    expect(p.points).toHaveLength(50 * 12 + 1);
    expect(p).toMatchObject({ paidOff: null, writtenOff: null, growing: true });
  });
});

describe('plan 2 helpers', () => {
  it('writes off 30 years after the first April due', () => {
    expect(plan2WriteOff(2019)).toBe('2049-04');
  });

  it('averages this tax year’s repayments by month', () => {
    expect(averageRepaymentFromSlc({ salaryRepayments: 1_200_00, directRepayments: 0, balanceAsOf: '2026-12-05' })).toBe(150_00);
    // January to March belong to the tax year that started the April before.
    expect(averageRepaymentFromSlc({ salaryRepayments: 900_00, directRepayments: 300_00, balanceAsOf: '2027-02-10' })).toBe(120_00);
    expect(averageRepaymentFromSlc({ salaryRepayments: 0, directRepayments: 0, balanceAsOf: '2026-12-05' })).toBeNull();
    expect(averageRepaymentFromSlc({ salaryRepayments: 100_00, directRepayments: null, balanceAsOf: null })).toBeNull();
    // Too early in the tax year to average.
    expect(averageRepaymentFromSlc({ salaryRepayments: 100_00, directRepayments: null, balanceAsOf: '2026-04-20' })).toBeNull();
  });

  it('takes the Plan 2 deduction from Plan 2 salaries only', () => {
    const data = sampleData('2026-01');
    expect(plan2RepaymentFromSalary(data, '2026-12')).toBeNull();
    const salary = { grossAnnual: 40_000_00, pensionPercent: 0, employerPensionPercent: 0, studentLoanPlan2: true };
    data.rules.push({ id: 'pay', targetId: data.incomeSources[0].id, amount: 0, frequency: 'paye', salary, startMonth: '2026-01' });
    const monthly = plan2RepaymentFromSalary(data, '2026-12')!;
    expect(monthly).toBeGreaterThan(50_00);
    expect(monthly).toBeLessThan(150_00);
    data.rules.at(-1)!.endMonth = '2026-06';
    expect(plan2RepaymentFromSalary(data, '2026-12')).toBeNull();
  });
});
