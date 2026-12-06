import { addMonths, monthDiff, type Month } from './months';
import { annualPayslip, monthlyPayslip, ratesFor } from './paye';
import type { BudgetData, Pence } from './types';

/** The figures read from the Student Finance "Your balance" page. */
export interface LoanSummary {
  balance: Pence;
  /** YYYY-MM-DD: the date Student Finance says the balance is correct to ("as of 5 December 2026"). */
  balanceAsOf: string | null;
  /** Percent, e.g. 4.1 for 4.1%. */
  interestRate: number | null;
  /** The tax year the repayment and interest figures cover, as Student Finance labels it, e.g. "2026-27". */
  taxYear: string | null;
  /** Repaid this tax year through PAYE or self-assessment, as a positive amount. */
  salaryRepayments: Pence | null;
  /** Repaid this tax year directly, as a positive amount. */
  directRepayments: Pence | null;
  interestAdded: Pence | null;
  /** Customer reference number. */
  crn: string | null;
  /** e.g. "Plan 2". */
  planType: string | null;
}

/** A summary as read at a moment; the history of these is what the Student loan page shows. */
export interface LoanReading extends LoanSummary {
  /** ISO timestamp of when it was read. */
  fetchedAt: string;
}

/** Plan 2 loans are written off 30 years after the April the borrower was first due to repay. */
export const PLAN2_WRITE_OFF_YEARS = 30;

/** Projections stop here even if the loan is still outstanding (no write-off date given). */
const MAX_MONTHS = 50 * 12;

export interface LoanProjection {
  /** Balance at the start month, then after each month's interest and repayment. */
  points: { month: Month; balance: Pence }[];
  /** The month the last repayment clears the balance, if it does before write-off. */
  paidOff: Month | null;
  /** The write-off month, if the balance is still outstanding then. */
  writtenOff: Month | null;
  /** Owed when written off (or when the projection stops). */
  remaining: Pence;
  totalRepaid: Pence;
  totalInterest: Pence;
  /** Repayments don't cover the first month's interest, so the balance grows. */
  growing: boolean;
}

/**
 * Projects a loan month by month: interest at `annualRatePercent / 12` is added, then the repayment is taken.
 * Student Finance works interest out daily and the rate and repayments change each year, so this is a guide.
 */
export function projectLoan({
  balance,
  annualRatePercent,
  monthlyRepayment,
  start,
  writeOff,
}: {
  balance: Pence;
  annualRatePercent: number;
  monthlyRepayment: Pence;
  /** The month of the starting balance. */
  start: Month;
  writeOff?: Month | null;
}): LoanProjection {
  const monthlyRate = annualRatePercent / 100 / 12;
  const points = [{ month: start, balance }];
  let owed = balance;
  let totalRepaid = 0;
  let totalInterest = 0;
  const growing = monthlyRepayment <= Math.round(balance * monthlyRate) && balance > 0;

  for (let i = 1; i <= MAX_MONTHS && owed > 0; i++) {
    const month = addMonths(start, i);
    if (writeOff && month >= writeOff) {
      return { points, paidOff: null, writtenOff: writeOff, remaining: owed, totalRepaid, totalInterest, growing };
    }
    const interest = Math.round(owed * monthlyRate);
    const paid = Math.min(owed + interest, Math.max(0, monthlyRepayment));
    owed += interest - paid;
    totalInterest += interest;
    totalRepaid += paid;
    points.push({ month, balance: owed });
    if (owed === 0) return { points, paidOff: month, writtenOff: null, remaining: 0, totalRepaid, totalInterest, growing };
  }
  return { points, paidOff: null, writtenOff: null, remaining: owed, totalRepaid, totalInterest, growing };
}

export function plan2WriteOff(firstRepaymentYear: number): Month {
  return `${firstRepaymentYear + PLAN2_WRITE_OFF_YEARS}-04`;
}

/** The Plan 2 deduction from every salary on the Salary page that ticks "Plan 2 student loan", for `month`. */
export function plan2RepaymentFromSalary(data: BudgetData, month: Month): Pence | null {
  const rules = data.rules.filter(
    (r) =>
      r.frequency === 'paye' &&
      r.salary?.studentLoanPlan2 &&
      r.startMonth <= month &&
      (!r.endMonth || month <= r.endMonth),
  );
  if (!rules.length) return null;
  const { rates } = ratesFor(month);
  return rules.reduce((sum, r) => sum + monthlyPayslip(annualPayslip(r.salary!, rates)).studentLoan, 0);
}

/**
 * The average monthly repayment so far this tax year from Student Finance's figures, e.g. £1,200 repaid by
 * 5 December is 8 months (April to November) of £150. Null if there's nothing to go on.
 */
export function averageRepaymentFromSlc(
  b: Pick<LoanSummary, 'salaryRepayments' | 'directRepayments' | 'balanceAsOf'>,
): Pence | null {
  const repaid = (b.salaryRepayments ?? 0) + (b.directRepayments ?? 0);
  if (!b.balanceAsOf || repaid <= 0) return null;
  const asOf = b.balanceAsOf.slice(0, 7);
  // The tax year starts on 6 April; the April before (or of) the balance date.
  const year = Number(asOf.slice(0, 4)) - (asOf < `${asOf.slice(0, 4)}-04` ? 1 : 0);
  const months = monthDiff(`${year}-04`, asOf);
  return months > 0 ? Math.round(repaid / months) : null;
}
