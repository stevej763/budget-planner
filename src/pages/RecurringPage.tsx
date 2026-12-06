import { useRef, useState } from 'react';
import { MonthSelect, MoneyInput } from '../components/ui';
import { applyShare, defaultEndMonth, ruleAmount, splitShare } from '../model/calc';
import { formatMoney, parseMoney } from '../model/money';
import { currentMonth, formatMonth, monthRange } from '../model/months';
import type { BudgetData, Frequency, RecurringRule } from '../model/types';
import { useAppStore } from '../store/useAppStore';
import { useBudgetStore, useData } from '../store/useBudgetStore';
import { targetName, targetOptions } from './targets';

const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: 'monthly', label: 'Every month' },
  { value: 'weekly', label: 'Every week' },
  { value: 'every-n-months', label: 'Every few months' },
  { value: 'yearly', label: 'Once a year' },
];

function describe(rule: RecurringRule): string {
  switch (rule.frequency) {
    case 'weekly':
      return 'Spread across each month (× 52 ÷ 12)';
    case 'yearly':
      return `Each ${formatMonth(rule.startMonth, 'long').split(' ')[0]}`;
    case 'every-n-months':
      return `Every ${rule.interval ?? 1} months from ${formatMonth(rule.startMonth)}`;
    default:
      return '';
  }
}

/**
 * The rule's usual monthly cost, averaged over a year from when it starts (or now), so yearly and
 * quarterly items compare with monthly ones. Ignores the end month, which the row shows beside it.
 */
function monthlyAverage(rule: RecurringRule): number {
  const months = monthRange(rule.startMonth > currentMonth() ? rule.startMonth : currentMonth(), 12);
  return Math.round(months.reduce((sum, m) => sum + ruleAmount({ ...rule, endMonth: undefined }, m), 0) / 12);
}

/** What the rule adds per month on average over the next 12 months, counting only the months it runs. */
function nextYearAverage(rule: RecurringRule): number {
  const months = monthRange(currentMonth(), 12);
  return Math.round(months.reduce((sum, m) => sum + ruleAmount(rule, m), 0) / 12);
}

