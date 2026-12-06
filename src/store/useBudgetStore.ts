import { create } from 'zustand';
import { fullValue, isEstimate } from '../model/calc';
import { addMonths, currentMonth, type Month } from '../model/months';
import {
  assignmentKey,
  type BudgetData,
  type Category,
  type CategoryKind,
  type Goal,
  type Pence,
  type RecurringRule,
  type SalaryDetails,
  type Settings,
} from '../model/types';

const HISTORY_LIMIT = 100;
const newId = () => crypto.randomUUID();

type Draft = (d: BudgetData) => void;

interface BudgetState {
  data: BudgetData;
  past: BudgetData[];
  future: BudgetData[];

  /** Applies a change as one undoable step. */
  mutate: (fn: Draft) => void;
  replaceData: (data: BudgetData) => void;
  undo: () => void;
  redo: () => void;

  /**
   * Sets a month's full amount (null = back to recurring). For an estimated category, entering an
   * amount for this month or earlier counts as confirming it.
   */
  setCell: (month: Month, targetId: string, value: Pence | null) => void;
  /** Confirms an estimated month, optionally with the actual full amount. */
  confirmCell: (month: Month, targetId: string, actual?: Pence) => void;
  unconfirmCell: (month: Month, targetId: string) => void;
  /** Sets or (with an empty string) removes a cell's note. */
  setNote: (month: Month, targetId: string, text: string) => void;
  fillRight: (month: Month, targetId: string, until: Month) => void;
  makeRecurring: (month: Month, targetId: string) => void;

  updateSettings: (patch: Partial<Settings>) => void;

  addGroup: (name: string) => void;
  renameGroup: (id: string, name: string) => void;
  removeGroup: (id: string) => void;
  moveGroup: (id: string, dir: -1 | 1) => void;

  addCategory: (groupId: string, name: string, kind: CategoryKind) => string;
  updateCategory: (id: string, patch: Partial<Omit<Category, 'id'>>) => void;
  removeCategory: (id: string) => void;
  moveCategory: (id: string, dir: -1 | 1) => void;

  addIncome: (name: string) => string;
  renameIncome: (id: string, name: string) => void;
  removeIncome: (id: string) => void;
  moveIncome: (id: string, dir: -1 | 1) => void;

  addRule: (rule: Omit<RecurringRule, 'id'>) => void;
  updateRule: (id: string, patch: Partial<Omit<RecurringRule, 'id'>>) => void;
  removeRule: (id: string) => void;

  /** Adds a PAYE salary to an income source (or a new one), optionally ending its other recurring amounts. */
  addSalary: (opts: {
    incomeId: string | null;
    newIncomeName: string;
    salary: SalaryDetails;
    startMonth: Month;
    replaceExisting: boolean;
  }) => void;

  addGoal: (goal: Omit<Goal, 'id'>) => void;
  updateGoal: (id: string, patch: Partial<Omit<Goal, 'id'>>) => void;
  removeGoal: (id: string) => void;
}

/** Swaps an item with its neighbour in `order` and renumbers the list. */
function reorder<T extends { id: string; order: number }>(items: T[], id: string, dir: -1 | 1) {
  const sorted = [...items].sort((a, b) => a.order - b.order);
  const i = sorted.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= sorted.length) return;
  [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
  sorted.forEach((x, n) => (x.order = n));
}

/** Removes every rule, override and goal pointing at a target. */
function purgeTarget(d: BudgetData, targetId: string) {
  d.rules = d.rules.filter((r) => r.targetId !== targetId);
  d.goals = d.goals.filter((g) => g.categoryId !== targetId);
  for (const key of Object.keys(d.assignments)) {
    if (key.endsWith(`|${targetId}`)) delete d.assignments[key];
  }
  for (const key of Object.keys(d.confirmed)) {
    if (key.endsWith(`|${targetId}`)) delete d.confirmed[key];
  }
  for (const key of Object.keys(d.notes)) {
    if (key.endsWith(`|${targetId}`)) delete d.notes[key];
  }
}

