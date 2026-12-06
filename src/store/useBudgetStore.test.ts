import { beforeEach, describe, expect, it } from 'vitest';
import { cellValue } from '../model/calc';
import { sampleData } from '../model/seed';
import { assignmentKey } from '../model/types';
import { useBudgetStore } from './useBudgetStore';

const state = () => useBudgetStore.getState();
const rent = () => state().data.categories.find((c) => c.name === 'Rent')!;

describe('budget store', () => {
  beforeEach(() => state().replaceData(sampleData('2026-01')));

  it('undoes and redoes a cell edit', () => {
    state().setCell('2026-02', rent().id, 900_00);
    expect(cellValue(state().data, '2026-02', rent().id)).toBe(900_00);
    state().undo();
    expect(cellValue(state().data, '2026-02', rent().id)).toBe(1100_00);
    state().redo();
    expect(cellValue(state().data, '2026-02', rent().id)).toBe(900_00);
  });

  it('keeps a rule’s end month on or after its start', () => {
    const id = state().data.rules[0].id;
    const rule = () => state().data.rules.find((r) => r.id === id)!;
    state().updateRule(id, { startMonth: '2027-01', endMonth: '2027-01' });
    state().updateRule(id, { startMonth: '2027-06' });
    expect(rule().endMonth).toBe('2027-06');
    state().updateRule(id, { endMonth: '2027-02' });
    expect(rule().endMonth).toBe('2027-06');
    state().updateRule(id, { endMonth: '2027-09' });
    expect(rule().endMonth).toBe('2027-09');
  });

  it('makes a typed amount repeat from that month on', () => {
    const id = rent().id;
    state().setCell('2026-05', id, 1200_00);
    state().setCell('2026-08', id, 50_00);
    state().makeRecurring('2026-05', id);
    const d = state().data;
    expect(cellValue(d, '2026-04', id)).toBe(1100_00);
    expect(cellValue(d, '2026-05', id)).toBe(1200_00);
    expect(cellValue(d, '2026-08', id)).toBe(1200_00);
    expect(cellValue(d, '2027-03', id)).toBe(1200_00);
    expect(assignmentKey('2026-08', id) in d.assignments).toBe(false);
  });

  it('copies a value to later months', () => {
    state().setCell('2026-03', rent().id, 1000_00);
    state().fillRight('2026-03', rent().id, '2026-06');
    expect(cellValue(state().data, '2026-06', rent().id)).toBe(1000_00);
    expect(cellValue(state().data, '2026-07', rent().id)).toBe(1100_00);
  });

  it('removes rules, overrides and goals with a deleted category', () => {
    const saving = state().data.categories.find((c) => c.kind === 'saving')!;
    state().setCell('2026-02', saving.id, 10_00);
    state().removeCategory(saving.id);
    const d = state().data;
    expect(d.rules.some((r) => r.targetId === saving.id)).toBe(false);
    expect(d.goals.some((g) => g.categoryId === saving.id)).toBe(false);
    expect(Object.keys(d.assignments).some((k) => k.endsWith(saving.id))).toBe(false);
  });

  it('reorders categories within their group', () => {
    const before = state().data.categories.filter((c) => c.groupId === rent().groupId).sort((a, b) => a.order - b.order);
    state().moveCategory(before[0].id, 1);
    const after = state().data.categories.filter((c) => c.groupId === rent().groupId).sort((a, b) => a.order - b.order);
    expect(after[0].id).toBe(before[1].id);
    expect(after[1].id).toBe(before[0].id);
  });

  it('confirms an estimate when the actual amount is typed for a past month', () => {
    const id = rent().id;
    state().updateCategory(id, { estimate: true });
    state().setCell('2026-02', id, 1150_00);
    expect(state().data.confirmed[assignmentKey('2026-02', id)]).toBe(true);
    // Future months stay estimates.
    state().setCell('2999-01', id, 1150_00);
    expect(state().data.confirmed[assignmentKey('2999-01', id)]).toBeUndefined();
    // Resetting to recurring drops the confirmation.
    state().setCell('2026-02', id, null);
    expect(state().data.confirmed[assignmentKey('2026-02', id)]).toBeUndefined();
  });

  it('confirms an estimate as-is or with an actual amount', () => {
    const id = rent().id;
    state().updateCategory(id, { estimate: true });
    state().confirmCell('2026-03', id);
    expect(cellValue(state().data, '2026-03', id)).toBe(1100_00);
    state().confirmCell('2026-04', id, 1099_00);
    expect(cellValue(state().data, '2026-04', id)).toBe(1099_00);
    state().unconfirmCell('2026-04', id);
    expect(state().data.confirmed[assignmentKey('2026-04', id)]).toBeUndefined();
    // Turning estimates off clears confirmations.
    state().updateCategory(id, { estimate: false });
    expect(Object.keys(state().data.confirmed)).toHaveLength(0);
  });

  it('copies the full amount of a split bill, not your share', () => {
    const id = rent().id;
    state().updateCategory(id, { splitShare: 50 });
    state().fillRight('2026-01', id, '2026-02');
    expect(state().data.assignments[assignmentKey('2026-02', id)]).toBe(1100_00);
    expect(cellValue(state().data, '2026-02', id)).toBe(550_00);
  });

  it('adds, edits and removes cell notes, and drops them with the category', () => {
    const id = rent().id;
    const key = assignmentKey('2026-03', id);
    state().setNote('2026-03', id, '  New tenancy  ');
    expect(state().data.notes[key]).toBe('New tenancy');
    state().setNote('2026-03', id, 'New tenancy from March');
    expect(state().data.notes[key]).toBe('New tenancy from March');
    state().undo();
    expect(state().data.notes[key]).toBe('New tenancy');
    state().setNote('2026-03', id, '   ');
    expect(state().data.notes[key]).toBeUndefined();
    state().setNote('2026-04', id, 'Boiler repair');
    state().removeCategory(id);
    expect(Object.keys(state().data.notes)).toHaveLength(0);
  });
});
