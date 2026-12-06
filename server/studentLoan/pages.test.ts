import { describe, expect, it } from 'vitest';
import { balancePage, loginPage, secretPage } from './fake';
import { Page, parseUkDate, readBalancePage } from './pages';

const at = (html: string, url = 'https://logon.test/welcome/secured/login?_locale=en_GB') => new Page(url, html);

describe('Page', () => {
  it('tells the sign-in pages apart', () => {
    expect(at(loginPage()).kind).toBe('login');
    expect(at(loginPage('The details you entered are incorrect.')).kind).toBe('login');
    expect(at(secretPage()).kind).toBe('secret-answer');
    expect(at(balancePage()).kind).toBe('balance');
    expect(at('<h1>Enter the code we sent you</h1><input name="code">').kind).toBe('other');
  });

  it('reads the real login form: hidden fields only, posting to its relative address', () => {
    expect(at(loginPage()).form('password')).toEqual({
      action: 'https://logon.test/welcome/secured/login',
      hidden: { _csrf: 'csrf-token-1', lt: 'LT-1-test', execution: 'e1s1', _eventId: 'submit' },
    });
    expect(at('<p>nothing</p>').form('password')).toBeNull();
  });

  it('logs only host, path and parameter names', () => {
    expect(at('', 'https://logon.test/welcome/secured/login;jsessionid=abc?_locale=en_GB&state=secret').where).toBe(
      'logon.test/welcome/secured/login?_locale&state',
    );
  });
});

describe('readBalancePage', () => {
  it('reads the real balance page', () => {
    expect(readBalancePage(at(balancePage('£10,000.00')))).toEqual({
      balance: 10_000_00,
      balanceAsOf: '2026-12-05',
      interestRate: 4.1,
      taxYear: '2026-27',
      salaryRepayments: 1_234_56,
      directRepayments: 0,
      interestAdded: 345_67,
      crn: '11111111111',
      planType: 'Plan 2',
    });
  });

  it('reads a balance on the same line as its label', () => {
    expect(readBalancePage(at('<p id="balanceId_1">Your balance is £1,050 today</p>')).balance).toBe(1_050_00);
  });

  it('falls back to the analytics tag for the CRN', () => {
    expect(readBalancePage(at('<script id="orsGAScriptId" crn="22222222222"></script><p id="balanceId_1">£1</p>')).crn).toBe(
      '22222222222',
    );
  });

  it('needs the balance, but nothing else', () => {
    expect(readBalancePage(at('<p id="balanceId_1">£10.50</p>'))).toEqual({
      balance: 10_50,
      balanceAsOf: null,
      interestRate: null,
      taxYear: null,
      salaryRepayments: null,
      directRepayments: null,
      interestAdded: null,
      crn: null,
      planType: null,
    });
    expect(() => readBalancePage(at('<p id="balanceId_1">Not available</p>'))).toThrow(/couldn’t find the balance/);
    expect(() => readBalancePage(at('<html></html>'))).toThrow(expect.objectContaining({ kind: 'parse' }));
  });
});

describe('parseUkDate', () => {
  it('reads "as of" dates', () => {
    expect(parseUkDate('as of 5 December 2026')).toBe('2026-12-05');
    expect(parseUkDate('as of 15 april 2027')).toBe('2027-04-15');
    expect(parseUkDate('as of Smarch 2026')).toBeNull();
    expect(parseUkDate(null)).toBeNull();
  });
});
