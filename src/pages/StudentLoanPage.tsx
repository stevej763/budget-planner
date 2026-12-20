import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useChartTheme } from '../components/charts/theme';
import { MoneyInput } from '../components/ui';
import { formatMoney } from '../model/money';
import { formatMonth, monthDiff, type Month } from '../model/months';
import {
  averageRepaymentFromSlc,
  type LoanReading,
  plan2RepaymentFromSalary,
  plan2WriteOff,
  projectLoan,
  PLAN2_WRITE_OFF_YEARS,
} from '../model/studentLoan';
import type { BudgetData, Pence } from '../model/types';
import {
  fetchStudentLoanState,
  forgetStudentLoan,
  refreshStudentLoan,
  StudentLoanError,
  studentLoanLogin,
  type StudentLoanState,
} from '../store/persistence';
import { useAuthStore } from '../store/auth';
import { useAppStore } from '../store/useAppStore';
import { useBudgetStore, useData } from '../store/useBudgetStore';

const whenFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (iso: string) => whenFormat.format(new Date(iso));
const day = (iso: string) => dayFormat.format(new Date(iso));

/** The date the balance is correct to, or when it was checked if Student Finance didn't say. */
const asOf = (b: LoanReading) => day(b.balanceAsOf ?? b.fetchedAt);

const repaid = (b: LoanReading) =>
  b.salaryRepayments === null && b.directRepayments === null ? null : (b.salaryRepayments ?? 0) + (b.directRepayments ?? 0);

