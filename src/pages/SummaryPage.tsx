import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import { MAX_SERIES, useChartTheme } from '../components/charts/theme';
import { cellValue, groupTotal, leftToAssign, monthIncome, totalSavings } from '../model/calc';
import { formatMoney } from '../model/money';
import { currentMonth, formatMonth, monthRange, type Month } from '../model/months';
import type { BudgetData } from '../model/types';
import { useData } from '../store/useBudgetStore';

interface Series {
  key: string;
  name: string;
  color: string;
}

/** One series per group in group order; anything past the palette folds into "Other". */
function groupSeries(data: BudgetData, theme: ReturnType<typeof useChartTheme>) {
  const groups = [...data.groups].sort((a, b) => a.order - b.order);
  const named = groups.length > MAX_SERIES ? groups.slice(0, MAX_SERIES - 1) : groups;
  const rest = groups.slice(named.length);
  const series: Series[] = named.map((g, i) => ({ key: g.id, name: g.name, color: theme.series[i] }));
  if (rest.length) series.push({ key: 'other', name: 'Other', color: theme.other });
  const value = (s: Series, m: Month) =>
    s.key === 'other' ? rest.reduce((sum, g) => sum + groupTotal(data, g.id, m), 0) : groupTotal(data, s.key, m);
  return { series, value };
}

