import { describe, expect, it } from 'vitest';
import { CookieJar, fetchStudentLoan, pageKind, parseSummary, readForm, SlcError } from './slc';
import { FAKE_LOGIN, fakeSlc, loginPage, secretPage, summaryPage, type FakeSlcOptions } from './slcFake';

describe('Student Finance pages', () => {
  it('reads the summary', () => {
    expect(parseSummary(summaryPage())).toEqual({
      balance: 45_678_90,
      interestRate: 6.2,
      academicYear: '2026/27',
      salaryRepayments: 1_234_00,
      directRepayments: 0,
      interestAdded: 2_345_67,
    });
  });

  it('reads a balance written on the same line as its label', () => {
    expect(parseSummary('<p id="balanceId_1">Your balance is £1,050 today</p>').balance).toBe(1_050_00);
  });

  it('leaves out figures it can’t find, but needs the balance', () => {
    expect(parseSummary('<p id="balanceId_1">£10.50</p>')).toEqual({
      balance: 10_50,
      interestRate: null,
      academicYear: null,
      salaryRepayments: null,
      directRepayments: null,
      interestAdded: null,
    });
    expect(() => parseSummary('<p id="balanceId_1">Not available</p>')).toThrow(/couldn’t find the balance/);
    expect(() => parseSummary('<html></html>')).toThrow(SlcError);
  });

  it('tells the pages apart', () => {
    expect(pageKind(loginPage('Wrong details'))).toBe('login');
    expect(pageKind(secretPage())).toBe('secret-answer');
    expect(pageKind(summaryPage())).toBe('summary');
    expect(pageKind('<h1>Enter the code we sent you</h1><input name="code">')).toBe('other');
  });

  it('collects the hidden form fields and where the form posts', () => {
    expect(readForm(loginPage(), 'password')).toEqual({
      action: '/welcome/secured/login',
      hidden: { _csrf: 'csrf-1', lt: 'LT-1', execution: 'e1s1', _eventId: 'submit' },
    });
    expect(readForm('<p>nothing</p>', 'password')).toBeNull();
  });
});

describe('cookie jar', () => {
  it('sends host cookies to their host and domain cookies to subdomains', () => {
    const jar = new CookieJar();
    jar.store('https://logon.example.com/a', ['A=1; Path=/', 'B=2; Domain=.example.com']);
    expect(jar.header('https://logon.example.com/')).toBe('A=1; B=2');
    expect(jar.header('https://www.example.com/')).toBe('B=2');
    expect(jar.header('https://other.test/')).toBe('');
  });

  it('replaces and expires cookies, and ignores a Domain the host can’t set', () => {
    const jar = new CookieJar();
    jar.store('https://a.example.com/', ['A=1', 'C=3; Domain=evil.test']);
    jar.store('https://a.example.com/', ['A=2']);
    expect(jar.header('https://a.example.com/')).toBe('C=3; A=2');
    jar.store('https://a.example.com/', ['A=; Max-Age=0', 'C=3; Expires=Thu, 01 Jan 1970 00:00:00 GMT']);
    expect(jar.header('https://a.example.com/')).toBe('');
  });
});

describe('fetchStudentLoan', () => {
  const run = (login = FAKE_LOGIN, opts: FakeSlcOptions = {}) => fetchStudentLoan(login, fakeSlc(opts));

  it('logs in through every step and reads the balance', async () => {
    const log: FakeSlcOptions['log'] = [];
    const summary = await run(FAKE_LOGIN, { log });
    expect(summary.balance).toBe(45_678_90);
    expect(log.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET https://logon.test/welcome/secured/login',
      'POST https://logon.test/welcome/secured/login',
      'GET https://logon.test/welcome/secured/secret',
      'POST https://logon.test/welcome/secured/secret',
      'GET https://balance.test/ors/login?ticket=ST-1',
      'GET https://balance.test/ors/home',
      'POST https://balance.test/ors/account-overview/secured/summary',
    ]);
    // The balance site's cookie goes to the balance site only.
    expect(log[6].cookie).toBe('ORS=b1');
  });

  it('says when the password is wrong', async () => {
    await expect(run({ ...FAKE_LOGIN, password: 'nope' })).rejects.toMatchObject({ kind: 'credentials' });
  });

  it('says when the secret answer is wrong', async () => {
    await expect(run({ ...FAKE_LOGIN, secretAnswer: 'red' })).rejects.toMatchObject({ kind: 'secret-answer' });
  });

  it('stops at a page it doesn’t recognise, such as a security code', async () => {
    const err = await run(FAKE_LOGIN, { afterSecret: '<h1>Enter the code we texted you</h1>' }).catch((e) => e);
    expect(err).toBeInstanceOf(SlcError);
    expect(err.message).toMatch(/doesn’t recognise/);
  });

  it('never puts login details in its error messages', async () => {
    for (const login of [
      { ...FAKE_LOGIN, password: 'pw-SECRET' },
      { ...FAKE_LOGIN, secretAnswer: 'ans-SECRET' },
    ]) {
      const err = await run(login).catch((e) => e);
      expect(err.message).not.toMatch(/SECRET|student@example/);
    }
  });

  it('reports a site it can’t reach', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(fetchStudentLoan(FAKE_LOGIN, { ...fakeSlc(), fetchImpl })).rejects.toMatchObject({ kind: 'network' });
  });
});
