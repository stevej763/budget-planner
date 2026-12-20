import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { LoanReading } from '../src/model/studentLoan';
import type { BudgetData, Category, Frequency, IsaType, RecurringRule } from '../src/model/types';

// Loaded via require because Vite (used by Vitest) doesn't yet recognise the newer `node:sqlite` builtin.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export type Db = DatabaseSyncType;

// Each entry upgrades the schema by one version; PRAGMA user_version records how many have run.
export const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL
  );
  CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('expense', 'saving')),
    sort_order INTEGER NOT NULL,
    opening_balance INTEGER
  );
  CREATE TABLE income_sources (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL
  );
  CREATE TABLE rules (
    id TEXT PRIMARY KEY,
    target_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'every-n-months', 'yearly', 'weekly')),
    interval INTEGER,
    start_month TEXT NOT NULL,
    end_month TEXT
  );
  CREATE TABLE assignments (
    month TEXT NOT NULL,
    target_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    PRIMARY KEY (month, target_id)
  );
  CREATE TABLE goals (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    target_amount INTEGER NOT NULL,
    target_month TEXT NOT NULL
  );
  `,
  // 2: PAYE salaries. SQLite can't change a CHECK constraint in place, so the rules table is rebuilt.
  `
  CREATE TABLE rules_new (
    id TEXT PRIMARY KEY,
    target_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'every-n-months', 'yearly', 'weekly', 'paye')),
    interval INTEGER,
    salary TEXT,
    start_month TEXT NOT NULL,
    end_month TEXT
  );
  INSERT INTO rules_new (id, target_id, amount, frequency, interval, start_month, end_month)
    SELECT id, target_id, amount, frequency, interval, start_month, end_month FROM rules ORDER BY rowid;
  DROP TABLE rules;
  ALTER TABLE rules_new RENAME TO rules;
  `,
  // 3: estimated and split bills.
  `
  ALTER TABLE categories ADD COLUMN estimate INTEGER NOT NULL DEFAULT 0 CHECK (estimate IN (0, 1));
  ALTER TABLE categories ADD COLUMN split_share REAL CHECK (split_share BETWEEN 0 AND 100);
  CREATE TABLE confirmations (
    month TEXT NOT NULL,
    target_id TEXT NOT NULL,
    PRIMARY KEY (month, target_id)
  );
  `,
  // 4: ISA allowance tracking.
  `
  ALTER TABLE categories ADD COLUMN isa_type TEXT CHECK (isa_type IN ('stocks', 'cash', 'lifetime', 'innovative'));
  ALTER TABLE categories ADD COLUMN isa_paid_before_plan INTEGER;
  `,
  // 5: notes on cells.
  `
  CREATE TABLE notes (
    month TEXT NOT NULL,
    target_id TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (month, target_id)
  );
  `,
  // 6: student loan balances read from Student Finance. Kept outside the budget document, so not undoable.
  `
  CREATE TABLE loan_balances (
    fetched_at TEXT PRIMARY KEY,
    balance INTEGER NOT NULL,
    interest_rate REAL,
    academic_year TEXT,
    salary_repayments INTEGER,
    direct_repayments INTEGER,
    interest_added INTEGER
  );
  `,
  // 7: more from the Student Finance balance page.
  `
  ALTER TABLE loan_balances ADD COLUMN balance_as_of TEXT;
  ALTER TABLE loan_balances ADD COLUMN crn TEXT;
  ALTER TABLE loan_balances ADD COLUMN plan_type TEXT;
  `,
  // 8: the year on the balance page is the tax year (from 6 April), not the academic year.
  `
  ALTER TABLE loan_balances RENAME COLUMN academic_year TO tax_year;
  `,
  // 9: login sessions (see auth.ts). Only a hash of each session token is stored.
  `
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  `,
];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

export function migrate(db: Db) {
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getMeta(db: Db, key: string): string | undefined {
  return (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

function setMeta(db: Db, key: string, value: string) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** App preferences that aren't part of the budget (and so aren't undoable), e.g. whether the tour was seen. */
export interface Prefs {
  tutorialDone: boolean;
}

const DEFAULT_PREFS: Prefs = { tutorialDone: false };

export function loadPrefs(db: Db): Prefs {
  const raw = getMeta(db, 'prefs');
  return { ...DEFAULT_PREFS, ...(raw ? JSON.parse(raw) : {}) };
}

export function savePrefs(db: Db, patch: Partial<Prefs>): Prefs {
  const next = { ...loadPrefs(db), ...patch };
  setMeta(db, 'prefs', JSON.stringify(next));
  return next;
}

// ---- Login (see auth.ts) ----

/** The app password as an encoded scrypt hash (see auth.ts), or null until one has been chosen. */
export function getPasswordHash(db: Db): string | null {
  return getMeta(db, 'passwordHash') ?? null;
}

export function setPasswordHash(db: Db, hash: string) {
  setMeta(db, 'passwordHash', hash);
}

/** Back to the first-start state, where APP_DEFAULT_PASSWORD signs in to choose a new password. */
export function clearPasswordHash(db: Db) {
  db.prepare("DELETE FROM meta WHERE key = 'passwordHash'").run();
}

export interface SessionRow {
  tokenHash: string;
  createdAt: string;
  lastSeen: string;
  expiresAt: string;
}

const SESSION_COLUMNS = 'token_hash AS tokenHash, created_at AS createdAt, last_seen AS lastSeen, expires_at AS expiresAt';

export function addSession(db: Db, s: SessionRow) {
  db.prepare('INSERT INTO sessions (token_hash, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?)').run(
    s.tokenHash,
    s.createdAt,
    s.lastSeen,
    s.expiresAt,
  );
}

export function getSession(db: Db, tokenHash: string): SessionRow | null {
  return (db.prepare(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE token_hash = ?`).get(tokenHash) as unknown as SessionRow) ?? null;
}

