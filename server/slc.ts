import { parse, type HTMLElement } from 'node-html-parser';
import { parseMoney } from '../src/model/money';
import type { Pence } from '../src/model/types';

/**
 * A small client for the Student Loans Company (SLC) website, which has no public API. It logs in the way a
 * browser does and reads the account summary page. Adapted from github.com/JackMadeley/uk-student-finance-api
 * (MIT), with TLS checks left on and every step checked. If SLC changes its pages this will need updating.
 */

export const SLC_URLS = {
  login: 'https://logon.slc.co.uk/welcome/secured/login',
  summary: 'https://www.manage-student-loan-balance.service.gov.uk/ors/account-overview/secured/summary',
};

export type SlcUrls = typeof SLC_URLS;

export interface SlcLogin {
  username: string;
  password: string;
  secretAnswer: string;
}

export interface LoanSummary {
  balance: Pence;
  /** Percent, e.g. 6.5 for 6.5%. */
  interestRate: number | null;
  /** As SLC labels it, e.g. "2026/27". */
  academicYear: string | null;
  salaryRepayments: Pence | null;
  directRepayments: Pence | null;
  interestAdded: Pence | null;
}

export type SlcErrorKind = 'credentials' | 'secret-answer' | 'unrecognised' | 'parse' | 'network' | 'unavailable';

/** A failure with a message that is safe to show and log: it never contains login details. */
export class SlcError extends Error {
  constructor(
    message: string,
    readonly kind: SlcErrorKind,
  ) {
    super(message);
  }
}

const UNRECOGNISED = new SlcError(
  'Student Finance showed a page this app doesn’t recognise, such as an extra security check. Log in on the Student Finance website to check your account.',
  'unrecognised',
);

// ---- Page parsing (pure, unit-tested) ----

type PageKind = 'login' | 'secret-answer' | 'summary' | 'other';

export function pageKind(html: string): PageKind {
  const root = parse(html);
  if (root.querySelector('#balanceId_1')) return 'summary';
  if (root.querySelector('input[name=secretAnswer]')) return 'secret-answer';
  if (root.querySelector('input[name=password]')) return 'login';
  return 'other';
}

/** The hidden inputs of the form containing `field` (CSRF token and login-flow values), and where it posts to. */
export function readForm(html: string, field: string): { action: string | null; hidden: Record<string, string> } | null {
  const root = parse(html);
  const input = root.querySelector(`input[name=${field}]`);
  if (!input) return null;
  let form: HTMLElement | null = input.parentNode;
  while (form && form.tagName !== 'FORM') form = form.parentNode;
  const scope = form ?? root;
  const hidden: Record<string, string> = {};
  for (const el of scope.querySelectorAll('input[type=hidden]')) {
    const name = el.getAttribute('name');
    if (name) hidden[name] = el.getAttribute('value') ?? '';
  }
  return { action: form?.getAttribute('action') || null, hidden };
}

const textOf = (root: HTMLElement, id: string) => root.querySelector(`#${id}`)?.text.replace(/\s+/g, ' ').trim() ?? null;

function amountIn(text: string | null): Pence | null {
  const match = text?.match(/-?£\s*-?[\d,]+(?:\.\d{1,2})?/);
  return match ? parseMoney(match[0]) : null;
}

export function parseSummary(html: string): LoanSummary {
  const root = parse(html);
  const balance = amountIn(textOf(root, 'balanceId_1'));
  if (balance === null) {
    throw new SlcError('Logged in, but couldn’t find the balance. The Student Finance page may have changed.', 'parse');
  }
  const rate = textOf(root, 'interestAsOfDateId-1')?.match(/(\d+(?:\.\d+)?)\s*%/);
  const year = textOf(root, 'academicYearSummaryId-1')?.replace(/summary/i, '').trim();
  return {
    balance,
    interestRate: rate ? Number(rate[1]) : null,
    academicYear: year || null,
    salaryRepayments: amountIn(textOf(root, 'salaryRepaymentAmountId-1')),
    directRepayments: amountIn(textOf(root, 'directRepaymentAmountId-1')),
    interestAdded: amountIn(textOf(root, 'interestAddedAmountId-1')),
  };
}

// ---- HTTP with a cookie jar ----

interface Cookie {
  name: string;
  value: string;
  domain: string;
  /** Host-only cookies (no Domain attribute) go back only to the exact host that set them. */
  hostOnly: boolean;
}

export class CookieJar {
  private cookies: Cookie[] = [];

