import { addMonths, monthRange, type Month } from './months';
import type { BudgetLayout } from './types';

export interface GridView {
  months: Month[];
  /** The month the view is about: the first month in range view, otherwise the latest column. */
  focus: Month;
  /** The earliest focus allowed, so the grid never starts before the plan. */
  minFocus: Month;
}

/** Works out which months the budget grid shows for a layout and the month the person has navigated to. */
export function viewMonths(layout: BudgetLayout, requested: Month, visibleMonths: number, startMonth: Month): GridView {
  const minFocus = layout === 'compare' ? addMonths(startMonth, 1) : startMonth;
  const focus = requested < minFocus ? minFocus : requested;
  switch (layout) {
    case 'month':
      return { months: [focus], focus, minFocus };
    case 'compare':
      return { months: [addMonths(focus, -1), focus], focus, minFocus };
    case 'range':
      return { months: monthRange(focus, visibleMonths), focus, minFocus };
  }
}