function ChartTooltip({
  active,
  payload,
  label,
  currency,
  title,
}: TooltipProps<number, string> & { currency: string; title?: (label: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="tooltip">
      <div className="tooltip-title">{title ? title(String(label)) : label}</div>
      {[...payload].reverse().map((p) => (
        <div className="tooltip-row" key={String(p.dataKey)}>
          <span className="line-key" style={{ background: p.color ?? (p.payload as { fill?: string })?.fill }} />
          <b>{formatMoney(Number(p.value) * 100, currency)}</b>
          <span>{p.name}</span>
        </div>
      ))}
    </div>
  );
}

export function SummaryPage() {
  const data = useData();
  const theme = useChartTheme();
  const { currency, startMonth } = data.settings;
  const first = currentMonth() < startMonth ? startMonth : currentMonth();
  const year = monthRange(first, 12);
  const [month, setMonth] = useState<Month>(first);
  const [showTable, setShowTable] = useState(false);
  const money = (p: number) => formatMoney(p, currency);
  const axisMoney = (v: number) => formatMoney(Math.round(v) * 100, currency);

  if (!data.categories.length && !data.incomeSources.length) {
    return (
      <div className="page page-narrow">
        <div className="page-head">
          <h1>Summary</h1>
        </div>
        <div className="empty">
          <strong>Nothing to summarise yet</strong>
          Add income and categories on the <a href="#/budget">Budget</a> page and your totals and charts will appear here.
        </div>
      </div>
    );
  }

  const income = year.reduce((s, m) => s + monthIncome(data, m), 0);
  const savingIds = new Set(data.categories.filter((c) => c.kind === 'saving').map((c) => c.id));
  let spending = 0;
  let saving = 0;
  for (const c of data.categories) {
    const total = year.reduce((s, m) => s + cellValue(data, m, c.id), 0);
    if (savingIds.has(c.id)) saving += total;
    else spending += total;
  }
  const unassigned = year.reduce((s, m) => s + leftToAssign(data, m), 0);
  const savingsRate = income > 0 ? Math.round((saving / income) * 100) : 0;

  const { series, value } = groupSeries(data, theme);
  // Recharts plots pounds; tooltips convert back to pence for formatting.
  const byMonth = year.map((m) => ({
    month: formatMonth(m),
    ...Object.fromEntries(series.map((s) => [s.key, value(s, m) / 100])),
  }));

  const slices = series.map((s) => ({ ...s, value: value(s, month) })).filter((s) => s.value > 0);
  const sliceTotal = slices.reduce((s, x) => s + x.value, 0);

  const forecastMonths = monthRange(first, 24);
  const forecast = forecastMonths.map((m) => ({ month: formatMonth(m), balance: totalSavings(data, m) / 100 }));

  const lastSeries = [...series].reverse().find((s) => byMonth.some((row) => (row as Record<string, number | string>)[s.key]));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Summary</h1>
          <p>
            The next 12 months, {formatMonth(year[0], 'long')} to {formatMonth(year[11], 'long')}.
          </p>
        </div>
      </div>

      <div className="stats">
        <div className="stat">
          <div className="value">{money(income)}</div>
          <div className="caption">Income</div>
        </div>
        <div className="stat">
          <div className="value">{money(spending)}</div>
          <div className="caption">Planned spending</div>
        </div>
        <div className="stat">
          <div className="value">{money(saving)}</div>
          <div className="caption">Put into savings</div>
        </div>
        <div className="stat">
          <div className="value">{savingsRate}%</div>
          <div className="caption">Savings rate</div>
        </div>
        <div className="stat">
          <div className={`value ${unassigned < 0 ? 'is-over' : unassigned > 0 ? 'is-unassigned' : 'is-balanced'}`}>
            {money(Math.abs(unassigned))}
          </div>
          <div className="caption">{unassigned < 0 ? 'Over-assigned in total' : 'Not yet assigned'}</div>
        </div>
      </div>

      <div className="split">
        <section className="panel" aria-labelledby="split-title">
          <div className="panel-head">
            <h2 id="split-title">Where {formatMonth(month, 'long')}’s money goes</h2>
            <select className="field" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
              {year.map((m) => (
                <option key={m} value={m}>
                  {formatMonth(m, 'long')}
                </option>
              ))}
            </select>
          </div>
          {slices.length ? (
            <>
              <div style={{ height: 200 }}>
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={slices}
                      dataKey="value"
                      nameKey="name"
                      innerRadius="62%"
                      outerRadius="92%"
                      stroke={theme.surface}
                      strokeWidth={2}
                      isAnimationActive={false}
                    >
                      {slices.map((s) => (
                        <Cell key={s.key} fill={s.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) =>
                        active && payload?.[0] ? (
                          <div className="tooltip">
                            <div className="tooltip-row">
                              <span className="line-key" style={{ background: (payload[0].payload as Series).color }} />
                              <b>{money(Number(payload[0].value))}</b>
                              <span>{payload[0].name}</span>
                            </div>
                          </div>
                        ) : null
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <table className="alloc-list">
                <tbody>
                  {slices.map((s) => (
                    <tr key={s.key}>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <span className="swatch" style={{ background: s.color }} />
                          {s.name}
                        </span>
                      </td>
                      <td className="share">{Math.round((s.value / sliceTotal) * 100)}%</td>
                      <td>{money(s.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="muted">Nothing is assigned in {formatMonth(month, 'long')} yet.</p>
          )}
        </section>

        <section className="panel" aria-labelledby="months-title">
          <div className="panel-head">
            <h2 id="months-title">Assigned each month, by group</h2>
            <button className="btn btn-quiet" onClick={() => setShowTable((v) => !v)}>
              {showTable ? 'Show chart' : 'Show as table'}
            </button>
          </div>
          {showTable ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Month</th>
                    {series.map((s) => (
                      <th key={s.key} className="right">
                        {s.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {year.map((m) => (
                    <tr key={m}>
                      <td>{formatMonth(m, 'long')}</td>
                      {series.map((s) => (
                        <td key={s.key} className="right num">
                          {money(value(s, m))}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <div style={{ height: 280 }}>
                <ResponsiveContainer>
                  <BarChart data={byMonth} margin={{ top: 8, right: 4, bottom: 0, left: 4 }} barCategoryGap="22%">
                    <CartesianGrid vertical={false} stroke={theme.rule} />
                    <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: theme.soft, fontSize: 12 }} />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      width={64}
                      tick={{ fill: theme.soft, fontSize: 12 }}
                      tickFormatter={axisMoney}
                    />
                    <Tooltip
                      cursor={{ fill: theme.rule, opacity: 0.5 }}
                      content={<ChartTooltip currency={currency} />}
                    />
                    {series.map((s) => (
                      <Bar
                        key={s.key}
                        dataKey={s.key}
                        name={s.name}
                        stackId="groups"
                        fill={s.color}
                        stroke={theme.surface}
                        strokeWidth={1}
                        radius={s === lastSeries ? [4, 4, 0, 0] : 0}
                        isAnimationActive={false}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="chart-legend">
                {series.map((s) => (
                  <span key={s.key}>
                    <span className="swatch" style={{ background: s.color }} />
                    {s.name}
                  </span>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      <section className="panel" style={{ marginTop: 16 }} aria-labelledby="forecast-title">
        <div className="panel-head">
          <h2 id="forecast-title">Total savings over the next two years</h2>
          <span className="muted num" style={{ fontSize: 13 }}>
            {money(forecast[0].balance * 100)} now, {money(forecast[23].balance * 100)} by{' '}
            {formatMonth(forecastMonths[23], 'long')}
          </span>
        </div>
        {savingIds.size ? (
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <LineChart data={forecast} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
                <CartesianGrid vertical={false} stroke={theme.rule} />
                <XAxis
                  dataKey="month"
                  tickLine={false}
                  axisLine={false}
                  interval={2}
                  tick={{ fill: theme.soft, fontSize: 12 }}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={64}
                  tick={{ fill: theme.soft, fontSize: 12 }}
                  tickFormatter={axisMoney}
                />
                <Tooltip
                  cursor={{ stroke: theme.soft, strokeWidth: 1 }}
                  content={<ChartTooltip currency={currency} title={(l) => `End of ${l}`} />}
                />
                <Line
                  type="monotone"
                  dataKey="balance"
                  name="Total savings"
                  stroke={theme.line}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, stroke: theme.surface, strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="muted">
            Mark a category as savings (from its ⋯ menu on the Budget page) to see its balance build up here.
          </p>
        )}
      </section>
    </div>
  );
}