  store(url: string, setCookies: string[]) {
    const host = new URL(url).hostname;
    for (const header of setCookies) {
      const [pair, ...attrs] = header.split(';');
      const eq = pair.indexOf('=');
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      let domain = host;
      let hostOnly = true;
      let expired = value === '';
      for (const attr of attrs) {
        const [k, v = ''] = attr.split('=').map((s) => s.trim());
        const key = k.toLowerCase();
        if (key === 'domain' && v) {
          const d = v.replace(/^\./, '').toLowerCase();
          // Ignore a Domain that doesn't cover the host that set it.
          if (host === d || host.endsWith(`.${d}`)) {
            domain = d;
            hostOnly = false;
          }
        } else if (key === 'max-age' && Number(v) <= 0) expired = true;
        else if (key === 'expires' && Date.parse(v) < Date.now()) expired = true;
      }
      this.cookies = this.cookies.filter((c) => !(c.name === name && c.domain === domain));
      if (!expired) this.cookies.push({ name, value, domain, hostOnly });
    }
  }

  header(url: string): string {
    const host = new URL(url).hostname;
    return this.cookies
      .filter((c) => (c.hostOnly ? host === c.domain : host === c.domain || host.endsWith(`.${c.domain}`)))
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  }
}

const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 10;

interface Page {
  url: string;
  html: string;
}

async function request(
  fetchImpl: typeof fetch,
  jar: CookieJar,
  url: string,
  method: 'GET' | 'POST',
  form?: Record<string, string>,
): Promise<Page> {
  let body: string | undefined = form ? new URLSearchParams(form).toString() : method === 'POST' ? '' : undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' };
    const cookie = jar.header(url);
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    let res: Response;
    try {
      res = await fetchImpl(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new SlcError('Couldn’t reach Student Finance. Check your internet connection and try again.', 'network');
    }
    jar.store(url, res.headers.getSetCookie());
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url).toString();
      // 307/308 repeat the request as it was; the others become a GET.
      if (res.status !== 307 && res.status !== 308) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }
    if (!res.ok) {
      throw new SlcError(`Student Finance returned an error (HTTP ${res.status}). Try again later.`, 'unavailable');
    }
    return { url, html: await res.text() };
  }
  throw UNRECOGNISED;
}

export interface SlcOptions {
  urls?: SlcUrls;
  fetchImpl?: typeof fetch;
}

/** Logs in to Student Finance and reads the loan summary. Throws SlcError with a message safe to show. */
export async function fetchStudentLoan(login: SlcLogin, { urls = SLC_URLS, fetchImpl = fetch }: SlcOptions = {}): Promise<LoanSummary> {
  const jar = new CookieJar();

  // 1. The login page carries the CSRF token and login-flow values.
  const start = await request(fetchImpl, jar, urls.login, 'GET');
  const loginForm = readForm(start.html, 'password');
  if (!loginForm) throw UNRECOGNISED;

  // 2. Username and password.
  const afterLogin = await request(fetchImpl, jar, new URL(loginForm.action ?? start.url, start.url).toString(), 'POST', {
    ...loginForm.hidden,
    userId: login.username,
    password: login.password,
    'continue-button': '',
  });
  const afterLoginKind = pageKind(afterLogin.html);
  if (afterLoginKind === 'login') {
    throw new SlcError('Student Finance didn’t accept the username or password. Check them and try again.', 'credentials');
  }

  // 3. The secret answer (skipped if SLC goes straight to the account).
  let summaryHtml: string | null = afterLoginKind === 'summary' ? afterLogin.html : null;
  if (afterLoginKind === 'secret-answer') {
    const secretForm = readForm(afterLogin.html, 'secretAnswer')!;
    const afterSecret = await request(
      fetchImpl,
      jar,
      new URL(secretForm.action ?? afterLogin.url, afterLogin.url).toString(),
      'POST',
      { _csrf: loginForm.hidden._csrf ?? '', ...secretForm.hidden, secretAnswer: login.secretAnswer, 'continue-button': '' },
    );
    const kind = pageKind(afterSecret.html);
    if (kind === 'secret-answer') {
      throw new SlcError('Student Finance didn’t accept the secret answer. Check it and try again.', 'secret-answer');
    }
    if (kind === 'login') throw UNRECOGNISED;
    if (kind === 'summary') summaryHtml = afterSecret.html;
  } else if (afterLoginKind !== 'summary') {
    throw UNRECOGNISED;
  }

  // 4. The account summary.
  if (!summaryHtml) {
    const summary = await request(fetchImpl, jar, urls.summary, 'POST');
    const kind = pageKind(summary.html);
    if (kind === 'login' || kind === 'secret-answer') throw UNRECOGNISED;
    summaryHtml = summary.html;
  }
  return parseSummary(summaryHtml);
}
