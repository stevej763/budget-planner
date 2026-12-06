import type { Month } from './months';
import type { Pence, SalaryDetails } from './types';

/** UK (England, Wales and Northern Ireland) PAYE figures for one tax year, in pence and fractions. */
export interface TaxYearRates {
  label: string;
  personalAllowance: Pence;
  /** The personal allowance shrinks by £1 for every £2 of income above this. */
  allowanceTaperFrom: Pence;
  basicBand: Pence;
  additionalFrom: Pence;
  basicRate: number;
  higherRate: number;
  additionalRate: number;
  niPrimaryThreshold: Pence;
  niUpperLimit: Pence;
  niMainRate: number;
  niUpperRate: number;
  plan2Threshold: Pence;
  plan2Rate: number;
}

const BASE = {
  personalAllowance: 12_570_00,
  allowanceTaperFrom: 100_000_00,
  basicBand: 37_700_00,
  additionalFrom: 125_140_00,
  basicRate: 0.2,
  higherRate: 0.4,
  additionalRate: 0.45,
  niPrimaryThreshold: 12_570_00,
  niUpperLimit: 50_270_00,
  niMainRate: 0.08,
  niUpperRate: 0.02,
  plan2Rate: 0.09,
};

// Source: GOV.UK "Rates and thresholds for employers" and student loan threshold announcements.
// Keyed by the calendar year the tax year starts in (6 April).
export const TAX_YEARS: Record<number, TaxYearRates> = {
  2025: { ...BASE, label: '2025/26', plan2Threshold: 28_470_00 },
  2026: { ...BASE, label: '2026/27', plan2Threshold: 29_385_00 },
  2027: { ...BASE, label: '2027/28', plan2Threshold: 29_385_00 },
};

const KNOWN_YEARS = Object.keys(TAX_YEARS).map(Number).sort();

/** The tax year a month's pay falls in. Monthly pay is usually paid late in the month, so April belongs to the new year. */
export function taxYearStart(month: Month): number {
  const [y, m] = month.split('-').map(Number);
  return m >= 4 ? y : y - 1;
}

/** Rates for a month, falling back to the nearest known year (`assumed` is then true). */
export function ratesFor(month: Month): { rates: TaxYearRates; assumed: boolean } {
  const year = taxYearStart(month);
  if (TAX_YEARS[year]) return { rates: TAX_YEARS[year], assumed: false };
  const nearest = year < KNOWN_YEARS[0] ? KNOWN_YEARS[0] : KNOWN_YEARS[KNOWN_YEARS.length - 1];
  return { rates: TAX_YEARS[nearest], assumed: true };
}

export type TaxCode =
  | { kind: 'standard' }
  | { kind: 'allowance'; code: string; allowance: Pence }
  | { kind: 'k'; code: string; addition: Pence }
  | { kind: 'flat'; code: string; band: 'basic' | 'higher' | 'additional' }
  | { kind: 'no-tax'; code: string };

/**
 * Reads a PAYE tax code for England, Wales or Northern Ireland. Throws an Error with a readable
 * message if it isn't one. Emergency markers (W1, M1, X) are accepted: for a steady salary the
 * non-cumulative basis gives the same result.
 */
export function parseTaxCode(input: string | undefined): TaxCode {
  const raw = (input ?? '').toUpperCase().replace(/\s+/g, '');
  if (!raw) return { kind: 'standard' };
  const code = raw.replace(/(W1|M1|X)$/, '');
  if (code.startsWith('S')) throw new Error('Scottish tax codes (starting with S) aren’t supported yet.');
  const body = code.replace(/^C/, ''); // Welsh rates currently match England’s
  if (body === 'BR') return { kind: 'flat', code: raw, band: 'basic' };
  if (body === 'D0') return { kind: 'flat', code: raw, band: 'higher' };
  if (body === 'D1') return { kind: 'flat', code: raw, band: 'additional' };
  if (body === 'NT') return { kind: 'no-tax', code: raw };
  const k = /^K(\d{1,4})$/.exec(body);
  if (k) return { kind: 'k', code: raw, addition: (Number(k[1]) * 10 + 9) * 100 };
  const n = /^(\d{1,4})[LMNT]$/.exec(body);
  if (n) {
    const units = Number(n[1]);
    // PAYE turns code number n into n × 10 + 9 pounds of tax-free pay (0T means none).
    return { kind: 'allowance', code: raw, allowance: units === 0 ? 0 : (units * 10 + 9) * 100 };
  }
  throw new Error(`“${input}” doesn’t look like a tax code. It’s usually a number and a letter, like 1257L.`);
}

