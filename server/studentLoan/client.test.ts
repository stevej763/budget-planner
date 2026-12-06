import { describe, expect, it } from 'vitest';
import { fetchStudentLoan } from './client';
import { SlcError } from './errors';
import { FAKE_LOGIN, fakeSlc, type FakeSlcOptions } from './fake';

const run = (login = FAKE_LOGIN, opts: FakeSlcOptions = {}) => fetchStudentLoan(login, fakeSlc(opts));
const failure = (login = FAKE_LOGIN, opts: FakeSlcOptions = {}) =>
  run(login, opts).then(
    () => {
      throw new Error('expected it to fail');
    },
    (err: SlcError) => err,
  );

describe('fetchStudentLoan', () => {
  it('signs in the way the live site does and reads the balance', async () => {
    const log: FakeSlcOptions['log'] = [];
    const summary = await run(FAKE_LOGIN, { log });
    expect(summary).toMatchObject({ balance: 45_678_90, balanceAsOf: '2026-12-05', crn: '11111111111', planType: 'Plan 2' });
    // The same hops as the live site's log from December 2026.
    expect(log.map((r) => `${r.method} ${new URL(r.url).host}${new URL(r.url).pathname}`)).toEqual([
      'GET logon.test/welcome/secured/login',
      'GET funnel.test/customer/funnel/',
      'GET funnel.test/customer/funnel/login',
      'GET logon.test/welcome/secured/login',
      'GET logon.test/welcome/secured/login',
      'POST logon.test/welcome/secured/login',
      'GET logon.test/welcome/secured/login-secret-answer',
      'POST logon.test/welcome/secured/login-secret-answer',
      'GET okta.test/oauth2/default/v1/authorize',
      'GET funnel.test/customer/funnel/login/oauth/code',
      'GET funnel.test/customer/funnel/',
      'GET account.test/apex/funnelsslanding',
      'GET account.test/login',
      'GET account.test/saml/authn-request.jsp',
      // The balance site signs in on its own: 11 redirects, more than the 10 the client first allowed.
      'GET balance.test/ors/account-overview/secured/summary',
      'GET balance.test/ors/account-overview/secured/summary',
      'GET balance.test/ors/account-overview/secured/summary',
      'GET balance.test/ors/account-overview/unsecured/login',
      'GET balance.test/ors/account-overview/unsecured/login',
      'GET logon.test/welcome/secured/login',
      'GET logon.test/welcome/secured/login',
      'GET okta.test/oauth2/default/v1/authorize',
      'GET balance.test/ors/account-overview/login/oauth2/code/okta',
      'GET balance.test/ors/account-overview/secured/summary',
      'GET balance.test/ors/account-overview/secured/summary',
      'GET balance.test/ors/account-overview/secured/summary',
    ]);
    // The balance site's session cookie survives the old one on /ors being expired, and goes only there.
    expect(log.at(-1)!.cookie).toBe('ORS=b1');
  });

  it('posts the login form with its hidden fields', async () => {
    const log: FakeSlcOptions['log'] = [];
    await run(FAKE_LOGIN, { log });
    const posts = log.filter((r) => r.method === 'POST').map((r) => Object.fromEntries(new URLSearchParams(r.body)));
    expect(posts).toEqual([
      { _csrf: 'csrf-token-1', lt: 'LT-1-test', execution: 'e1s1', _eventId: 'submit', userId: FAKE_LOGIN.username, password: FAKE_LOGIN.password, 'continue-button': '' },
      { _csrf: 'csrf-token-2', secretAnswer: FAKE_LOGIN.secretAnswer, 'continue-button': '' },
    ]);
  });

  it('says when the password is wrong', async () => {
    expect(await failure({ ...FAKE_LOGIN, password: 'nope' })).toMatchObject({ kind: 'credentials' });
  });

  it('says when the secret answer is wrong', async () => {
    expect(await failure({ ...FAKE_LOGIN, secretAnswer: 'red' })).toMatchObject({ kind: 'secret-answer' });
  });

  it('stops at a page it doesn’t recognise, such as a security code', async () => {
    const err = await failure(FAKE_LOGIN, { afterSecret: '<h1>Enter the code we texted you</h1>' });
    expect(err).toMatchObject({ kind: 'unrecognised', message: expect.stringMatching(/doesn’t recognise/) });
    // It carried on to the balance site, which sent it back to log in.
    expect(err.detail).toBe('asked to log in again for the balance, at logon.test/welcome/secured/login?_locale');
  });

  it('stops a redirect loop on the balance page', async () => {
    const err = await failure(FAKE_LOGIN, { balanceLoop: true });
    expect(err).toMatchObject({ kind: 'unrecognised', detail: 'more than 20 redirects' });
    expect(err.trace).toContain('GET balance.test/ors/account-overview/secured/summary?locale&idp -> 302');
  });

  it('never puts login details or token values in what it reports', async () => {
    const errors = [
      await failure({ ...FAKE_LOGIN, password: 'pw-SECRET' }),
      await failure({ ...FAKE_LOGIN, secretAnswer: 'ans-SECRET' }),
      await failure(FAKE_LOGIN, { afterSecret: '<h1>Code</h1>' }),
      await failure(FAKE_LOGIN, { balanceLoop: true }),
    ];
    for (const err of errors) {
      expect(err.trace.length).toBeGreaterThan(0);
      expect(JSON.stringify([err.message, err.detail, err.trace])).not.toMatch(
        /SECRET|correct horse|blue|student@example|csrf-token|LT-1|code=|state=|ticket|jsessionid/,
      );
    }
  });
});