function BalanceChart({ history, currency }: { history: LoanReading[]; currency: string }) {
  const theme = useChartTheme();
  const points = history.map((b) => ({ when: asOf(b), balance: b.balance / 100 }));
  return (
    <div style={{ height: 220 }}>
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
          <CartesianGrid vertical={false} stroke={theme.rule} />
          <XAxis dataKey="when" tickLine={false} axisLine={false} minTickGap={24} tick={{ fill: theme.soft, fontSize: 12 }} />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={72}
            domain={['auto', 'auto']}
            tick={{ fill: theme.soft, fontSize: 12 }}
            tickFormatter={(v: number) => formatMoney(Math.round(v * 100), currency, false)}
          />
          <Tooltip
            cursor={{ stroke: theme.soft, strokeWidth: 1 }}
            content={({ active, payload }) =>
              active && payload?.[0] ? (
                <div className="tooltip">
                  <div className="tooltip-title">{(payload[0].payload as { when: string }).when}</div>
                  <b className="num">{formatMoney(Math.round(Number(payload[0].value) * 100), currency)}</b>
                </div>
              ) : null
            }
          />
          <Line
            type="monotone"
            dataKey="balance"
            name="Balance"
            stroke={theme.line}
            strokeWidth={2}
            dot={{ r: 3, fill: theme.line, strokeWidth: 0 }}
            activeDot={{ r: 4, stroke: theme.surface, strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function duration(from: Month, to: Month): string {
  const months = monthDiff(from, to);
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (!years) return part(rest, 'month');
  return rest ? `${part(years, 'year')} ${part(rest, 'month')}` : part(years, 'year');
}

function YearInput({ value, onCommit }: { value: number | undefined; onCommit: (v: number | undefined) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const year = Number(draft.trim());
    if (draft.trim() === '') onCommit(undefined);
    else if (Number.isInteger(year) && year >= 1990 && year <= 2100) onCommit(year);
  };
  return (
    <input
      className="field loan-year"
      inputMode="numeric"
      placeholder="e.g. 2019"
      aria-label="First April you were due to repay"
      value={draft ?? value ?? ''}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

/** When the loan is paid off (or written off), projected from the latest Student Finance figures. */
function LoanForecast({ latest, data }: { latest: LoanReading; data: BudgetData }) {
  const theme = useChartTheme();
  const updateSettings = useBudgetStore((s) => s.updateSettings);
  const { currency, studentLoanFirstRepaymentYear: firstYear } = data.settings;
  const money = (p: Pence) => formatMoney(p, currency, true);
  const [override, setOverride] = useState<Pence | undefined>(undefined);

  const start = (latest.balanceAsOf ?? latest.fetchedAt).slice(0, 7);
  const fromSalary = plan2RepaymentFromSalary(data, start);
  const fromSlc = averageRepaymentFromSlc(latest);
  const repayment = override ?? fromSalary ?? fromSlc ?? 0;
  const source =
    override !== undefined
      ? 'Your own figure.'
      : fromSalary !== null
        ? 'From your Plan 2 salary on the Salary page.'
        : fromSlc !== null
          ? 'Your average so far this tax year, from Student Finance.'
          : 'Enter what you repay each month.';
  const writeOff = firstYear ? plan2WriteOff(firstYear) : null;
  const rate = latest.interestRate ?? 0;
  const p = projectLoan({ balance: latest.balance, annualRatePercent: rate, monthlyRepayment: repayment, start, writeOff });

  let headline: string;
  let detail: string;
  if (p.paidOff) {
    headline = `Paid off by ${formatMonth(p.paidOff, 'long')}`;
    detail = `In ${duration(start, p.paidOff)}, repaying ${money(p.totalRepaid)} in total, ${money(p.totalInterest)} of it interest.`;
  } else if (p.writtenOff) {
    headline = `Written off in ${formatMonth(p.writtenOff, 'long')}`;
    detail = `With ${money(p.remaining)} still owed. You’d repay ${money(p.totalRepaid)} before then.`;
  } else if (p.growing) {
    headline = 'Not on course to be paid off';
    detail = `${money(repayment)} a month doesn’t cover the interest, so the balance keeps growing.`;
  } else {
    headline = 'Not paid off within 50 years';
    detail = `${money(p.remaining)} would still be owed in ${formatMonth(p.points.at(-1)!.month, 'long')}.`;
  }
  if (!writeOff && !p.paidOff) detail += ` Add the year you started repaying to see when it’s written off.`;

  const points = p.points.map((x) => ({ month: x.month, label: formatMonth(x.month), balance: x.balance / 100 }));

  return (
    <section className="panel loan-forecast" aria-labelledby="loan-forecast-title">
      <div className="panel-head">
        <h2 id="loan-forecast-title">When it’s paid off</h2>
      </div>
      <p className="loan-headline">
        <strong>{headline}</strong>
        <span className="muted">{detail}</span>
      </p>
      <div className="loan-controls">
        <label className="label">
          Monthly repayment
          <MoneyInput value={repayment} label="Monthly repayment" onCommit={(v) => setOverride(v)} />
          <span className="hint">
            {source}{' '}
            {override !== undefined && (
              <button className="btn-link" onClick={() => setOverride(undefined)}>
                Use the usual figure
              </button>
            )}
          </span>
        </label>
        <label className="label">
          First April you were due to repay
          <YearInput value={firstYear} onCommit={(v) => updateSettings({ studentLoanFirstRepaymentYear: v })} />
          <span className="hint">Usually the April after you left your course. Plan 2 loans are written off {PLAN2_WRITE_OFF_YEARS} years later.</span>
        </label>
      </div>
      <div style={{ height: 240 }}>
        <ResponsiveContainer>
          <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid vertical={false} stroke={theme.rule} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={32} tick={{ fill: theme.soft, fontSize: 12 }} />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={72}
              domain={[0, 'auto']}
              tick={{ fill: theme.soft, fontSize: 12 }}
              tickFormatter={(v: number) => formatMoney(Math.round(v * 100), currency, false)}
            />
            <ReferenceLine y={0} stroke={theme.soft} />
            <Tooltip
              cursor={{ stroke: theme.soft, strokeWidth: 1 }}
              content={({ active, payload }) =>
                active && payload?.[0] ? (
                  <div className="tooltip">
                    <div className="tooltip-title">{formatMonth((payload[0].payload as { month: Month }).month, 'long')}</div>
                    <b className="num">{formatMoney(Math.round(Number(payload[0].value) * 100), currency)}</b>
                  </div>
                ) : null
              }
            />
            <Line
              type="linear"
              dataKey="balance"
              name="Projected balance"
              stroke={theme.line}
              strokeWidth={2}
              strokeDasharray="5 4"
              dot={false}
              activeDot={{ r: 4, stroke: theme.surface, strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="faint small">
        A guide, not a promise. It assumes the interest rate ({rate}%) and your repayments stay as they are. In practice
        both change with inflation and your salary, and Student Finance works interest out daily.
      </p>
    </section>
  );
}

function LoginPanel({
  state,
  busy,
  passwordRef,
  onLogin,
  onForget,
}: {
  state: StudentLoanState;
  busy: boolean;
  passwordRef: React.RefObject<HTMLInputElement>;
  onLogin: (login: { username: string; password: string; secretAnswer: string }) => Promise<void>;
  onForget: (all: boolean) => void;
}) {
  const [username, setUsername] = useState(state.username ?? '');
  const [password, setPassword] = useState('');
  const [secretAnswer, setSecretAnswer] = useState('');

  useEffect(() => setUsername(state.username ?? ''), [state.username]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await onLogin({ username: username.trim(), password, secretAnswer });
    // Don't keep the password in the page any longer than needed.
    setPassword('');
    setSecretAnswer('');
  };

  return (
    <section className="panel loan-login" aria-labelledby="loan-login-title">
      <h2 id="loan-login-title">Student Finance login</h2>
      {state.unlocked ? (
        <>
          <p>
            Logged in as <strong>{state.username}</strong>.
          </p>
          <div className="loan-actions">
            <button className="btn" onClick={() => onForget(false)}>
              Forget password
            </button>
            <button className="btn btn-quiet btn-danger" onClick={() => onForget(true)}>
              Remove login
            </button>
          </div>
        </>
      ) : (
        <form className="loan-form" onSubmit={submit}>
          <label className="label">
            Username or email
            <input
              className="field"
              value={username}
              autoComplete="username"
              required
              maxLength={200}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <label className="label">
            Password
            <input
              ref={passwordRef}
              className="field"
              type="password"
              value={password}
              autoComplete="off"
              required
              maxLength={200}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label className="label">
            Secret answer
            <input
              className="field"
              type="password"
              value={secretAnswer}
              autoComplete="off"
              required
              maxLength={200}
              onChange={(e) => setSecretAnswer(e.target.value)}
            />
          </label>
          <div className="loan-actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? 'Checking…' : 'Log in and check balance'}
            </button>
            {state.username && (
              <button type="button" className="btn btn-quiet btn-danger" onClick={() => onForget(true)}>
                Remove saved username
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

export function StudentLoanPage() {
  const data = useData();
  const { currency } = data.settings;
  const showToast = useAppStore((s) => s.showToast);
  const [state, setState] = useState<StudentLoanState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const money = (p: number | null) => (p === null ? '–' : formatMoney(p, currency, true));

  // Loads again after logging back in, if the session had lapsed.
  const locked = useAuthStore((s) => s.locked);
  useEffect(() => {
    if (!locked) fetchStudentLoanState().then(setState, (err: Error) => setLoadError(err.message));
  }, [locked]);

  const run = async (action: () => Promise<StudentLoanState>, success?: (s: StudentLoanState) => string) => {
    setBusy(true);
    try {
      const next = await action();
      setState(next);
      if (success) showToast(success(next));
    } catch (err) {
      if (err instanceof StudentLoanError && err.state) setState(err.state);
      showToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const updated = (s: StudentLoanState) => `Balance updated: ${money(s.history[s.history.length - 1].balance)}.`;

  if (!state) {
    return (
      <div className="page page-narrow">
        <div className="page-head">
          <h1>Student loan</h1>
        </div>
        <p className="muted">{loadError ?? 'Loading…'}</p>
      </div>
    );
  }

  const history = state.history;
  const latest = history[history.length - 1];
  const previous = history.length > 1 ? history[history.length - 2] : null;
  const change = latest && previous ? latest.balance - previous.balance : null;
  // Interest minus repayments this year: positive means the loan is growing despite repayments.
  const latestRepaid = latest ? repaid(latest) : null;
  const net = latest && latest.interestAdded !== null && latestRepaid !== null ? latest.interestAdded - latestRepaid : null;

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <div>
          <h1>Student loan</h1>
          <p>Your balance from Student Finance, checked when you press Refresh.</p>
        </div>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            state.unlocked ? run(refreshStudentLoan, updated) : passwordRef.current?.focus()
          }
        >
          {busy ? 'Checking…' : 'Refresh'}
        </button>
      </div>

      {latest ? (
        <>
          <div className="stats">
            <div className="stat">
              <div className="caption">Balance{latest.planType ? ` (${latest.planType})` : ''}</div>
              <div className="value">{money(latest.balance)}</div>
              <div className="caption">As of {asOf(latest)}</div>
              {change !== null && change !== 0 && (
                <div className="caption">
                  {money(Math.abs(change))} {change < 0 ? 'less' : 'more'} than on {asOf(previous!)}
                </div>
              )}
            </div>
            <div className="stat">
              <div className="caption">Interest rate</div>
              <div className="value">{latest.interestRate === null ? '–' : `${latest.interestRate}%`}</div>
            </div>
            <div className="stat">
              <div className="caption">Repaid{latest.taxYear ? ` in ${latest.taxYear}` : ' this year'}</div>
              <div className="value">{money(repaid(latest))}</div>
              <div className="caption">
                {money(latest.salaryRepayments)} from salary, {money(latest.directRepayments)} direct
              </div>
            </div>
            <div className="stat">
              <div className="caption">Interest added{latest.taxYear ? ` in ${latest.taxYear}` : ' this year'}</div>
              <div className="value">{money(latest.interestAdded)}</div>
              {net !== null && net !== 0 && (
                <div className={net > 0 ? 'caption is-over' : 'caption'}>
                  {money(Math.abs(net))} {net > 0 ? 'more than you’ve repaid' : 'less than you’ve repaid'}
                </div>
              )}
            </div>
          </div>
          <p className="faint small">
            {latest.crn ? `CRN ${latest.crn}. ` : ''}Last checked {when(latest.fetchedAt)}.
          </p>
        </>
      ) : (
        <div className="empty">
          <strong>No balance yet</strong>
          Log in with your Student Finance details below to see your balance.
        </div>
      )}

      {latest && <LoanForecast latest={latest} data={data} />}

      <div className="loan-layout">
        <LoginPanel
          state={state}
          busy={busy}
          passwordRef={passwordRef}
          onLogin={(login) => run(() => studentLoanLogin(login), updated)}
          onForget={(all) =>
            run(
              () => forgetStudentLoan(all),
              () => (all ? 'Removed your Student Finance login.' : 'Forgot your password. Enter it again to refresh.'),
            )
          }
        />

        {history.length > 1 && (
          <section className="panel" aria-labelledby="loan-chart-title">
            <div className="panel-head">
              <h2 id="loan-chart-title">Balance over time</h2>
            </div>
            <BalanceChart history={history} currency={currency} />
          </section>
        )}
      </div>

      {history.length > 0 && (
        <>
          <h2>Past checks</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Balance as of</th>
                  <th scope="col" className="right">
                    Balance
                  </th>
                  <th scope="col" className="right">
                    Interest rate
                  </th>
                  <th scope="col" className="right">
                    Repaid this year
                  </th>
                  <th scope="col" className="right">
                    Interest this year
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...history].reverse().map((b) => (
                  <tr key={b.fetchedAt}>
                    <td title={`Checked ${when(b.fetchedAt)}`}>{asOf(b)}</td>
                    <td className="right num">{money(b.balance)}</td>
                    <td className="right num">{b.interestRate === null ? '–' : `${b.interestRate}%`}</td>
                    <td className="right num">{money(repaid(b))}</td>
                    <td className="right num">{money(b.interestAdded)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