export function describeTaxCode(code: TaxCode, currency: string, format: (p: Pence, c: string) => string): string {
  switch (code.kind) {
    case 'standard':
      return 'Standard personal allowance';
    case 'allowance':
      return code.allowance ? `${format(code.allowance, currency)} tax-free a year` : 'No tax-free pay';
    case 'k':
      return `Adds ${format(code.addition, currency)} a year to your taxable pay`;
    case 'flat':
      return { basic: 'All pay taxed at 20%', higher: 'All pay taxed at 40%', additional: 'All pay taxed at 45%' }[code.band];
    case 'no-tax':
      return 'No income tax taken';
  }
}

export interface Payslip {
  gross: Pence;
  pension: Pence;
  /** Gross after salary sacrifice: what tax, NI and student loan are worked out on. */
  adjustedPay: Pence;
  personalAllowance: Pence;
  incomeTax: Pence;
  nationalInsurance: Pence;
  studentLoan: Pence;
  takeHome: Pence;
  employerPension: Pence;
}

const band = (amount: number, from: number, to = Infinity) => Math.max(0, Math.min(amount, to) - from);

function bandedTax(taxable: Pence, rates: TaxYearRates): Pence {
  return Math.round(
    band(taxable, 0, rates.basicBand) * rates.basicRate +
      band(taxable, rates.basicBand, rates.additionalFrom) * rates.higherRate +
      band(taxable, rates.additionalFrom) * rates.additionalRate,
  );
}

/** Income tax on a year's pay. `personalAllowance` is the tax-free pay used (negative for K codes). */
function incomeTaxFor(pay: Pence, code: TaxCode, rates: TaxYearRates): { personalAllowance: Pence; incomeTax: Pence } {
  switch (code.kind) {
    case 'standard': {
      const taper = Math.floor(band(pay, rates.allowanceTaperFrom) / 2);
      const personalAllowance = Math.max(0, rates.personalAllowance - taper);
      return { personalAllowance, incomeTax: bandedTax(Math.max(0, pay - personalAllowance), rates) };
    }
    case 'allowance':
      return { personalAllowance: code.allowance, incomeTax: bandedTax(Math.max(0, pay - code.allowance), rates) };
    case 'k':
      // K-code tax can't take more than half of the pay.
      return { personalAllowance: -code.addition, incomeTax: Math.min(bandedTax(pay + code.addition, rates), Math.floor(pay / 2)) };
    case 'flat': {
      const rate = { basic: rates.basicRate, higher: rates.higherRate, additional: rates.additionalRate }[code.band];
      return { personalAllowance: 0, incomeTax: Math.round(pay * rate) };
    }
    case 'no-tax':
      return { personalAllowance: 0, incomeTax: 0 };
  }
}

/** A year's pay worked out on an annual basis, as PAYE does for a steady monthly salary. */
export function annualPayslip(salary: SalaryDetails, rates: TaxYearRates): Payslip {
  const gross = salary.grossAnnual;
  const pension = Math.round((gross * salary.pensionPercent) / 100);
  const adjustedPay = gross - pension;

  const { personalAllowance, incomeTax } = incomeTaxFor(adjustedPay, parseTaxCode(salary.taxCode), rates);

  const nationalInsurance = Math.round(
    band(adjustedPay, rates.niPrimaryThreshold, rates.niUpperLimit) * rates.niMainRate +
      band(adjustedPay, rates.niUpperLimit) * rates.niUpperRate,
  );

  const studentLoan = salary.studentLoanPlan2 ? Math.round(band(adjustedPay, rates.plan2Threshold) * rates.plan2Rate) : 0;

  return {
    gross,
    pension,
    adjustedPay,
    personalAllowance,
    incomeTax,
    nationalInsurance,
    studentLoan,
    takeHome: adjustedPay - incomeTax - nationalInsurance - studentLoan,
    employerPension: Math.round((gross * salary.employerPensionPercent) / 100),
  };
}

/** One month's share of the annual payslip. Take-home is derived so the lines always add up. */
export function monthlyPayslip(annual: Payslip): Payslip {
  const m = (v: Pence) => Math.round(v / 12);
  const gross = m(annual.gross);
  const pension = m(annual.pension);
  const adjustedPay = gross - pension;
  const incomeTax = m(annual.incomeTax);
  const nationalInsurance = m(annual.nationalInsurance);
  const studentLoan = m(annual.studentLoan);
  return {
    gross,
    pension,
    adjustedPay,
    personalAllowance: m(annual.personalAllowance),
    incomeTax,
    nationalInsurance,
    studentLoan,
    takeHome: adjustedPay - incomeTax - nationalInsurance - studentLoan,
    employerPension: m(annual.employerPension),
  };
}

export function monthlyTakeHome(salary: SalaryDetails, month: Month): Pence {
  return monthlyPayslip(annualPayslip(salary, ratesFor(month).rates)).takeHome;
}
