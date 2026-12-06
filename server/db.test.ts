import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sampleData } from '../src/model/seed';
import { assignmentKey } from '../src/model/types';
import {
  addLoanReading,
  dailySnapshot,
  getSlcUsername,
  listLoanReadings,
  loadBudget,
  migrate,
  MIGRATIONS,
  openDb,
  saveBudget,
  setSlcUsername,
  VersionConflict,
} from './db';

describe('budget database', () => {
  it('starts empty', () => {
    expect(loadBudget(openDb(':memory:'))).toEqual({ version: 0, data: null });
  });

  it('round-trips a budget exactly', () => {
    const db = openDb(':memory:');
    const data = sampleData('2026-01');
    data.assignments[assignmentKey('2026-03', data.categories[0].id)] = 999_99;
    data.rules[0].endMonth = '2027-01';
    data.rules[1] = { ...data.rules[1], frequency: 'every-n-months', interval: 3 };
    data.rules[2] = {
      ...data.rules[2],
      frequency: 'paye',
      salary: { grossAnnual: 40_000_00, pensionPercent: 5, employerPensionPercent: 3, studentLoanPlan2: true },
    };
    data.confirmed[assignmentKey('2026-03', data.categories[2].id)] = true;
    const emergency = data.categories.find((c) => c.kind === 'saving')!;
    emergency.isa = { type: 'cash', paidBeforePlan: 1_234_00 };
    data.notes[assignmentKey('2026-03', data.categories[0].id)] = 'Rent went up: new tenancy';
    data.categories.find((c) => c.kind === 'saving' && c !== emergency)!.isa = { type: 'stocks' };
    expect(data.categories.some((c) => c.estimate && c.splitShare === 50)).toBe(true);
    expect(saveBudget(db, data, 0)).toBe(1);
    expect(loadBudget(db)).toEqual({ version: 1, data });
  });

  it('rejects a save based on a stale version and keeps the newer data', () => {
    const db = openDb(':memory:');
    const first = sampleData('2026-01');
    saveBudget(db, first, 0);
    const second = { ...first, groups: first.groups.map((g) => ({ ...g, name: `${g.name}!` })) };
    saveBudget(db, second, 1);
    expect(() => saveBudget(db, first, 1)).toThrow(VersionConflict);
    expect(loadBudget(db).data?.groups[0].name).toBe(`${first.groups[0].name}!`);
    expect(loadBudget(db).version).toBe(2);
  });

  it('keeps student loan readings and the username apart from the budget', () => {
    const db = openDb(':memory:');
    const earlier = { fetchedAt: '2026-11-01T09:00:00.000Z', balance: 45_100_00, interestRate: null, taxYear: null, salaryRepayments: null, directRepayments: null, interestAdded: null, balanceAsOf: null, crn: null, planType: null };
    const later = { fetchedAt: '2026-12-06T10:00:00.000Z', balance: 45_000_00, interestRate: 4.1, taxYear: '2026-27', salaryRepayments: 1_234_00, directRepayments: 0, interestAdded: 2_345_67, balanceAsOf: '2026-12-05', crn: '11111111111', planType: 'Plan 2' };
    addLoanReading(db, earlier);
    addLoanReading(db, later);
    expect(listLoanReadings(db)).toEqual([earlier, later]);
    // The same figures again only move the last reading's time forward.
    addLoanReading(db, { ...later, fetchedAt: '2026-12-07T08:00:00.000Z' });
    expect(listLoanReadings(db)).toEqual([earlier, { ...later, fetchedAt: '2026-12-07T08:00:00.000Z' }]);
    setSlcUsername(db, 'me@example.com');
    saveBudget(db, sampleData('2026-01'), 0);
    expect(getSlcUsername(db)).toBe('me@example.com');
    expect(listLoanReadings(db)).toHaveLength(2);
    setSlcUsername(db, null);
    expect(getSlcUsername(db)).toBeNull();
  });

  it('keeps the year of readings saved before it was renamed to the tax year', () => {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    for (const m of MIGRATIONS.slice(0, 7)) db.exec(m);
    db.exec('PRAGMA user_version = 7');
    db.exec(`INSERT INTO loan_balances (fetched_at, balance, academic_year) VALUES ('2026-12-06T10:00:00.000Z', 100, '2026-27')`);
    migrate(db);
    expect(listLoanReadings(db)[0]).toMatchObject({ balance: 100, taxYear: '2026-27' });
  });

  it('runs migrations only once', () => {
    const db = openDb(':memory:');
    migrate(db);
    migrate(db);
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(8);
  });

  it('keeps existing data when upgrading from the first schema', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budget-migrate-'));
    const path = join(dir, 'old.db');
    // Build a version-1 database by hand, as the previous release would have left it.
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const old = new DatabaseSync(path);
    old.exec(MIGRATIONS[0]);
    old.exec(`INSERT INTO groups VALUES ('g', 'Bills', 0);
      INSERT INTO categories VALUES ('rent', 'g', 'Rent', 'expense', 0, NULL);
      INSERT INTO rules VALUES ('r1', 'rent', 110000, 'monthly', NULL, '2026-12', NULL);`);
    old.exec('PRAGMA user_version = 1');
    old.close();
    const db = openDb(path);
    expect(db.prepare('SELECT id, amount, salary FROM rules').all()).toEqual([{ id: 'r1', amount: 110000, salary: null }]);
    expect(db.prepare('SELECT id, estimate, split_share FROM categories').all()).toEqual([
      { id: 'rent', estimate: 0, split_share: null },
    ]);
    db.prepare(`INSERT INTO rules (id, target_id, amount, frequency, start_month) VALUES ('r2', 'pay', 0, 'paye', '2026-12')`).run();
  });

  it('cascades category deletes to goals', () => {
    const db = openDb(':memory:');
    const data = sampleData('2026-01');
    saveBudget(db, data, 0);
    db.prepare('DELETE FROM categories WHERE id = ?').run(data.goals[0].categoryId);
    expect(loadBudget(db).data?.goals).toHaveLength(data.goals.length - 1);
  });

  it('takes one snapshot per day and prunes to the last 30', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budget-snap-'));
    const db = openDb(':memory:');
    saveBudget(db, sampleData('2026-01'), 0);
    expect(dailySnapshot(db, dir, new Date(2026, 0, 1))).not.toBeNull();
    expect(dailySnapshot(db, dir, new Date(2026, 0, 1))).toBeNull();
    for (let day = 2; day <= 35; day++) dailySnapshot(db, dir, new Date(2026, 0, day));
    const files = readdirSync(dir).sort();
    expect(files).toHaveLength(30);
    expect(files[files.length - 1]).toBe('budget-2026-02-04.db');
    expect(loadBudget(openDb(join(dir, files[0]))).data?.groups.length).toBe(4);
  });

  it('names snapshots by the local date', () => {
    const dir = mkdtempSync(join(tmpdir(), 'budget-snap-'));
    const db = openDb(':memory:');
    saveBudget(db, sampleData('2026-01'), 0);
    // Just after midnight local time, which in summer time is still the previous day in UTC.
    expect(dailySnapshot(db, dir, new Date(2026, 6, 10, 0, 30))).toMatch(/budget-2026-07-10\.db$/);
  });
});
