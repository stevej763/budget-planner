import { useState } from 'react';
import { applyShare, estimatesToConfirm, type PendingEstimate } from '../model/calc';
import { formatMoney, parseMoney } from '../model/money';
import { currentMonth, formatMonth } from '../model/months';
import { useBudgetStore, useData } from '../store/useBudgetStore';
import { PillPopover } from './ui';

const COLLAPSED_COUNT = 4;

function ConfirmRow({ item, currency }: { item: PendingEstimate; currency: string }) {
  const confirmCell = useBudgetStore((s) => s.confirmCell);
  const [actual, setActual] = useState('');
  const parsed = parseMoney(actual);
  const invalid = actual.trim() !== '' && parsed === null;
  const share = item.category.splitShare;
  const label = `${item.category.name}, ${formatMonth(item.month, 'long')}`;

  return (
    <li className="confirm-row">
      <div className="confirm-what">
        <b>{item.category.name}</b>
        <span className="muted">{formatMonth(item.month, 'long')}</span>
      </div>
      <div className="confirm-estimate muted num">
        Estimated {formatMoney(item.estimate, currency)}
        {share !== undefined && <span className="faint">, you pay {formatMoney(applyShare(item.estimate, share), currency)}</span>}
      </div>
      <form
        className="confirm-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (invalid) return;
          confirmCell(item.month, item.category.id, parsed ?? undefined);
        }}
      >
        <input
          className="field field-money"
          inputMode="decimal"
          aria-label={`Actual ${share !== undefined ? 'full ' : ''}bill for ${label}`}
          aria-invalid={invalid}
          placeholder={formatMoney(item.estimate, currency)}
          value={actual}
          onChange={(e) => setActual(e.target.value)}
        />
        <button className="btn" type="submit" disabled={invalid}>
          Confirm
        </button>
      </form>
    </li>
  );
}

/** Estimated bills for this month and earlier that are still waiting for the actual amount. */
export function ConfirmBills() {
  const data = useData();
  const [expanded, setExpanded] = useState(false);
  const pending = estimatesToConfirm(data, currentMonth());
  if (!pending.length) return null;
  const shown = expanded ? pending : pending.slice(0, COLLAPSED_COUNT);
  const hidden = pending.length - shown.length;

  const count = pending.length === 1 ? '1 bill to confirm' : `${pending.length} bills to confirm`;

  return (
    <PillPopover tone="warn" label={count} title={count}>
      <p className="muted small" style={{ margin: '0 0 8px' }}>
        Enter the actual amount from the bill, or leave it blank to keep the estimate.
      </p>
      <ul className="confirm-list">
        {shown.map((item) => (
          <ConfirmRow key={`${item.month}|${item.category.id}`} item={item} currency={data.settings.currency} />
        ))}
      </ul>
      {(hidden > 0 || expanded) && pending.length > COLLAPSED_COUNT && (
        <button className="btn btn-quiet" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Show fewer' : `Show ${hidden} more`}
        </button>
      )}
    </PillPopover>
  );
}
