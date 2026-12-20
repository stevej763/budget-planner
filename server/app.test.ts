import { describe, expect, it } from 'vitest';
import { sampleData } from '../src/model/seed';
import { buildApp } from './app';
import { openDb } from './db';
import { loggedIn, TEST_AUTH } from './testing';

const setup = () => {
  const db = openDb(':memory:');
  return loggedIn(buildApp({ auth: TEST_AUTH, db }), db);
};

describe('budget API', () => {
  it('saves and loads a budget', async () => {
    const app = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).json()).toEqual({ version: 0, data: null });
    const data = sampleData('2026-01');
    const put = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ version: 1 });
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).json()).toEqual({ version: 1, data });
  });

  it('keeps the chosen grid layout', async () => {
    const app = await setup();
    const data = sampleData('2026-01');
    data.settings.layout = 'compare';
    await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).json().data.settings.layout).toBe('compare');
    data.settings.layout = 'sideways' as never;
    const bad = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 1, data } });
    expect(bad.statusCode).toBe(400);
  });

  it('keeps the student loan repayment start year', async () => {
    const app = await setup();
    const data = sampleData('2026-01');
    data.settings.studentLoanFirstRepaymentYear = 2019;
    await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).json().data.settings.studentLoanFirstRepaymentYear).toBe(2019);
    for (const bad of [19, 2019.5, '2019']) {
      data.settings.studentLoanFirstRepaymentYear = bad as never;
      const res = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 1, data } });
      expect(res.statusCode).toBe(400);
    }
  });

  it('returns 409 with the current budget on a stale save', async () => {
    const app = await setup();
    const data = sampleData('2026-01');
    await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    const stale = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({ version: 1, data });
  });

  it('rejects malformed budgets with a readable error', async () => {
    const app = await setup();
    const data = sampleData('2026-01');
    data.rules[0].amount = 12.5;
    const res = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('rules[0].amount must be whole pence.');
    const noVersion = await app.inject({ method: 'PUT', url: '/api/budget', payload: { data } });
    expect(noVersion.statusCode).toBe(400);
  });

  it('rejects a currency that can’t be formatted', async () => {
    const app = await setup();
    const data = sampleData('2026-01');
    data.settings.currency = 'pounds';
    const res = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/currency/);
  });

  it('rejects an income source that shares an id with a category', async () => {
    const app = await setup();
    const data = sampleData('2026-01');
    data.incomeSources[0].id = data.categories[0].id;
    const res = await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/both a category and an income source/);
  });

  it('drops rules that end before they start', async () => {
    const app = await setup();
    const data = sampleData('2026-01');
    const bad = { ...data.rules[0], id: 'backwards', startMonth: '2027-06', endMonth: '2027-01' };
    data.rules.push(bad);
    await app.inject({ method: 'PUT', url: '/api/budget', payload: { baseVersion: 0, data } });
    const saved = (await app.inject({ method: 'GET', url: '/api/budget' })).json().data;
    expect(saved.rules.map((r: { id: string }) => r.id)).not.toContain('backwards');
    expect(saved.rules).toHaveLength(data.rules.length - 1);
  });

  it('rejects a salary with an unreadable tax code', async () => {
    const app = await setup();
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
    const app = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/prefs' })).json()).toEqual({ tutorialDone: false });
    const res = await app.inject({ method: 'PATCH', url: '/api/prefs', payload: { tutorialDone: true } });
    expect(res.json()).toEqual({ tutorialDone: true });
    expect((await app.inject({ method: 'GET', url: '/api/prefs' })).json()).toEqual({ tutorialDone: true });
    const bad = await app.inject({ method: 'PATCH', url: '/api/prefs', payload: { tutorialDone: 'yes' } });
    expect(bad.statusCode).toBe(400);
  });
});
