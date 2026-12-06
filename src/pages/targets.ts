import type { BudgetData } from '../model/types';

export interface TargetOption {
  id: string;
  name: string;
  section: string;
}

/** Everything a recurring item can apply to: income sources then categories, grouped for <optgroup>. */
export function targetOptions(data: BudgetData): { section: string; options: TargetOption[] }[] {
  const out = [
    {
      section: 'Income',
      options: [...data.incomeSources].sort((a, b) => a.order - b.order).map((s) => ({ id: s.id, name: s.name, section: 'Income' })),
    },
  ];
  for (const g of [...data.groups].sort((a, b) => a.order - b.order)) {
    out.push({
      section: g.name,
      options: data.categories
        .filter((c) => c.groupId === g.id)
        .sort((a, b) => a.order - b.order)
        .map((c) => ({ id: c.id, name: c.name, section: g.name })),
    });
  }
  return out.filter((s) => s.options.length);
}

export function targetName(data: BudgetData, id: string): string {
  return data.incomeSources.find((s) => s.id === id)?.name ?? data.categories.find((c) => c.id === id)?.name ?? 'Unknown';
}