function TargetSelect({ data, value, onChange }: { data: BudgetData; value: string; onChange: (id: string) => void }) {
  return (
    <select className="field" aria-label="Applies to" value={value} onChange={(e) => onChange(e.target.value)}>
      {targetOptions(data).map((s) => (
        <optgroup key={s.section} label={s.section}>
          {s.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function FrequencyFields({ rule, onChange }: { rule: Pick<RecurringRule, 'frequency' | 'interval'>; onChange: (p: Partial<RecurringRule>) => void }) {
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <select
        className="field"
        aria-label="How often"
        value={rule.frequency}
        onChange={(e) => {
          const frequency = e.target.value as Frequency;
          onChange({ frequency, interval: frequency === 'every-n-months' ? rule.interval ?? 3 : undefined });
        }}
      >
        {FREQUENCIES.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>
      {rule.frequency === 'every-n-months' && (
        <label className="muted" style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
          every{' '}
          <input
            className="field num"
            style={{ width: 52 }}
            type="number"
            min={2}
            max={24}
            value={rule.interval ?? 3}
            onChange={(e) => onChange({ interval: Math.max(1, Number(e.target.value) || 1) })}
          />{' '}
          months
        </label>
      )}
    </span>
  );
}

export function RecurringPage() {
  const data = useData();
  const { updateRule, removeRule, addRule } = useBudgetStore();
  const currency = data.settings.currency;
  const options = targetOptions(data).flatMap((s) => s.options);
  const sectionOrder = options.map((o) => o.id);
  const rules = [...data.rules].sort((a, b) => sectionOrder.indexOf(a.targetId) - sectionOrder.indexOf(b.targetId));

  const incomeIds = new Set(data.incomeSources.map((s) => s.id));
  const monthlyIn = rules.filter((r) => incomeIds.has(r.targetId)).reduce((s, r) => s + nextYearAverage(r), 0);
  const monthlyOut = rules
    .filter((r) => !incomeIds.has(r.targetId))
    .reduce((s, r) => s + applyShare(nextYearAverage(r), splitShare(data, r.targetId)), 0);

  return (
    <div className="wide-page">
      <div className="page-head">
        <div>
          <h1>Recurring items</h1>
          <p>
            Bills, regular savings and other amounts you set once. They fill every matching month in the budget unless
            you type a different amount there. For a UK salary, use the <a href="#/salary">Salary</a> page to work out
            take-home pay.
          </p>
        </div>
        {rules.length > 0 && (
          <p className="num" style={{ textAlign: 'right' }}>
            <b>{formatMoney(monthlyIn, currency)}</b> in and <b>{formatMoney(monthlyOut, currency)}</b> committed, per
            month on average
          </p>
        )}
      </div>

      {!options.length ? (
        <div className="empty">
          <strong>Nothing to repeat yet</strong>
          Add income and categories on the <a href="#/budget">Budget</a> page first, then come back to set the amounts
          that repeat.
        </div>
      ) : (
        <>
          <AddRuleForm data={data} defaultTarget={options[0].id} onAdd={addRule} />
          {rules.length > 0 && (
            <div className="table-wrap bleed">
              <table className="table">
                <thead>
                  <tr>
                    <th>Applies to</th>
                    <th className="right">Amount</th>
                    <th>How often</th>
                    <th>Starts</th>
                    <th>Ends</th>
                    <th className="right">Per month</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <TargetSelect data={data} value={r.targetId} onChange={(targetId) => updateRule(r.id, { targetId })} />
                      </td>
                      {r.frequency === 'paye' ? (
                        <>
                          <td className="right num">
                            <a href="#/salary">{formatMoney(r.salary?.grossAnnual ?? 0, currency)} a year</a>
                          </td>
                          <td>
                            Take-home pay
                            <div className="faint" style={{ fontSize: 12 }}>
                              After tax and NI, set on the <a href="#/salary">Salary</a> page
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="right">
                            <MoneyInput
                              label={`Amount for ${targetName(data, r.targetId)}`}
                              value={r.amount}
                              onCommit={(v) => updateRule(r.id, { amount: v ?? 0 })}
                            />
                          </td>
                          <td>
                            <FrequencyFields rule={r} onChange={(p) => updateRule(r.id, p)} />
                            <div className="faint" style={{ fontSize: 12 }}>
                              {describe(r)}
                            </div>
                          </td>
                        </>
                      )}
                      <td>
                        <MonthSelect label="Starts" value={r.startMonth} onChange={(startMonth) => updateRule(r.id, { startMonth })} />
                      </td>
                      <td>
                        {r.endMonth ? (
                          <span style={{ display: 'inline-flex', gap: 4 }}>
                            <MonthSelect
                              label="Ends"
                              value={r.endMonth}
                              onChange={(endMonth) => updateRule(r.id, { endMonth })}
                            />
                            <button
                              className="btn btn-quiet btn-icon"
                              aria-label="Remove end month"
                              onClick={() => updateRule(r.id, { endMonth: undefined })}
                            >
                              ×
                            </button>
                          </span>
                        ) : (
                          <button className="btn btn-quiet" onClick={() => updateRule(r.id, { endMonth: defaultEndMonth(r.startMonth) })}>
                            No end
                          </button>
                        )}
                      </td>
                      <td className="right num">
                        {formatMoney(monthlyAverage(r), currency)}
                        {splitShare(data, r.targetId) !== undefined && (
                          <div className="faint" style={{ fontSize: 12 }}>
                            you pay {formatMoney(applyShare(monthlyAverage(r), splitShare(data, r.targetId)), currency)}
                          </div>
                        )}
                      </td>
                      <td className="right">
                        <button className="btn btn-quiet btn-danger" onClick={() => removeRule(r.id)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rules.length === 0 && (
            <div className="empty">
              <strong>No recurring items yet</strong>
              Add your fixed bills with the form above so every month starts filled in.
            </div>
          )}
        </>
      )}
    </div>
  );
}

function AddRuleForm({
  data,
  defaultTarget,
  onAdd,
}: {
  data: BudgetData;
  defaultTarget: string;
  onAdd: (rule: Omit<RecurringRule, 'id'>) => void;
}) {
  const blank = (): Omit<RecurringRule, 'id'> => ({
    targetId: defaultTarget,
    amount: 0,
    frequency: 'monthly',
    startMonth: currentMonth() < data.settings.startMonth ? data.settings.startMonth : currentMonth(),
  });
  const [rule, setRule] = useState(blank);
  const [amount, setAmount] = useState('');
  const amountRef = useRef<HTMLInputElement>(null);
  const showToast = useAppStore((s) => s.showToast);
  const parsed = parseMoney(amount);
  const patch = (p: Partial<RecurringRule>) => setRule((r) => ({ ...r, ...p }));
  const ids = options(data);
  const targetId = ids.includes(rule.targetId) ? rule.targetId : defaultTarget;

  /** After adding, move on to the next item in list order that has no recurring amount yet. */
  const nextTarget = (after: string) => {
    const withRules = new Set([...data.rules.map((r) => r.targetId), after]);
    const rest = [...ids.slice(ids.indexOf(after) + 1), ...ids.slice(0, ids.indexOf(after))];
    return rest.find((id) => !withRules.has(id)) ?? after;
  };

  return (
    <form
      className="add-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!parsed) return;
        onAdd({ ...rule, amount: parsed, targetId });
        showToast(`Added ${targetName(data, targetId)}: ${formatMoney(parsed, data.settings.currency)}.`);
        // Keep how often and when it starts, since several bills usually share them.
        setRule((r) => ({ ...r, targetId: nextTarget(targetId) }));
        setAmount('');
        amountRef.current?.focus();
      }}
    >
      <label className="label">
        Applies to
        <TargetSelect data={data} value={targetId} onChange={(id) => patch({ targetId: id })} />
      </label>
      <label className="label">
        Amount
        <input
          ref={amountRef}
          className="field field-money"
          inputMode="decimal"
          placeholder="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <div className="label">
        How often
        <FrequencyFields rule={rule} onChange={patch} />
      </div>
      <div className="label">
        Starts
        <MonthSelect label="Starts" value={rule.startMonth} onChange={(startMonth) => patch({ startMonth })} />
      </div>
      <button className="btn btn-primary" type="submit" disabled={!parsed}>
        Add recurring item
      </button>
    </form>
  );
}

const options = (data: BudgetData) => [...data.incomeSources.map((s) => s.id), ...data.categories.map((c) => c.id)];
