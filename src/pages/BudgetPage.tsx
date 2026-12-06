import { ConfirmBills } from '../components/ConfirmBills';
import { IsaWarning } from '../components/IsaAllowance';
import { BudgetGrid } from '../components/grid/BudgetGrid';
import { assignState, leftToAssign, monthIncome } from '../model/calc';
import { formatMoney } from '../model/money';
import { addMonths, currentMonth, formatMonth, type Month } from '../model/months';
import type { BudgetLayout } from '../model/types';
import { viewMonths } from '../model/view';
import { useAppStore } from '../store/useAppStore';
import { useBudgetStore, useData } from '../store/useBudgetStore';

const VIEWS: { label: string; layout: BudgetLayout; months?: number }[] = [
  { label: '1 month', layout: 'month' },
  { label: 'vs last month', layout: 'compare' },
  { label: '6 months', layout: 'range', months: 6 },
  { label: '12 months', layout: 'range', months: 12 },
  { label: '24 months', layout: 'range', months: 24 },
];

function rangeLabel(layout: BudgetLayout, months: Month[]): string {
  const first = months[0];
  const last = months[months.length - 1];
  if (layout === 'month') return formatMonth(first, 'long');
  if (layout === 'compare') {
    // "November vs December 2026", or both years when they differ.
    const sameYear = first.slice(0, 4) === last.slice(0, 4);
    return `${sameYear ? formatMonth(first, 'long').split(' ')[0] : formatMonth(first, 'long')} vs ${formatMonth(last, 'long')}`;
  }
  return `${formatMonth(first, 'long')} to ${formatMonth(last, 'long')}`;
}

export function BudgetPage() {
  const data = useData();
  const updateSettings = useBudgetStore((s) => s.updateSettings);
  const { viewStart, setViewStart } = useAppStore();
  const { startMonth, visibleMonths, currency } = data.settings;
  const layout = data.settings.layout ?? 'range';
  const { months, focus, minFocus } = viewMonths(layout, viewStart, visibleMonths, startMonth);

  const today = currentMonth();
  // Range view talks about this month when it's on screen; the other views about the month you're looking at.
  const focusMonth = layout === 'range' ? (months.includes(today) ? today : months[0]) : focus;
  const left = leftToAssign(data, focusMonth);
  const state = assignState(left);
  const isEmpty = !data.incomeSources.length && !data.categories.length;

  return (
    <div className="budget-page">
      <div className="budget-head">
      <div className="month-status">
        <div>
          <div className={`big num is-${state}`}>{formatMoney(Math.abs(left), currency)}</div>
          <div className="sub">
            {state === 'balanced' && `Every pound is assigned in ${formatMonth(focusMonth, 'long')}`}
            {state === 'unassigned' && `left to assign in ${formatMonth(focusMonth, 'long')}`}
            {state === 'over' && `over-assigned in ${formatMonth(focusMonth, 'long')}. Take it from another category.`}
          </div>
        </div>
        <div>
          <div className="big num">{formatMoney(monthIncome(data, focusMonth), currency)}</div>
          <div className="sub">income in {formatMonth(focusMonth, 'long')}</div>
        </div>
        <div className="status-pills">
          <IsaWarning />
          <ConfirmBills />
        </div>
      </div>

      <div className="grid-toolbar">
        <div className="month-nav">
          <button
            className="btn btn-icon"
            aria-label="Earlier months"
            disabled={focus <= minFocus}
            onClick={() => setViewStart(addMonths(focus, -1))}
          >
            ‹
          </button>
          <span className="month-nav-label">{rangeLabel(layout, months)}</span>
          <button className="btn btn-icon" aria-label="Later months" onClick={() => setViewStart(addMonths(focus, 1))}>
            ›
          </button>
          <button
            className="btn btn-quiet"
            disabled={focus === (today < minFocus ? minFocus : today)}
            onClick={() => setViewStart(today)}
          >
            This month
          </button>
        </div>
        <div className="segmented" role="group" aria-label="Months shown">
          {VIEWS.map((v) => (
            <button
              key={v.label}
              aria-pressed={layout === v.layout && (v.months === undefined || visibleMonths === v.months)}
              onClick={() => updateSettings({ layout: v.layout, ...(v.months ? { visibleMonths: v.months } : {}) })}
            >
              {v.label}
            </button>
          ))}
        </div>
        <ul className="legend" aria-label="What the colours mean">
          <li>
            <span className="key key-printed" aria-hidden="true" />
            Set by a recurring item
          </li>
          <li>
            <span className="key key-typed" aria-hidden="true" />
            Typed in by you
          </li>
          <li>
            <span className="key key-estimate" aria-hidden="true">
              ~
            </span>
            Estimate (underlined once overdue)
          </li>
          <li>
            <span className="key key-left" aria-hidden="true" />
            Money not yet assigned
          </li>
          <li>
            <span className="key key-over" aria-hidden="true" />
            Planned more than income
          </li>
        </ul>
      </div>

      {isEmpty && (
        <div className="empty" style={{ marginBottom: 16 }}>
          <strong>Start with your income</strong>
          Add where your money comes from, then create groups like Bills or Savings and give every pound a job until Left
          to assign reaches 0.
        </div>
      )}

      </div>
      <BudgetGrid months={months} summary={layout === 'range' ? 'total' : layout === 'compare' ? 'change' : 'none'} />
      <p className="grid-help faint">
        Type a number to set a month, or + to add to it. Arrow keys move, Enter edits, Delete clears. Right-click a cell to add
        to it, add a note, repeat it monthly or copy it to later months.
      </p>
    </div>
  );
}