export function touchSession(db: Db, tokenHash: string, lastSeen: string, expiresAt: string) {
  db.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?').run(lastSeen, expiresAt, tokenHash);
}

export function deleteSession(db: Db, tokenHash: string) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

/** Ends every session except `keep` (if given). Returns how many were ended. */
export function deleteOtherSessions(db: Db, keep: string | null = null): number {
  return Number(db.prepare('DELETE FROM sessions WHERE token_hash IS NOT ?').run(keep).changes);
}

export function deleteExpiredSessions(db: Db, now: string) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
}

export function countSessions(db: Db): number {
  return (db.prepare('SELECT count(*) AS n FROM sessions').get() as { n: number }).n;
}

// ---- Student loan (see studentLoan/). Kept outside the budget document, so not undoable. ----

/** The Student Finance username. The password and secret answer are never stored (see studentLoan/routes.ts). */
export function getSlcUsername(db: Db): string | null {
  return getMeta(db, 'slcUsername') ?? null;
}

export function setSlcUsername(db: Db, username: string | null) {
  if (username === null) db.prepare("DELETE FROM meta WHERE key = 'slcUsername'").run();
  else setMeta(db, 'slcUsername', username);
}

const READING_COLUMNS = `fetched_at AS fetchedAt, balance, balance_as_of AS balanceAsOf, interest_rate AS interestRate,
  tax_year AS taxYear, salary_repayments AS salaryRepayments, direct_repayments AS directRepayments,
  interest_added AS interestAdded, crn, plan_type AS planType`;

const FIGURES = ['balance', 'balanceAsOf', 'interestRate', 'taxYear', 'salaryRepayments', 'directRepayments', 'interestAdded', 'crn', 'planType'] as const;

/**
 * Records a reading. Student Finance only updates the balance every so often, so when nothing has changed since
 * the last reading, that reading's time is moved forward instead of adding a repeat.
 */
