import type { LoanSummary } from '../../src/model/studentLoan';
import { Browser, type BrowserOptions } from './browser';
import { SlcError, unrecognised } from './errors';
import { readBalancePage } from './pages';

/**
 * Reads the student loan balance from the Student Loans Company (SLC) website, which has no API, by signing in
 * as a browser would. Started from github.com/JackMadeley/uk-student-finance-api (MIT); the flow below is the
 * one the live site used in December 2026 (fake.ts replays it for tests):
 *
 * 1. GET the login page. It bounces through www.student-finance.service.gov.uk to set cookies, then serves a
 *    form with a CSRF token and login-flow fields.
 * 2. POST username and password. Redirects to the secret answer form.
 * 3. POST the secret answer. Signs in to SLC's Okta, then lands on the account site
 *    (account.student-finance.service.gov.uk), which isn't needed.
 * 4. GET the balance page with idp=2. The balance site signs in through Okta on its own: around 11 redirects.
 */

export const SLC_URLS = {
  login: 'https://logon.slc.co.uk/welcome/secured/login',
  // idp=2 picks the Okta sign-in, as the site's own links do.
  balance: 'https://www.manage-student-loan-balance.service.gov.uk/ors/account-overview/secured/summary?locale=en&idp=2',
};

export interface SlcLogin {
  username: string;
  password: string;
  secretAnswer: string;
}

export interface ClientOptions extends BrowserOptions {
  /** Where the login and balance pages are; tests point these at the fake. */
  urls?: typeof SLC_URLS;
}

/** Signs in and reads the balance. Throws SlcError, whose message is safe to show and whose trace is safe to log. */
export async function fetchStudentLoan(login: SlcLogin, { urls = SLC_URLS, ...options }: ClientOptions = {}): Promise<LoanSummary> {
  const browser = new Browser(options);
  try {
    const loginPage = await browser.get(urls.login);
    const loginForm = loginPage.form('password');
    if (!loginForm) throw unrecognised(`no login form at ${loginPage.where}`);

    const afterPassword = await browser.submit(loginForm, {
      userId: login.username,
      password: login.password,
      'continue-button': '',
    });
    if (afterPassword.kind === 'login') {
      throw new SlcError('Student Finance didn’t accept the username or password. Check them and try again.', 'credentials');
    }
    const secretForm = afterPassword.form('secretAnswer');
    if (!secretForm) throw unrecognised(`no secret answer form after the password, at ${afterPassword.where}`);

    const afterSecret = await browser.submit(secretForm, {
      // The original library sent the login page's CSRF token here; the form's own, if it has one, wins.
      _csrf: secretForm.hidden._csrf ?? loginForm.hidden._csrf ?? '',
      secretAnswer: login.secretAnswer,
      'continue-button': '',
    });
    if (afterSecret.kind === 'secret-answer') {
      throw new SlcError('Student Finance didn’t accept the secret answer. Check it and try again.', 'secret-answer');
    }
    if (afterSecret.kind === 'login') throw unrecognised(`back at the login form after the secret answer, at ${afterSecret.where}`);

    const balancePage = await browser.get(urls.balance);
    if (balancePage.kind === 'login' || balancePage.kind === 'secret-answer') {
      throw unrecognised(`asked to log in again for the balance, at ${balancePage.where}`);
    }
    return readBalancePage(balancePage);
  } catch (err) {
    if (err instanceof SlcError) err.trace = browser.trace;
    throw err;
  }
}
