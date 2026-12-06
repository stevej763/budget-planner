import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useChartTheme } from '../components/charts/theme';
import { formatMoney } from '../model/money';
import {
  fetchStudentLoanState,
  forgetStudentLoan,
  refreshStudentLoan,
  StudentLoanError,
  studentLoanLogin,
  type LoanBalance,
  type StudentLoanState,
} from '../store/persistence';
import { useAppStore } from '../store/useAppStore';
import { useData } from '../store/useBudgetStore';

const whenFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (iso: string) => whenFormat.format(new Date(iso));
const day = (iso: string) => dayFormat.format(new Date(iso));

const repaid = (b: LoanBalance) =>
  b.salaryRepayments === null && b.directRepayments === null ? null : (b.salaryRepayments ?? 0) + (b.directRepayments ?? 0);

function BalanceChart({ history, currency }: { history: LoanBalance[]; currency: string }) {
  const theme = useChartTheme();
  const points = history.map((b) => ({ when: day(b.fetchedAt), balance: b.balance / 100 }));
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
            Logged in as <strong>{state.username}</strong> until the app restarts.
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
          {state.username && (
            <p className="muted small">Enter your password and secret answer again. They’re forgotten whenever the app restarts.</p>
          )}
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
      <p className="faint small loan-note">
        Your password and secret answer stay in this app’s memory only. They’re never saved to the database or backups,
        so you’ll enter them again after the app restarts. Only the username is saved.
      </p>
    </section>
  );
}

export function StudentLoanPage() {
  const { currency } = useData().settings;
  const showToast = useAppStore((s) => s.showToast);
  const [state, setState] = useState<StudentLoanState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const money = (p: number | null) => (p === null ? '–' : formatMoney(p, currency, true));

  useEffect(() => {
    fetchStudentLoanState().then(setState, (err: Error) => setLoadError(err.message));
  }, []);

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
              <div className="caption">Balance</div>
              <div className="value">{money(latest.balance)}</div>
              <div className="caption">
                {change !== null && change !== 0
                  ? `${money(Math.abs(change))} ${change < 0 ? 'less' : 'more'} than on ${day(previous!.fetchedAt)}`
                  : `Checked ${when(latest.fetchedAt)}`}
              </div>
            </div>
            <div className="stat">
              <div className="caption">Interest rate</div>
              <div className="value">{latest.interestRate === null ? '–' : `${latest.interestRate}%`}</div>
            </div>
            <div className="stat">
              <div className="caption">Repaid{latest.academicYear ? ` in ${latest.academicYear}` : ' this year'}</div>
              <div className="value">{money(repaid(latest))}</div>
              {latest.directRepayments ? (
                <div className="caption">Including {money(latest.directRepayments)} paid directly</div>
              ) : null}
            </div>
            <div className="stat">
              <div className="caption">Interest added{latest.academicYear ? ` in ${latest.academicYear}` : ' this year'}</div>
              <div className="value">{money(latest.interestAdded)}</div>
            </div>
          </div>
          <p className="faint small">Last checked {when(latest.fetchedAt)}.</p>
        </>
      ) : (
        <div className="empty">
          <strong>No balance yet</strong>
          Log in with your Student Finance details below to see your balance.
        </div>
      )}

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
                  <th scope="col">Checked</th>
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
                    <td>{when(b.fetchedAt)}</td>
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