export function addLoanReading(db: Db, r: LoanReading) {
  const latest = db.prepare(`SELECT ${READING_COLUMNS} FROM loan_balances ORDER BY fetched_at DESC LIMIT 1`).get() as
    | LoanReading
    | undefined;
  if (latest && FIGURES.every((k) => latest[k] === r[k])) {
    db.prepare('UPDATE loan_balances SET fetched_at = ? WHERE fetched_at = ?').run(r.fetchedAt, latest.fetchedAt);
    return;
  }
  db.prepare(
    `INSERT OR REPLACE INTO loan_balances
       (fetched_at, balance, balance_as_of, interest_rate, tax_year, salary_repayments, direct_repayments, interest_added, crn, plan_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(r.fetchedAt, ...FIGURES.map((k) => r[k]));
}

/** Every reading, oldest first. */
export function listLoanReadings(db: Db): LoanReading[] {
  return db.prepare(`SELECT ${READING_COLUMNS} FROM loan_balances ORDER BY fetched_at`).all() as unknown as LoanReading[];
}

export function getVersion(db: Db): number {
  return Number(getMeta(db, 'version') ?? 0);
}

type Row = Record<string, string | number | null>;
const all = (db: Db, sql: string) => db.prepare(sql).all() as Row[];

/** Reads the whole budget, or null if nothing has been saved yet. */
export function loadBudget(db: Db): { version: number; data: BudgetData | null } {
  const version = getVersion(db);
  const settings = getMeta(db, 'settings');
  if (!settings) return { version, data: null };

  const assignments: Record<string, number> = {};
  for (const a of all(db, 'SELECT month, target_id, amount FROM assignments ORDER BY month, target_id')) {
    assignments[`${a.month}|${a.target_id}`] = a.amount as number;
  }

  const confirmed: Record<string, true> = {};
  for (const c of all(db, 'SELECT month, target_id FROM confirmations ORDER BY month, target_id')) {
    confirmed[`${c.month}|${c.target_id}`] = true;
  }

  const notes: Record<string, string> = {};
  for (const n of all(db, 'SELECT month, target_id, text FROM notes ORDER BY month, target_id')) {
    notes[`${n.month}|${n.target_id}`] = n.text as string;
  }

  const data: BudgetData = {
    settings: JSON.parse(settings),
    groups: all(db, 'SELECT * FROM groups ORDER BY rowid').map((g) => ({
      id: g.id as string,
      name: g.name as string,
      order: g.sort_order as number,
    })),
    categories: all(db, 'SELECT * FROM categories ORDER BY rowid').map((c) => {
      const category: Category = {
        id: c.id as string,
        groupId: c.group_id as string,
        name: c.name as string,
        kind: c.kind as Category['kind'],
        order: c.sort_order as number,
      };
      if (c.opening_balance !== null) category.openingBalance = c.opening_balance as number;
      if (c.estimate) category.estimate = true;
      if (c.split_share !== null) category.splitShare = c.split_share as number;
      if (c.isa_type !== null) {
        category.isa = { type: c.isa_type as IsaType };
        if (c.isa_paid_before_plan !== null) category.isa.paidBeforePlan = c.isa_paid_before_plan as number;
      }
      return category;
    }),
    incomeSources: all(db, 'SELECT * FROM income_sources ORDER BY rowid').map((s) => ({
      id: s.id as string,
      name: s.name as string,
      order: s.sort_order as number,
    })),
    rules: all(db, 'SELECT * FROM rules ORDER BY rowid').map((r) => {
      const rule: RecurringRule = {
        id: r.id as string,
        targetId: r.target_id as string,
        amount: r.amount as number,
        frequency: r.frequency as Frequency,
        startMonth: r.start_month as string,
      };
      if (r.interval !== null) rule.interval = r.interval as number;
      if (r.salary !== null) rule.salary = JSON.parse(r.salary as string);
      if (r.end_month !== null) rule.endMonth = r.end_month as string;
      return rule;
    }),
    assignments,
    confirmed,
    notes,
    goals: all(db, 'SELECT * FROM goals ORDER BY rowid').map((g) => ({
      id: g.id as string,
      categoryId: g.category_id as string,
      name: g.name as string,
      targetAmount: g.target_amount as number,
      targetMonth: g.target_month as string,
    })),
  };
  return { version, data };
}

export class VersionConflict extends Error {
  constructor(readonly current: number) {
    super(`Budget changed since version was read (now ${current}).`);
  }
}

/** Replaces the stored budget in one transaction. Throws VersionConflict if `baseVersion` is stale. */
export function saveBudget(db: Db, data: BudgetData, baseVersion: number): number {
  return transaction(db, () => {
    const current = getVersion(db);
    if (baseVersion !== current) throw new VersionConflict(current);

    db.exec('DELETE FROM goals; DELETE FROM categories; DELETE FROM groups; DELETE FROM income_sources; DELETE FROM rules; DELETE FROM assignments; DELETE FROM confirmations; DELETE FROM notes;');

    const insertGroup = db.prepare('INSERT INTO groups (id, name, sort_order) VALUES (?, ?, ?)');
    for (const g of data.groups) insertGroup.run(g.id, g.name, g.order);

    const insertCategory = db.prepare(
      `INSERT INTO categories (id, group_id, name, kind, sort_order, opening_balance, estimate, split_share, isa_type, isa_paid_before_plan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const c of data.categories) {
      insertCategory.run(
        c.id,
        c.groupId,
        c.name,
        c.kind,
        c.order,
        c.openingBalance ?? null,
        c.estimate ? 1 : 0,
        c.splitShare ?? null,
        c.isa?.type ?? null,
        c.isa?.paidBeforePlan ?? null,
      );
    }

    const insertIncome = db.prepare('INSERT INTO income_sources (id, name, sort_order) VALUES (?, ?, ?)');
    for (const s of data.incomeSources) insertIncome.run(s.id, s.name, s.order);

    const insertRule = db.prepare(
      'INSERT INTO rules (id, target_id, amount, frequency, interval, salary, start_month, end_month) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const r of data.rules) {
      const salary = r.salary ? JSON.stringify(r.salary) : null;
      insertRule.run(r.id, r.targetId, r.amount, r.frequency, r.interval ?? null, salary, r.startMonth, r.endMonth ?? null);
    }

    const insertAssignment = db.prepare('INSERT INTO assignments (month, target_id, amount) VALUES (?, ?, ?)');
    for (const [key, amount] of Object.entries(data.assignments)) {
      const [month, targetId] = key.split('|');
      insertAssignment.run(month, targetId, amount);
    }

    const insertConfirmation = db.prepare('INSERT INTO confirmations (month, target_id) VALUES (?, ?)');
    for (const key of Object.keys(data.confirmed)) {
      const [month, targetId] = key.split('|');
      insertConfirmation.run(month, targetId);
    }

    const insertNote = db.prepare('INSERT INTO notes (month, target_id, text) VALUES (?, ?, ?)');
    for (const [key, text] of Object.entries(data.notes)) {
      const [month, targetId] = key.split('|');
      insertNote.run(month, targetId, text);
    }

    const insertGoal = db.prepare(
      'INSERT INTO goals (id, category_id, name, target_amount, target_month) VALUES (?, ?, ?, ?, ?)',
    );
    for (const g of data.goals) insertGoal.run(g.id, g.categoryId, g.name, g.targetAmount, g.targetMonth);

    setMeta(db, 'settings', JSON.stringify(data.settings));
    const version = current + 1;
    setMeta(db, 'version', String(version));
    return version;
  });
}

const KEEP_SNAPSHOTS = 30;

/** Writes data/backups/budget-YYYY-MM-DD.db once per day and prunes old ones. Returns the path if one was made. */
export function dailySnapshot(db: Db, dir: string, today = new Date()): string | null {
  // Name by the local date, not UTC, so a save just after midnight in summer time counts as the new day.
  const day = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const name = `budget-${day}.db`;
  mkdirSync(dir, { recursive: true });
  const existing = readdirSync(dir).filter((f) => /^budget-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  if (existing.includes(name)) return null;
  const path = join(dir, name);
  db.prepare('VACUUM INTO ?').run(path);
  for (const old of [...existing, name].sort().slice(0, -KEEP_SNAPSHOTS)) rmSync(join(dir, old));
  return path;
}
