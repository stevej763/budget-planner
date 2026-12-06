import { readFileSync } from 'node:fs';
import type { ClientOptions } from './client';

/**
 * A stand-in for the Student Finance website, for tests and local browser checks; nothing here reaches the real
 * site. It replays the sign-in the live site used in December 2026, hop for hop (see client.ts), on .test hosts:
 *
 *   logon.test    logon.slc.co.uk                          login and secret answer forms
 *   funnel.test   www.student-finance.service.gov.uk       bounced through before and after login
 *   okta.test     slc-ext.okta.com                         single sign-on
 *   account.test  account.student-finance.service.gov.uk   where login lands (not needed)
 *   balance.test  www.manage-student-loan-balance…         the balance page, with its own Okta sign-in
 *
 * Login and balance pages are the real markup (fixtures/), with made-up details.
 */

export const FAKE_LOGIN = { username: 'student@example.com', password: 'correct horse', secretAnswer: 'blue' };

export const FAKE_URLS = {
  login: 'https://logon.test/welcome/secured/login',
  balance: 'https://balance.test/ors/account-overview/secured/summary?locale=en&idp=2',
};

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const LOGIN_PAGE = fixture('login.html');
const BALANCE_PAGE = fixture('summary.html');

export const loginPage = (error = '') => (error ? LOGIN_PAGE.replace('<form', `<p class="error">${error}</p><form`) : LOGIN_PAGE);

export const secretPage = (error = '') => `<!doctype html><html><body>
${error ? `<p class="error">${error}</p>` : ''}
<form action="login-secret-answer" method="POST">
  <input type="hidden" name="_csrf" value="csrf-token-2"/>
  <input type="password" name="secretAnswer">
  <button name="continue-button">Continue</button>
</form></body></html>`;

/** The real balance page with `balance` in place of its £10,000.00. */
export const balancePage = (balance = '£45,678.90') => BALANCE_PAGE.replace('£10,000.00', balance);

/** The account site's SAML hand-off, which a browser would auto-submit with JavaScript. */
const SAML_PAGE = `<!doctype html><html><body onload="document.forms[0].submit()">
<form method="post" action="https://okta.test/sso/saml"><input type="hidden" name="SAMLRequest" value="x"></form>
</body></html>`;

export interface FakeSlcOptions {
  /** A page the secret answer leads to instead of signing in, e.g. a security code step. */
  afterSecret?: string;
  /** The balance page keeps redirecting to itself after sign-in. */
  balanceLoop?: boolean;
  /** The balance shown by each successive balance request. */
  balances?: string[];
  /** Every request seen, for assertions. Includes form bodies, so keep it to tests. */
  log?: { method: string; url: string; cookie: string; body: string }[];
}

