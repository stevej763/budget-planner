import type { BudgetData } from '../model/types';
import { validateBudget } from '../model/validate';

export interface Stored {
  version: number;
  data: BudgetData | null;
}

/** The server rejected a save because someone else saved first; `current` is what it holds now. */
export class SaveConflict extends Error {
  constructor(readonly current: Stored) {
    super('The budget was changed elsewhere.');
  }
}

export async function fetchBudget(): Promise<Stored> {
  const res = await fetch('/api/budget');
  if (!res.ok) throw new Error(`Loading failed (${res.status})`);
  return res.json();
}

/** The server refused a save as invalid (a 4xx other than 409); sending the same data again won't help. */
export class SaveRejected extends Error {}

/** Saves the whole budget and returns the new version. Throws SaveConflict on 409 and SaveRejected on other 4xx. */
export async function putBudget(data: BudgetData, baseVersion: number): Promise<number> {
  const res = await fetch('/api/budget', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseVersion, data }),
  });
  if (res.status === 409) throw new SaveConflict(await res.json());
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message = body.error ?? `Saving failed (${res.status})`;
    throw res.status >= 400 && res.status < 500 ? new SaveRejected(message) : new Error(message);
  }
  return (await res.json()).version;
}

const EXPORT_FORMAT = 'budget-planner';
const EXPORT_VERSION = 1;

export function exportJson(data: BudgetData): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date().toISOString(), data }, null, 2);
}

/** Parses an exported backup, throwing a readable error if it isn't one. */
export function parseImport(text: string): BudgetData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file isn’t valid JSON.');
  }
  const file = parsed as { format?: string; data?: unknown };
  if (file?.format !== EXPORT_FORMAT || !file.data) throw new Error('That file isn’t a Budget Planner backup.');
  try {
    return validateBudget(file.data);
  } catch (err) {
    throw new Error(`The backup is damaged: ${(err as Error).message}`);
  }
}

export interface Prefs {
  tutorialDone: boolean;
}

export async function fetchPrefs(): Promise<Prefs> {
  const res = await fetch('/api/prefs');
  if (!res.ok) throw new Error(`Loading preferences failed (${res.status})`);
  return res.json();
}

export async function savePrefs(patch: Prefs): Promise<void> {
  await fetch('/api/prefs', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}
