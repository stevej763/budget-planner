import { describe, expect, it } from 'vitest';
import { annualPayslip, monthlyPayslip, parseTaxCode, ratesFor, taxYearStart, TAX_YEARS } from './paye';
import type { SalaryDetails } from './types';

const rates = TAX_YEARS[2026];
const salary = (grossPounds: number, over: Partial<SalaryDetails> = {}): SalaryDetails => ({
  grossAnnual: grossPounds * 100,
  pensionPercent: 0,
  employerPensionPercent: 0,
  studentLoanPlan2: false,
  ...over,
});

describe('annualPayslip (2026/27, England)', () => {
  it('works out tax, NI and Plan 2 on £40,000', () => {
    const p = annualPayslip(salary(40_000, { studentLoanPlan2: true }), rates);
    expect(p.incomeTax).toBe(5_486_00); // (40,000 − 12,570) × 20%
    expect(p.nationalInsurance).toBe(2_194_40); // (40,000 − 12,570) × 8%
    expect(p.studentLoan).toBe(955_35); // (40,000 − 29,385) × 9%
    expect(p.takeHome).toBe(31_364_25);
  });

  it('takes a salary sacrifice pension before tax, NI and student loan', () => {
    const p = annualPayslip(salary(40_000, { studentLoanPlan2: true, pensionPercent: 5, employerPensionPercent: 3 }), rates);
    expect(p.pension).toBe(2_000_00);
    expect(p.adjustedPay).toBe(38_000_00);
    expect(p.incomeTax).toBe(5_086_00);
    expect(p.nationalInsurance).toBe(2_034_40);
    expect(p.studentLoan).toBe(775_35);
    expect(p.takeHome).toBe(30_104_25);
    expect(p.employerPension).toBe(1_200_00);
  });

  it('charges no tax, NI or loan below the thresholds', () => {
    const p = annualPayslip(salary(12_000, { studentLoanPlan2: true }), rates);
    expect([p.incomeTax, p.nationalInsurance, p.studentLoan]).toEqual([0, 0, 0]);
    expect(p.takeHome).toBe(12_000_00);
  });

  it('charges 40% and 2% NI on a higher-rate salary', () => {
    const p = annualPayslip(salary(60_000), rates);
    expect(p.incomeTax).toBe(7_540_00 + 3_892_00); // basic band + (47,430 − 37,700) × 40%
    expect(p.nationalInsurance).toBe(3_016_00 + 194_60); // 37,700 × 8% + 9,730 × 2%
  });

  it('tapers the personal allowance above £100,000', () => {
    const p = annualPayslip(salary(110_000), rates);
    expect(p.personalAllowance).toBe(7_570_00);
    expect(p.incomeTax).toBe(7_540_00 + 25_892_00); // taxable 102,430
  });

  it('applies the additional rate above £125,140 with no allowance', () => {
    const p = annualPayslip(salary(150_000), rates);
    expect(p.personalAllowance).toBe(0);
    expect(p.incomeTax).toBe(7_540_00 + 34_976_00 + 11_187_00);
  });

  it('lets salary sacrifice bring back the personal allowance', () => {
    expect(annualPayslip(salary(110_000, { pensionPercent: 10 }), rates).personalAllowance).toBe(12_570_00);
  });
});

describe('monthlyPayslip', () => {
  it('is a twelfth of the year and adds up exactly', () => {
    const m = monthlyPayslip(annualPayslip(salary(40_000, { studentLoanPlan2: true, pensionPercent: 5 }), rates));
    expect(m.gross).toBe(3_333_33);
    expect(m.gross - m.pension - m.incomeTax - m.nationalInsurance - m.studentLoan).toBe(m.takeHome);
    expect(Math.abs(m.takeHome * 12 - 30_104_25)).toBeLessThan(12);
  });
});

describe('tax years', () => {
  it('starts the tax year in April', () => {
    expect(taxYearStart('2027-03')).toBe(2026);
    expect(taxYearStart('2027-04')).toBe(2027);
  });

  it('uses the right Plan 2 threshold and flags assumed years', () => {
    expect(ratesFor('2026-03').rates.plan2Threshold).toBe(28_470_00);
    expect(ratesFor('2026-04')).toEqual({ rates: TAX_YEARS[2026], assumed: false });
    expect(ratesFor('2029-01').assumed).toBe(true);
    expect(ratesFor('2029-01').rates.label).toBe('2027/28');
  });
});

describe('tax codes', () => {
  it('reads the common code shapes', () => {
    expect(parseTaxCode('')).toEqual({ kind: 'standard' });
    expect(parseTaxCode(' 1257l ')).toEqual({ kind: 'allowance', code: '1257L', allowance: 12_579_00 });
    expect(parseTaxCode('0T')).toEqual({ kind: 'allowance', code: '0T', allowance: 0 });
    expect(parseTaxCode('1257L M1')).toMatchObject({ kind: 'allowance', allowance: 12_579_00 });
    expect(parseTaxCode('C1257L')).toMatchObject({ kind: 'allowance', allowance: 12_579_00 });
    expect(parseTaxCode('K475')).toEqual({ kind: 'k', code: 'K475', addition: 4_759_00 });
    expect(parseTaxCode('BR')).toMatchObject({ kind: 'flat', band: 'basic' });
    expect(parseTaxCode('D1')).toMatchObject({ kind: 'flat', band: 'additional' });
    expect(parseTaxCode('NT')).toMatchObject({ kind: 'no-tax' });
  });

  it('rejects Scottish and unreadable codes with a clear message', () => {
    expect(() => parseTaxCode('S1257L')).toThrow(/Scottish/);
    expect(() => parseTaxCode('hello')).toThrow(/doesn’t look like a tax code/);
  });

  it('uses the code’s tax-free pay instead of the standard allowance', () => {
    const p = annualPayslip(salary(40_000, { taxCode: '1257L' }), rates);
    expect(p.personalAllowance).toBe(12_579_00);
    expect(p.incomeTax).toBe(5_484_20); // (40,000 − 12,579) × 20%
  });

  it('does not taper a fixed code above £100,000 (HMRC adjusts the code instead)', () => {
    expect(annualPayslip(salary(110_000, { taxCode: '757L' }), rates).personalAllowance).toBe(7_579_00);
    expect(annualPayslip(salary(110_000, { taxCode: '1257L' }), rates).personalAllowance).toBe(12_579_00);
  });

  it('adds K-code amounts to taxable pay, capped at half of pay', () => {
    expect(annualPayslip(salary(40_000, { taxCode: 'K475' }), rates).incomeTax).toBe(10_363_60); // 44,759 → 7,540 + 7,059 × 40%
    expect(annualPayslip(salary(5_000, { taxCode: 'K9999' }), rates).incomeTax).toBe(2_500_00);
  });

  it('taxes everything at one rate for BR, D0 and D1, and nothing for NT', () => {
    expect(annualPayslip(salary(20_000, { taxCode: 'BR' }), rates).incomeTax).toBe(4_000_00);
    expect(annualPayslip(salary(20_000, { taxCode: 'D0' }), rates).incomeTax).toBe(8_000_00);
    expect(annualPayslip(salary(20_000, { taxCode: 'D1' }), rates).incomeTax).toBe(9_000_00);
    expect(annualPayslip(salary(20_000, { taxCode: 'NT' }), rates).incomeTax).toBe(0);
  });
});