export function fakeSlc({ afterSecret, balanceLoop = false, balances = ['£45,678.90'], log = [] }: FakeSlcOptions = {}): ClientOptions {
  let balanceViews = 0;

  const respond = (status: number, { location, cookies = [], html }: { location?: string; cookies?: string[]; html?: string }) => {
    const headers = new Headers();
    if (location) headers.set('Location', location);
    if (html) headers.set('Content-Type', 'text/html');
    for (const c of cookies) headers.append('Set-Cookie', c);
    return new Response(html ?? null, { status, headers });
  };
  const redirect = (location: string, cookies?: string[]) => respond(302, { location, cookies });
  const page = (html: string, cookies?: string[]) => respond(200, { html, cookies });

  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const cookie = new Headers(init.headers).get('cookie') ?? '';
    const body = typeof init.body === 'string' ? init.body : '';
    log.push({ method, url: url.toString(), cookie, body });
    const has = (c: string) => cookie.split('; ').includes(c);
    const q = url.searchParams;
    const form = new URLSearchParams(body);

    switch (`${method} ${url.host}${url.pathname}`) {
      // ---- Login (logon.test) ----
      case 'GET logon.test/welcome/secured/login':
        if (q.get('svc') === 'ors') {
          // The balance site asking who's signed in: two hops on to Okta, or back to the login form.
          if (!has('CASTGC=t1')) return redirect('/welcome/secured/login?_locale=en_GB');
          return q.has('gateway') ? redirect('https://okta.test/oauth2/default/v1/authorize?client_id=ors&state=s2') : redirect('/welcome/secured/login?svc=ors&gateway=true');
        }
        if (q.get('svc') === 'cp') return redirect('/welcome/secured/login?_locale=en_GB', ['JSESSIONID=l1; Path=/welcome; Secure; HttpOnly']);
        if (q.has('_locale') && has('JSESSIONID=l1')) return page(loginPage());
        return redirect('https://funnel.test/customer/funnel/?_locale=en_GB');

      case 'POST logon.test/welcome/secured/login': {
        const tokensOk = form.get('_csrf') === 'csrf-token-1' && form.get('lt') === 'LT-1-test' && form.get('execution') === 'e1s1' && form.get('_eventId') === 'submit';
        if (!has('JSESSIONID=l1') || !tokensOk) return page(loginPage('Your session has expired.'));
        if (form.get('userId') !== FAKE_LOGIN.username || form.get('password') !== FAKE_LOGIN.password) {
          return page(loginPage('The details you entered are incorrect.'));
        }
        return redirect('/welcome/secured/login-secret-answer', ['STEP=secret; Path=/welcome/secured']);
      }

      case 'GET logon.test/welcome/secured/login-secret-answer':
        return has('STEP=secret') ? page(secretPage()) : redirect('/welcome/secured/login');

      case 'POST logon.test/welcome/secured/login-secret-answer':
        if (form.get('_csrf') !== 'csrf-token-2') return page(loginPage('Your session has expired.'));
        if (form.get('secretAnswer') !== FAKE_LOGIN.secretAnswer) return page(secretPage('That answer is incorrect.'));
        if (afterSecret) return page(afterSecret);
        return redirect('https://okta.test/oauth2/default/v1/authorize?client_id=funnel&state=s1&login=ok', ['CASTGC=t1; Path=/welcome; Secure']);

      // ---- Single sign-on (okta.test) ----
      case 'GET okta.test/oauth2/default/v1/authorize': {
        const signedIn = has('sid=o1') || q.get('login') === 'ok';
        const cookies = q.get('login') === 'ok' ? ['sid=o1; Path=/; Secure; HttpOnly'] : [];
        if (!signedIn) return redirect('https://logon.test/welcome/secured/login?_locale=en_GB');
        return q.get('client_id') === 'ors'
          ? redirect('https://balance.test/ors/account-overview/login/oauth2/code/okta?code=c2&state=s2', cookies)
          : redirect('https://funnel.test/customer/funnel/login/oauth/code?code=c1&state=s1', cookies);
      }

      // ---- The funnel and account sites, bounced through ----
      case 'GET funnel.test/customer/funnel/':
        return has('FUNNEL=auth') ? redirect('https://account.test/apex/funnelsslanding') : redirect('/customer/funnel/login');
      case 'GET funnel.test/customer/funnel/login':
        return redirect('https://logon.test/welcome/secured/login?svc=cp&state=s0&redirectUrl=x');
      case 'GET funnel.test/customer/funnel/login/oauth/code':
        return redirect('/customer/funnel/', ['FUNNEL=auth; Path=/customer']);
      case 'GET account.test/apex/funnelsslanding':
        return redirect('/login');
      case 'GET account.test/login':
        return redirect('/saml/authn-request.jsp');
      case 'GET account.test/saml/authn-request.jsp':
        return page(SAML_PAGE);

      // ---- The balance site (balance.test) ----
      case 'GET balance.test/ors/account-overview/secured/summary': {
        const signedIn = has('ORS=b1');
        if (q.has('idp')) return redirect('/ors/account-overview/secured/summary?locale=en');
        if (!signedIn) {
          if (q.has('locale')) return redirect('/ors/account-overview/secured/summary');
          return redirect('/ors/account-overview/unsecured/login', ['ORS=anon; Path=/ors']);
        }
        if (!q.has('locale') || balanceLoop) return redirect('/ors/account-overview/secured/summary?locale=en&idp=2');
        const balance = balances[Math.min(balanceViews++, balances.length - 1)];
        return page(balancePage(balance));
      }
      case 'GET balance.test/ors/account-overview/unsecured/login':
        return q.has('idp') ? redirect('https://logon.test/welcome/secured/login?svc=ors') : redirect('/ors/account-overview/unsecured/login?idp=2');
      case 'GET balance.test/ors/account-overview/login/oauth2/code/okta':
        // Signs in with a new session cookie on a narrower path, expiring the anonymous one on /ors.
        return redirect('/ors/account-overview/secured/summary', [
          'ORS=b1; Domain=balance.test; Path=/ors/account-overview; Secure; HttpOnly',
          'ORS=; Max-Age=0; Path=/ors',
        ]);

      default:
        return new Response('Not found', { status: 404 });
    }
  }) as typeof fetch;

  return { urls: FAKE_URLS, fetchImpl };
}
