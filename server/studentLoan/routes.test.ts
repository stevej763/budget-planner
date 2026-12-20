import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app';
import { openDb } from '../db';
import { loggedIn, TEST_AUTH } from '../testing';
import { FAKE_LOGIN, fakeSlc, type FakeSlcOptions } from './fake';

const login = { ...FAKE_LOGIN };
const setup = async (opts: FakeSlcOptions = {}, db = openDb(':memory:')) => ({ db, app: await loggedIn(buildApp({ auth: TEST_AUTH, db, slc: fakeSlc(opts) }), db) });

describe('student loan API', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('logs in, reads the balance and keeps only the username', async () => {
    const { db, app } = await setup();
    const res = await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      username: FAKE_LOGIN.username,
      unlocked: true,
      history: [{ fetchedAt: '2026-12-06T10:00:00.000Z', balance: 45_678_90, balanceAsOf: '2026-12-05', taxYear: '2026-27', crn: '11111111111' }],
    });
    // Nothing that goes to disk, or back to the browser, holds the password or secret answer.
    const everything = JSON.stringify([
      (await app.inject({ method: 'GET', url: '/api/student-loan' })).json(),
      db.prepare('SELECT * FROM meta').all(),
      db.prepare('SELECT * FROM loan_balances').all(),
    ]);
    expect(everything).not.toContain(FAKE_LOGIN.password);
    expect(everything).not.toContain(FAKE_LOGIN.secretAnswer);
  });

  it('forgets the password when the app restarts', async () => {
    const { db, app } = await setup();
    await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    const restarted = await loggedIn(buildApp({ auth: TEST_AUTH, db, slc: fakeSlc() }), db);
    expect((await restarted.inject({ method: 'GET', url: '/api/student-loan' })).json()).toMatchObject({
      username: FAKE_LOGIN.username,
      unlocked: false,
    });
    const res = await restarted.inject({ method: 'POST', url: '/api/student-loan/refresh' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/Log in to Student Finance again/);
  });

  it('refreshes at most once a minute, keeping each new reading', async () => {
    const { app } = await setup({ balances: ['£45,678.90', '£45,500.00', '£45,500.00'] });
    await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    vi.setSystemTime(new Date('2026-12-06T10:00:30Z'));
    const tooSoon = await app.inject({ method: 'POST', url: '/api/student-loan/refresh' });
    expect(tooSoon.statusCode).toBe(429);
    expect(tooSoon.json().error).toBe('Wait 30 seconds before checking again.');
    vi.setSystemTime(new Date('2026-12-06T10:01:00Z'));
    const second = await app.inject({ method: 'POST', url: '/api/student-loan/refresh' });
    expect(second.json().history.map((h: { balance: number }) => h.balance)).toEqual([45_678_90, 45_500_00]);
    // An unchanged balance moves the last reading's time on rather than adding a repeat.
    vi.setSystemTime(new Date('2026-12-06T10:02:00Z'));
    const third = await app.inject({ method: 'POST', url: '/api/student-loan/refresh' });
    expect(third.json().history.map((h: { fetchedAt: string }) => h.fetchedAt)).toEqual([
      '2026-12-06T10:00:00.000Z',
      '2026-12-06T10:02:00.000Z',
    ]);
  });

  it('forgets a login Student Finance rejects', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: { ...login, password: 'wrong' } });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: expect.stringMatching(/username or password/), unlocked: false });
  });

  it('keeps the login when the problem is on Student Finance’s side, and says where it stopped', async () => {
    const { app } = await setup({ afterSecret: '<h1>Enter the code we texted you</h1>' });
    const res = await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: expect.stringMatching(/doesn’t recognise/), unlocked: true });
    expect(res.json().steps).toContain('POST logon.test/welcome/secured/login-secret-answer -> 200');
    expect(JSON.stringify(res.json())).not.toMatch(/correct horse|"blue"/);
  });

  it('checks the login fields', async () => {
    const { app } = await setup();
    for (const payload of [{}, { ...login, password: '' }, { ...login, secretAnswer: 'x'.repeat(201) }, { ...login, username: 5 }]) {
      expect((await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload })).statusCode).toBe(400);
    }
  });

  it('forgets the password, or the whole login, on request', async () => {
    const { app } = await setup();
    await app.inject({ method: 'PUT', url: '/api/student-loan/login', payload: login });
    const forgot = await app.inject({ method: 'DELETE', url: '/api/student-loan/login' });
    expect(forgot.json()).toMatchObject({ username: FAKE_LOGIN.username, unlocked: false, history: [{}] });
    const removed = await app.inject({ method: 'DELETE', url: '/api/student-loan/login?all=1' });
    expect(removed.json()).toMatchObject({ username: null, unlocked: false, history: [{}] });
  });
});
