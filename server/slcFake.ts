import type { SlcOptions } from './slc';

/**
 * A stand-in for the Student Finance website, for tests and local browser checks; nothing here reaches the real
 * site. It mimics the real flow: a login form with CSRF and login-flow fields, a secret answer form, a ticket
 * redirect to the balance site that sets its own session cookie, and a summary page.
 */

export const FAKE_LOGIN = { username: 'student@example.com', password: 'correct horse', secretAnswer: 'blue' };

export const FAKE_URLS = {
  login: 'https://logon.test/welcome/secured/login',
  summary: 'https://balance.test/ors/account-overview/secured/summary',
};

export const loginPage = (error = '') => `<!doctype html><html><body>
${error ? `<p class="error">${error}</p>` : ''}
<form method="post" action="/welcome/secured/login">
  <input type="hidden" name="_csrf" value="csrf-1">
  <input type="hidden" name="lt" value="LT-1">
  <input type="hidden" name="execution" value="e1s1">
  <input type="hidden" name="_eventId" value="submit">
  <input name="userId"><input type="password" name="password">
  <button name="continue-button">Continue</button>
</form></body></html>`;

export const secretPage = (error = '') => `<!doctype html><html><body>
${error ? `<p class="error">${error}</p>` : ''}
<form method="post" action="/welcome/secured/secret">
  <input type="hidden" name="_csrf" value="csrf-1">
  <input type="password" name="secretAnswer">
  <button name="continue-button">Continue</button>
</form></body></html>`;

export const summaryPage = (balance = '£45,678.90') => `<!doctype html><html><body>
<h2 id="academicYearSummaryId-1">2026/27 summary</h2>
<p id="balanceId_1">
  Balance
  ${balance}
</p>
<p id="interestAsOfDateId-1">
  Interest rate as of 1 September 2026
  6.2%
</p>
<table><tr><td id="salaryRepaymentAmountId-1">£1,234.00</td>
<td id="directRepaymentAmountId-1">£0.00</td>
<td id="interestAddedAmountId-1">£2,345.67</td></tr></table>
</body></html>`;

export interface FakeSlcOptions {
  /** What the secret answer step leads to instead of the balance, e.g. a 2FA page. */
  afterSecret?: string;
  /** The balance shown on each successive summary request. */
  balances?: string[];
  /** Every request seen, for assertions (bodies included, so keep this to tests). */
  log?: { method: string; url: string; cookie: string; body: string }[];
}

export function fakeSlc({ afterSecret, balances = ['£45,678.90'], log = [] }: FakeSlcOptions = {}): SlcOptions {
  let summaries = 0;
  const html = (body: string, cookies: string[] = []) => {
    const headers = new Headers({ 'Content-Type': 'text/html' });
    for (const c of cookies) headers.append('Set-Cookie', c);
    return new Response(body, { status: 200, headers });
  };
  const redirect = (location: string, cookies: string[] = []) => {
    const headers = new Headers({ Location: location });
    for (const c of cookies) headers.append('Set-Cookie', c);
    return new Response(null, { status: 302, headers });
  };

  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    const cookie = headers.get('cookie') ?? '';
    const body = typeof init.body === 'string' ? init.body : '';
    log.push({ method, url: url.toString(), cookie, body });
    const form = new URLSearchParams(body);
    const key = `${method} ${url.host}${url.pathname}`;

    switch (key) {
      case 'GET logon.test/welcome/secured/login':
        return html(loginPage(), ['SESSION=s1; Path=/; Secure; HttpOnly']);
      case 'POST logon.test/welcome/secured/login': {
        const tokensOk = form.get('_csrf') === 'csrf-1' && form.get('lt') === 'LT-1' && form.get('execution') === 'e1s1';
        if (!cookie.includes('SESSION=s1') || !tokensOk) return html(loginPage('Your session expired.'));
        if (form.get('userId') !== FAKE_LOGIN.username || form.get('password') !== FAKE_LOGIN.password) {
          return html(loginPage('The details you entered are incorrect.'));
        }
        return redirect('/welcome/secured/secret', ['STEP=2; Path=/']);
      }
      case 'GET logon.test/welcome/secured/secret':
        return cookie.includes('STEP=2') ? html(secretPage()) : redirect('/welcome/secured/login');
      case 'POST logon.test/welcome/secured/secret':
        if (form.get('secretAnswer') !== FAKE_LOGIN.secretAnswer) return html(secretPage('That answer is incorrect.'));
        if (afterSecret) return html(afterSecret);
        return redirect('https://balance.test/ors/login?ticket=ST-1');
      case 'GET balance.test/ors/login':
        // The balance site sets its own session, scoped to its domain, then shows a landing page.
        return url.searchParams.get('ticket') === 'ST-1'
          ? redirect('/ors/home', ['ORS=b1; Domain=balance.test; Path=/ors; Secure'])
          : redirect(FAKE_URLS.login);
      case 'GET balance.test/ors/home':
        return html('<html><body><h1>Your account</h1></body></html>');
      case 'POST balance.test/ors/account-overview/secured/summary': {
        if (!cookie.includes('ORS=b1')) return redirect(FAKE_URLS.login);
        const balance = balances[Math.min(summaries, balances.length - 1)];
        summaries++;
        return html(summaryPage(balance));
      }
      default:
        return new Response('Not found', { status: 404 });
    }
  }) as typeof fetch;

  return { urls: FAKE_URLS, fetchImpl };
}
