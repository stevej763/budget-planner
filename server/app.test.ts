import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleData } from '../src/model/seed';
import { buildApp } from './app';
import { openDb } from './db';
import { FAKE_LOGIN, fakeSlc, type FakeSlcOptions } from './slcFake';

const setup = () => buildApp({ db: openDb(':memory:') });

describe('budget API', () => {
  it('saves and loads a budget', async () => {
    const app = setup();
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).json()).toEqual({ version: 0, data: null });
    const data = sampleData('2026-01');
    const put = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ version: 1 });
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).json()).toEqual({ version: 1, data });
  });

  it('keeps the chosen grid layout', async () => {
    const app = setup();
    const data = sampleData('2026-01');
    data.settings.layout = 'compare';
    await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).json().data.settings.layout).toBe('compare');
    data.settings.layout = 'sideways' as never;
    const bad = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 1, data } });
    expect(bad.statusCode).toBe(400);
  });

  it('returns 409 with the current budget on a stale save', async () => {
    const app = setup();
    const data = sampleData('2026-01');
    await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    const stale = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({ version: 1, data });
  });

  it('rejects malformed budgets with a readable error', async () => {
    const app = setup();
    const data = sampleData('2026-01');
    data.rules[0].amount = 12.5;
    const res = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('rules[0].amount must be whole pence.');
    const noVersion = await app.inject({ method: 'PUT', url: '/api/budget', payload: { data } });
    expect(noVersion.statusCode).toBe(400);
  });

  it('rejects a currency that can’t be formatted', async () => {
    const app = setup();
    const data = sampleData('2026-01');
    data.settings.currency = 'pounds';
    const res = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/currency/);
  });

  it('rejects an income source that shares an id with a category', async () => {
    const app = setup();
    const data = sampleData('2026-01');
    data.incomeSources[0].id = data.categories[0].id;
    const res = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/both a category and an income source/);
  });

  it('drops rules that end before they start', async () => {
    const app = setup();
    const data = sampleData('2026-01');
    const bad = { ...data.rules[0], id: 'backwards', startMonth: '2027-06', endMonth: '2027-01' };
    data.rules.push(bad);
    await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    const saved = (await app.inject({ method: 'GET', url: '/api/budget' })).json().data;
    expect(saved.rules.map((r: { id: string }) => r.id)).not.toContain('backwards');
    expect(saved.rules).toHaveLength(data.rules.length - 1);
  });

  it('rejects a salary with an unreadable tax code', async () => {
    const app = setup();
    const data = sampleData('2026-01');
    data.rules[0] = {
      ...data.rules[0],
      frequency: 'paye',
      salary: { grossAnnual: 40_000_00, pensionPercent: 5, employerPensionPercent: 3, studentLoanPlan2: false, taxCode: 'S1257L' },
    };
    const res = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/Scottish/);
    data.rules[0].salary!.taxCode = '1100L';
    expect((await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } })).statusCode).toBe(200);
  });

  it('remembers whether the tutorial was finished', async () => {
    const app = setup();
    expect((await app.inject({ method: 'GET', url: '/api/prefs' })).json()).toEqual({ tutorialDone: false });
    const res = await app.inject({ method: 'PATCH', url: '/api/prefs', payload: { tutorialDone: true } });
    expect(res.json()).toEqual({ tutorialDone: true });
    expect((await app.inject({ method: 'GET', url: '/api/prefs' })).json()).toEqual({ tutorialDone: true });
    const bad = await app.inject({ method: 'PATCH', url: '/api/prefs', payload: { tutorialDone: 'yes' } });
    expect(bad.statusCode).toBe(400);
  });
});

describe('student loan API', () => {
  const login = { username: FAKE_LOGIN.username, password: FAKE_LOGIN.password, secretAnswer: FAKE_LOGIN.secretAnswer };
  const setupLoan = (opts: FakeSlcOptions = {}, db = openDb(':memory:')) => ({ db, app: buildApp({ db, slc: fakeSlc(opts) }) });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('logs in, reads the balance and keeps only the username', async () => {
    const { db, app } = setupLoan();
    const res = await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      username: FAKE_LOGIN.username,
      unlocked: true,
      history: [{ fetchedAt: '2026-12-06T10:00:00.000Z', balance: 45_678_90, interestRate: 6.2, academicYear: '2026/27' }],
    });
    const state = await app.inject({ method: 'GET', url: '/api/student-loan' });
    // Nothing that goes to disk, or back to the browser, holds the password or secret answer.
    const everything = JSON.stringify([
      state.json(),
      db.prepare('SELECT * FROM meta').all(),
      db.prepare('SELECT * FROM loan_balances').all(),
    ]);
    expect(everything).not.toContain(FAKE_LOGIN.password);
    expect(everything).not.toContain(FAKE_LOGIN.secretAnswer);
  });

  it('forgets the password when the app restarts', async () => {
    const { db, app } = setupLoan();
    await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    const restarted = buildApp({ db, slc: fakeSlc() });
    expect((await restarted.inject({ method: 'GET', url: '/api/student-loan' })).json()).toMatchObject({
      username: FAKE_LOGIN.username,
      unlocked: false,
    });
    const res = await restarted.inject({ method: 'POST', url: '/api/student-loan/refresh' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/password again/);
  });

  it('refreshes at most once a minute and keeps each reading', async () => {
    const { app } = setupLoan({ balances: ['£45,678.90', '£45,500.00'] });
    await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    vi.setSystemTime(new Date('2026-12-06T10:00:30Z'));
    const tooSoon = await app.inject({ method: 'POST', url: '/api/student-loan/refresh' });
    expect(tooSoon.statusCode).toBe(429);
    expect(tooSoon.json().error).toBe('Wait 30 seconds before checking again.');
    vi.setSystemTime(new Date('2026-12-06T10:01:00Z'));
    const res = await app.inject({ method: 'POST', url: '/api/student-loan/refresh' });
    expect(res.json().history.map((h: { balance: number }) => h.balance)).toEqual([45_678_90, 45_500_00]);
  });

  it('forgets a login Student Finance rejects', async () => {
    const { app } = setupLoan();
    const res = await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: { ...login, password: 'wrong' } });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: expect.stringMatching(/username or password/), unlocked: false });
  });

  it('keeps the login when the problem is on Student Finance’s side', async () => {
    const { app } = setupLoan({ afterSecret: '<h1>Enter the code we texted you</h1>' });
    const res = await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: expect.stringMatching(/doesn’t recognise/), unlocked: true });
  });

  it('checks the login fields', async () => {
    const { app } = setupLoan();
    for (const payload of [{}, { ...login, password: '' }, { ...login, secretAnswer: 'x'.repeat(201) }, { ...login, username: 5 }]) {
      expect((await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload })).statusCode).toBe(400);
    }
  });

  it('forgets the password, or the whole login, on request', async () => {
    const { app } = setupLoan();
    await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    const forgot = await app.inject({ method: 'DELETE', url: '/api/student-loan/login' });
    expect(forgot.json()).toMatchObject({ username: FAKE_LOGIN.username, unlocked: false, history: [{}] });
    const removed = await app.inject({ method: 'DELETE', url: '/api/student-loan/login?all=1' });
    expect(removed.json()).toMatchObject({ username: null, unlocked: false, history: [{}] });
  });
});
