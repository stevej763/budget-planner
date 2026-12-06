import { parse, type HTMLElement } from 'node-html-parser';
import { parseMoney } from '../../src/model/money';
import type { LoanSummary } from '../../src/model/studentLoan';
import type { Pence } from '../../src/model/types';
import { describeUrl, SlcError } from './errors';

/** The pages of the Student Finance sign-in the client tells apart. */
export type PageKind = 'login' | 'secret-answer' | 'balance' | 'other';

/** A form to submit: where it posts and the hidden fields (CSRF token, login-flow state) it carries. */
export interface Form {
  action: string;
  hidden: Record<string, string>;
}

/** An HTML page that was fetched, parsed once. */
export class Page {
  readonly root: HTMLElement;

  constructor(
    /** The address it was served from, after redirects. */
    readonly url: string,
    html: string,
  ) {
    this.root = parse(html);
  }

  get kind(): PageKind {
    if (this.root.querySelector('#balanceId_1')) return 'balance';
    if (this.root.querySelector('input[name=secretAnswer]')) return 'secret-answer';
    if (this.root.querySelector('input[name=password]')) return 'login';
    return 'other';
  }

  /** As it's safe to log. */
  get where(): string {
    return describeUrl(this.url);
  }

  /** The form containing the input named `field`, or null if there isn't one. */
  form(field: string): Form | null {
    const input = this.root.querySelector(`input[name=${field}]`);
    if (!input) return null;
    let form: HTMLElement | null = input.parentNode;
    while (form && form.tagName !== 'FORM') form = form.parentNode;
    const hidden: Record<string, string> = {};
    for (const el of (form ?? this.root).querySelectorAll('input[type=hidden]')) {
      const name = el.getAttribute('name');
      if (name) hidden[name] = el.getAttribute('value') ?? '';
    }
    // The real forms post to relative addresses ("login"), resolved against the page.
    return { action: new URL(form?.getAttribute('action') || this.url, this.url).toString(), hidden };
  }
}

// ---- The "Your balance" page ----

const textOf = (root: HTMLElement, id: string) => root.querySelector(`#${id}`)?.text.replace(/\s+/g, ' ').trim() ?? null;

/** The first amount in some text, e.g. "-£1,234.56" → -123456. */
function amountIn(text: string | null): Pence | null {
  const match = text?.match(/-?£\s*-?[\d,]+(?:\.\d{1,2})?/);
  return match ? parseMoney(match[0]) : null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** "as of 5 December 2026" → "2026-12-05". */
export function parseUkDate(text: string | null): string | null {
  const m = text?.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  if (!m || !month) return null;
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** The value beside the "CRN:" label in Customer details, or failing that the analytics tag's `crn` attribute. */
function readCrn(root: HTMLElement): string | null {
  for (const dt of root.querySelectorAll('dt')) {
    if (/^\s*CRN:?\s*$/i.test(dt.text)) {
      const value = dt.nextElementSibling?.text.trim();
      if (value) return value;
    }
  }
  return root.querySelector('#orsGAScriptId')?.getAttribute('crn')?.trim() || null;
}

/**
 * Reads the "Your balance" page (manage-student-loan-balance.service.gov.uk/ors/account-overview/secured/summary).
 * See fixtures/summary.html for the markup. Only the balance is required; anything else missing comes back null.
 */
export function readBalancePage(page: Page): LoanSummary {
  const { root } = page;
  const balance = amountIn(textOf(root, 'balanceId_1'));
  if (balance === null) {
    throw new SlcError(
      'Logged in, but couldn’t find the balance. The Student Finance page may have changed.',
      'parse',
      `no balance at ${page.where}`,
    );
  }
  const rate = textOf(root, 'interestAsOfDateId-1')?.match(/(\d+(?:\.\d+)?)\s*%/);
  // Labelled "academic year" in SLC's markup, but the figures run from 6 April: it's the tax year.
  const year = textOf(root, 'academicYearSummaryId-1')?.replace(/summary/i, '').trim();
  // Repayments are shown as "-£1,234.56"; they're kept as positive amounts repaid.
  const repaid = (id: string) => {
    const v = amountIn(textOf(root, id));
    return v === null ? null : Math.abs(v);
  };
  // The plan name is tucked into the balance line: <span id="plantype-name-undergraduatePlan2"> Plan 2 </span>.
  const plan = root.querySelector('#balanceId_1 [id^=plantype-name-]')?.text.replace(/\s+/g, ' ').trim();
  return {
    balance,
    balanceAsOf: parseUkDate(textOf(root, 'asOfBalanceDateId-1')),
    interestRate: rate ? Number(rate[1]) : null,
    taxYear: year || null,
    salaryRepayments: repaid('salaryRepaymentAmountId-1'),
    directRepayments: repaid('directRepaymentAmountId-1'),
    interestAdded: amountIn(textOf(root, 'interestAddedAmountId-1')),
    crn: readCrn(root),
    planType: plan || null,
  };
}
