import { useState } from 'react';
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import { useChartTheme } from '../components/charts/theme';
import { IsaAllowance } from '../components/IsaAllowance';
import { MonthSelect, MoneyInput } from '../components/ui';
import { goalStatus, savingsBalance, type GoalStatus } from '../model/calc';
import { formatMoney, parseMoney } from '../model/money';
import { addMonths, currentMonth, formatMonth, monthDiff, monthRange } from '../model/months';
import type { BudgetData, Category, Goal } from '../model/types';
import { useBudgetStore, useData } from '../store/useBudgetStore';

function statusText(s: GoalStatus, goal: Goal, currency: string) {
  const money = (p: number) => formatMoney(p, currency);
  const by = formatMonth(goal.targetMonth, 'long');
  switch (s.state) {
    case 'reached':
      return { badge: 'Reached', text: `${money(s.current)} saved` };
    case 'on-track':
      return { badge: 'On track', text: `${money(s.projected)} expected by ${by}` };
    case 'behind':
      return s.monthsLeft > 0
        ? { badge: 'Behind', text: `Save ${money(s.extraPerMonth)} more a month to reach it by ${by}` }
        : { badge: 'Missed', text: `${money(goal.targetAmount - s.projected)} short in ${by}` };
  }
}

function GoalForecast({ data, goal, category }: { data: BudgetData; goal: Goal; category: Category }) {
  const theme = useChartTheme();
  const start = currentMonth() < data.settings.startMonth ? data.settings.startMonth : currentMonth();
  const end = goal.targetMonth > start ? goal.targetMonth : addMonths(start, 1);
  const points = monthRange(start, monthDiff(start, end) + 1).map((m) => ({
    month: formatMonth(m, 'long'),
    balance: savingsBalance(data, category, m) / 100,
  }));
  const target = goal.targetAmount / 100;
  const max = Math.max(target, ...points.map((p) => p.balance));
  return (
    <div style={{ height: 72 }} aria-hidden="true">
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 6, right: 4, bottom: 4, left: 4 }}>
          <YAxis hide domain={[0, max * 1.05]} />
          <ReferenceLine y={target} stroke={theme.target} strokeDasharray="4 3" />
          <Tooltip
            cursor={{ stroke: theme.soft, strokeWidth: 1 }}
            content={({ active, payload }) =>
              active && payload?.[0] ? (
                <div className="tooltip">
                  <div className="tooltip-title">End of {(payload[0].payload as { month: string }).month}</div>
                  <b className="num">{formatMoney(Number(payload[0].value) * 100, data.settings.currency)}</b>
                </div>
              ) : null
            }
          />
          <Line type="monotone" dataKey="balance" stroke={theme.line} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function SavingsSelect({ data, value, onChange }: { data: BudgetData; value: string; onChange: (id: string) => void }) {
  return (
    <select className="field" aria-label="Savings category" value={value} onChange={(e) => onChange(e.target.value)}>
      {data.categories
        .filter((c) => c.kind === 'saving')
        .map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
    </select>
  );
}

export function GoalsPage() {
  const data = useData();
  const { updateGoal, removeGoal, addGoal, updateCategory } = useBudgetStore();
  const { currency, startMonth } = data.settings;
  const now = currentMonth() < startMonth ? startMonth : currentMonth();
  const savings = data.categories.filter((c) => c.kind === 'saving').sort((a, b) => a.order - b.order);

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <div>
          <h1>Goals</h1>
          <p>
            Each goal follows a savings category. The forecast uses what you’ve assigned to that category in the
            budget, so changing the monthly amount there moves the goal.
          </p>
        </div>
      </div>

      {!savings.length ? (
        <div className="empty">
          <strong>Set up a savings category first</strong>
          On the <a href="#/budget">Budget</a> page, open a category’s ⋯ menu and choose “Treat as savings”, or add one
          to a Savings group. Goals track how its balance grows.
        </div>
      ) : (
        <>
          {data.goals.length > 0 ? (
            <div className="goals">
              {data.goals.map((g) => {
                const category = data.categories.find((c) => c.id === g.categoryId)!;
                const s = goalStatus(data, g, now);
                const status = statusText(s, g, currency);
                return (
                  <article className="panel goal" key={g.id}>
                    <input
                      key={g.name}
                      className="field goal-name"
                      aria-label="Goal name"
                      defaultValue={g.name}
                      onBlur={(e) => e.target.value.trim() && e.target.value !== g.name && updateGoal(g.id, { name: e.target.value.trim() })}
                    />
                    <div className="goal-status">
                      <span className={`badge ${s.state}`}>{status.badge}</span>
                      <span className="muted">{status.text}</span>
                    </div>
                    <div>
                      <div className="progress" role="progressbar" aria-valuenow={Math.round(s.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${g.name} progress`}>
                        <div style={{ width: `${s.progress * 100}%` }} />
                      </div>
                      <div className="num muted" style={{ fontSize: 13, marginTop: 4 }}>
                        {formatMoney(s.current, currency)} of {formatMoney(g.targetAmount, currency)}
                      </div>
                    </div>
                    <GoalForecast data={data} goal={g} category={category} />
                    <div className="goal-fields">
                      <label className="label">
                        Saved in
                        <SavingsSelect data={data} value={g.categoryId} onChange={(categoryId) => updateGoal(g.id, { categoryId })} />
                      </label>
                      <label className="label">
                        Target
                        <MoneyInput label="Target" value={g.targetAmount} onCommit={(v) => updateGoal(g.id, { targetAmount: v ?? 0 })} />
                      </label>
                      <div className="label">
                        By
                        <MonthSelect label="By" value={g.targetMonth} onChange={(targetMonth) => updateGoal(g.id, { targetMonth })} />
                      </div>
                      <button className="btn btn-quiet btn-danger" onClick={() => removeGoal(g.id)}>
                        Delete
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="empty">
              <strong>No goals yet</strong>
              Add one below, like an emergency fund or a holiday, and see whether your monthly savings get you there in
              time.
            </div>
          )}
          <AddGoalForm data={data} defaultCategory={savings[0].id} now={now} onAdd={addGoal} />

          <h2>Savings balances</h2>
          <div className="table-wrap">
            <table className="table balances">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="right">Balance before {formatMonth(startMonth, 'long')}</th>
                  <th className="right">End of {formatMonth(now, 'long')}</th>
                  <th className="right">In 12 months</th>
                </tr>
              </thead>
              <tbody>
                {savings.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td className="right">
                      <MoneyInput
                        label={`${c.name} starting balance`}
                        value={c.openingBalance ?? 0}
                        onCommit={(v) => updateCategory(c.id, { openingBalance: v ?? 0 })}
                      />
                    </td>
                    <td className="right num">{formatMoney(savingsBalance(data, c, now), currency)}</td>
                    <td className="right num">{formatMoney(savingsBalance(data, c, addMonths(now, 12)), currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <IsaAllowance />
    </div>
  );
}

function AddGoalForm({
  data,
  defaultCategory,
  now,
  onAdd,
}: {
  data: BudgetData;
  defaultCategory: string;
  now: string;
  onAdd: (goal: Omit<Goal, 'id'>) => void;
}) {
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState(defaultCategory);
  const [amount, setAmount] = useState('');
  const [targetMonth, setTargetMonth] = useState(addMonths(now, 12));
  const target = parseMoney(amount);
  const validCategory = data.categories.some((c) => c.id === categoryId && c.kind === 'saving') ? categoryId : defaultCategory;

  return (
    <form
      className="add-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || !target) return;
        onAdd({ name: name.trim(), categoryId: validCategory, targetAmount: target, targetMonth });
        setName('');
        setAmount('');
      }}
    >
      <label className="label">
        Goal
        <input className="field" placeholder="e.g. New car" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="label">
        Saved in
        <SavingsSelect data={data} value={validCategory} onChange={setCategoryId} />
      </label>
      <label className="label">
        Target
        <input
          className="field field-money"
          inputMode="decimal"
          placeholder="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <div className="label">
        By
        <MonthSelect label="By" value={targetMonth} onChange={setTargetMonth} />
      </div>
      <button className="btn btn-primary" type="submit" disabled={!name.trim() || !target}>
        Add goal
      </button>
    </form>
  );
}