/** Stops a target's recurring amounts from `month` on: later rules are removed, running ones end the month before. */
function endRulesFrom(d: BudgetData, targetId: string, month: Month) {
  d.rules = d.rules.filter((r) => r.targetId !== targetId || r.startMonth < month);
  for (const r of d.rules) {
    if (r.targetId === targetId && (!r.endMonth || r.endMonth >= month)) r.endMonth = addMonths(month, -1);
  }
}

const nextOrder = (items: { order: number }[]) => items.reduce((max, x) => Math.max(max, x.order + 1), 0);

export const useBudgetStore = create<BudgetState>((set, get) => ({
  data: undefined as unknown as BudgetData, // set by hydrate() before the app renders
  past: [],
  future: [],

  mutate: (fn) => {
    const { data, past } = get();
    const next = structuredClone(data);
    fn(next);
    set({ data: next, past: [...past.slice(-(HISTORY_LIMIT - 1)), data], future: [] });
  },
  replaceData: (data) => set({ data, past: [], future: [] }),
  undo: () => {
    const { data, past, future } = get();
    if (!past.length) return;
    set({ data: past[past.length - 1], past: past.slice(0, -1), future: [data, ...future] });
  },
  redo: () => {
    const { data, past, future } = get();
    if (!future.length) return;
    set({ data: future[0], past: [...past, data], future: future.slice(1) });
  },

  setCell: (month, targetId, value) =>
    get().mutate((d) => {
      const key = assignmentKey(month, targetId);
      if (value === null) {
        delete d.assignments[key];
        delete d.confirmed[key];
      } else {
        d.assignments[key] = value;
        if (isEstimate(d, targetId) && month <= currentMonth()) d.confirmed[key] = true;
      }
    }),
  confirmCell: (month, targetId, actual) =>
    get().mutate((d) => {
      const key = assignmentKey(month, targetId);
      d.assignments[key] = actual ?? fullValue(d, month, targetId);
      d.confirmed[key] = true;
    }),
  unconfirmCell: (month, targetId) => get().mutate((d) => void delete d.confirmed[assignmentKey(month, targetId)]),
  setNote: (month, targetId, text) =>
    get().mutate((d) => {
      const key = assignmentKey(month, targetId);
      const trimmed = text.trim();
      if (trimmed) d.notes[key] = trimmed;
      else delete d.notes[key];
    }),
  fillRight: (month, targetId, until) =>
    get().mutate((d) => {
      const value = fullValue(d, month, targetId);
      for (let m = addMonths(month, 1); m <= until; m = addMonths(m, 1)) {
        d.assignments[assignmentKey(m, targetId)] = value;
      }
    }),
  makeRecurring: (month, targetId) =>
    get().mutate((d) => {
      // From `month` onwards this amount repeats monthly: end earlier rules, drop later overrides.
      const value = fullValue(d, month, targetId);
      endRulesFrom(d, targetId, month);
      for (const key of Object.keys(d.assignments)) {
        const [m, t] = key.split('|');
        if (t === targetId && m >= month) {
          delete d.assignments[key];
          delete d.confirmed[key];
        }
      }
      if (value !== 0) d.rules.push({ id: newId(), targetId, amount: value, frequency: 'monthly', startMonth: month });
    }),

  updateSettings: (patch) => get().mutate((d) => Object.assign(d.settings, patch)),

  addGroup: (name) => get().mutate((d) => void d.groups.push({ id: newId(), name, order: nextOrder(d.groups) })),
  renameGroup: (id, name) =>
    get().mutate((d) => {
      const g = d.groups.find((x) => x.id === id);
      if (g) g.name = name;
    }),
  removeGroup: (id) =>
    get().mutate((d) => {
      for (const c of d.categories.filter((c) => c.groupId === id)) purgeTarget(d, c.id);
      d.categories = d.categories.filter((c) => c.groupId !== id);
      d.groups = d.groups.filter((g) => g.id !== id);
    }),
  moveGroup: (id, dir) => get().mutate((d) => reorder(d.groups, id, dir)),

  addCategory: (groupId, name, kind) => {
    const id = newId();
    get().mutate((d) => {
      const siblings = d.categories.filter((c) => c.groupId === groupId);
      d.categories.push({ id, groupId, name, kind, order: nextOrder(siblings) });
    });
    return id;
  },
  updateCategory: (id, patch) =>
    get().mutate((d) => {
      const c = d.categories.find((x) => x.id === id);
      if (!c) return;
      if (patch.groupId && patch.groupId !== c.groupId) {
        c.order = nextOrder(d.categories.filter((x) => x.groupId === patch.groupId));
      }
      Object.assign(c, patch);
      if (c.kind === 'expense') {
        delete c.openingBalance;
        d.goals = d.goals.filter((g) => g.categoryId !== id);
      } else {
        // Savings aren't bills: they can't be split or estimated.
        delete c.splitShare;
        delete c.estimate;
      }
      if (c.splitShare === undefined) delete c.splitShare;
      if (c.isa === undefined) delete c.isa;
      if (!c.estimate) {
        delete c.estimate;
        for (const key of Object.keys(d.confirmed)) if (key.endsWith(`|${id}`)) delete d.confirmed[key];
      }
    }),
  removeCategory: (id) =>
    get().mutate((d) => {
      purgeTarget(d, id);
      d.categories = d.categories.filter((c) => c.id !== id);
    }),
  moveCategory: (id, dir) =>
    get().mutate((d) => {
      const c = d.categories.find((x) => x.id === id);
      if (c) reorder(d.categories.filter((x) => x.groupId === c.groupId), id, dir);
    }),

  addIncome: (name) => {
    const id = newId();
    get().mutate((d) => void d.incomeSources.push({ id, name, order: nextOrder(d.incomeSources) }));
    return id;
  },
  renameIncome: (id, name) =>
    get().mutate((d) => {
      const s = d.incomeSources.find((x) => x.id === id);
      if (s) s.name = name;
    }),
  removeIncome: (id) =>
    get().mutate((d) => {
      purgeTarget(d, id);
      d.incomeSources = d.incomeSources.filter((s) => s.id !== id);
    }),
  moveIncome: (id, dir) => get().mutate((d) => reorder(d.incomeSources, id, dir)),

  addRule: (rule) => get().mutate((d) => void d.rules.push({ ...rule, id: newId() })),
  updateRule: (id, patch) =>
    get().mutate((d) => {
      const r = d.rules.find((x) => x.id === id);
      if (!r) return;
      Object.assign(r, patch);
      // Keep the end on or after the start: moving the start past the end pushes the end along,
      // and an end picked before the start snaps to the start.
      if (r.endMonth && r.endMonth < r.startMonth) r.endMonth = r.startMonth;
    }),
  removeRule: (id) => get().mutate((d) => void (d.rules = d.rules.filter((r) => r.id !== id))),

  addSalary: ({ incomeId, newIncomeName, salary, startMonth, replaceExisting }) =>
    get().mutate((d) => {
      let targetId = incomeId;
      if (!targetId) {
        targetId = newId();
        d.incomeSources.push({ id: targetId, name: newIncomeName, order: nextOrder(d.incomeSources) });
      }
      if (replaceExisting) endRulesFrom(d, targetId, startMonth);
      d.rules.push({ id: newId(), targetId, amount: 0, frequency: 'paye', salary, startMonth });
    }),

  addGoal: (goal) => get().mutate((d) => void d.goals.push({ ...goal, id: newId() })),
  updateGoal: (id, patch) =>
    get().mutate((d) => {
      const g = d.goals.find((x) => x.id === id);
      if (g) Object.assign(g, patch);
    }),
  removeGoal: (id) => get().mutate((d) => void (d.goals = d.goals.filter((g) => g.id !== id))),
}));

export const useData = () => useBudgetStore((s) => s.data);
