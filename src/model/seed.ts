import { addMonths, type Month } from './months';
import type { BudgetData, Category, RecurringRule } from './types';

let counter = 0;
const id = (prefix: string) => `${prefix}-${++counter}`;

/** Example budget shown on first launch, starting from `start`. */
export function sampleData(start: Month): BudgetData {
  const groups = [
    { id: id('g'), name: 'Bills', order: 0 },
    { id: id('g'), name: 'Everyday', order: 1 },
    { id: id('g'), name: 'Fun', order: 2 },
    { id: id('g'), name: 'Savings', order: 3 },
  ];
  const [bills, everyday, fun, savings] = groups.map((g) => g.id);

  const categories: Category[] = [];
  const rules: RecurringRule[] = [];
  const add = (groupId: string, name: string, monthly: number, extra: Partial<Category> = {}) => {
    const c: Category = { id: id('c'), groupId, name, kind: 'expense', order: categories.length, ...extra };
    categories.push(c);
    if (monthly) rules.push({ id: id('r'), targetId: c.id, amount: monthly * 100, frequency: 'monthly', startMonth: start });
    return c;
  };

  add(bills, 'Rent', 1100);
  add(bills, 'Council tax', 150);
  add(bills, 'Energy', 180, { estimate: true, splitShare: 50 });
  add(bills, 'Phone & broadband', 55);
  const insurance = add(bills, 'Car insurance', 0);
  rules.push({ id: id('r'), targetId: insurance.id, amount: 45000, frequency: 'yearly', startMonth: addMonths(start, 4) });
  add(everyday, 'Groceries', 320);
  add(everyday, 'Transport', 120);
  add(fun, 'Eating out', 100);
  add(fun, 'Hobbies', 60);
  const emergency = add(savings, 'Emergency fund', 400, { kind: 'saving', openingBalance: 150000 });
  const holiday = add(savings, 'Holiday', 150, { kind: 'saving', openingBalance: 20000 });

  const salary = { id: id('i'), name: 'Salary', order: 0 };
  rules.push({ id: id('r'), targetId: salary.id, amount: 280000, frequency: 'monthly', startMonth: start });

  return {
    settings: { currency: 'GBP', startMonth: start, visibleMonths: 12 },
    groups,
    categories,
    incomeSources: [salary],
    rules,
    assignments: {},
    confirmed: {},
    notes: {},
    goals: [
      { id: id('goal'), categoryId: emergency.id, name: '6 months of bills', targetAmount: 600000, targetMonth: addMonths(start, 11) },
      { id: id('goal'), categoryId: holiday.id, name: 'Summer holiday', targetAmount: 150000, targetMonth: addMonths(start, 7) },
    ],
  };
}

export function emptyData(start: Month): BudgetData {
  return {
    settings: { currency: 'GBP', startMonth: start, visibleMonths: 12 },
    groups: [],
    categories: [],
    incomeSources: [],
    rules: [],
    assignments: {},
    confirmed: {},
    notes: {},
    goals: [],
  };
}
