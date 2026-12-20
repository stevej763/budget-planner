import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MonthSelect } from '../components/ui';
import { currentMonth, formatMonth } from '../model/months';
import { emptyData, sampleData } from '../model/seed';
import { reminderIcs } from '../model/reminder';
import { api, changePassword, logOut, logOutOthers } from '../store/auth';
import { downloadBackup, downloadFile, restoreBackup } from '../store/backup';
import { SAVE_LABELS, useAppStore } from '../store/useAppStore';
import { useBudgetStore, useData } from '../store/useBudgetStore';

const CURRENCIES = [
  { code: 'GBP', label: 'Pound sterling (£)' },
  { code: 'EUR', label: 'Euro (€)' },
  { code: 'USD', label: 'US dollar ($)' },
];

export function SettingsPage() {
  const data = useData();
  const { updateSettings, mutate } = useBudgetStore();
  const showToast = useAppStore((s) => s.showToast);
  const saveStatus = useAppStore((s) => s.saveStatus);
  const [storage, setStorage] = useState<{ dbPath: string | null; snapshotDir: string | null } | null>(null);
  useEffect(() => {
    api('/api/info')
      .then((r) => r.json())
      .then(setStorage)
      .catch(() => setStorage(null));
  }, []);
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const { currency, startMonth } = data.settings;

  const replaceWith = (next: typeof data, message: string) => {
    mutate((d) => Object.assign(d, next));
    useAppStore.setState({ viewStart: currentMonth() });
    showToast(`${message} Press ⌘Z to undo.`);
  };

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Your budget is saved automatically to a database file on the server.</p>
        </div>
      </div>

      <section className="panel" style={{ display: 'grid', gap: 18, maxWidth: 640 }}>
        <label className="label">
          Currency
          <select
            className="field"
            style={{ width: 240 }}
            value={currency}
            onChange={(e) => updateSettings({ currency: e.target.value })}
          >
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <div className="label">
          Plan starts
          <MonthSelect label="Plan starts" value={startMonth} onChange={(m) => updateSettings({ startMonth: m })} />
          <span className="faint" style={{ fontWeight: 400 }}>
            Savings balances build up from {formatMonth(startMonth, 'long')}, starting from the balances entered on the
            Goals page.
          </span>
        </div>
      </section>

      <h2>Login</h2>
      <AccountPanel />

      <h2>Backups</h2>
      <section className="panel" style={{ display: 'grid', gap: 12, maxWidth: 640 }}>
        <p style={{ margin: 0 }} className="save-line">
          <span className="save-status" data-status={saveStatus}>
            {SAVE_LABELS[saveStatus]}
          </span>
          <span className="muted">Changes save automatically as you make them.</span>
        </p>
        {storage?.dbPath && (
          <dl className="storage-info">
            <dt>Database</dt>
            <dd>
              <code>{storage.dbPath}</code>
            </dd>
            {storage.snapshotDir && (
              <>
                <dt>Daily copies</dt>
                <dd>
                  <code>{storage.snapshotDir}</code>, keeping the last 30 days
                </dd>
              </>
            )}
          </dl>
        )}
        <p style={{ margin: 0 }} className="muted">
          You can also download the whole budget as a single file to keep anywhere and restore later.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={downloadBackup}>
            Download backup
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            Restore from backup
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                setError(null);
                await restoreBackup(file);
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            }}
          />
        </div>
        {error && (
          <p role="alert" className="is-over" style={{ margin: 0, fontSize: 13 }}>
            {error} Choose a file saved with Download backup.
          </p>
        )}
      </section>

      <h2>Monthly reminder</h2>
      <section className="panel" style={{ display: 'grid', gap: 12, maxWidth: 640 }}>
        <p style={{ margin: 0 }} className="muted">
          A repeating calendar event on the last day of every month at 6pm, with a link back here, so you remember to
          confirm bills and check the month ahead.
        </p>
        <div>
          <button
            className="btn"
            onClick={() => {
              downloadFile(
                'budget-reminder.ics',
                reminderIcs({ now: new Date(), appUrl: `${location.origin}/#/budget` }),
                'text/calendar',
              );
              showToast('Reminder downloaded. Open it to add it to your calendar.');
            }}
          >
            Add to my calendar
          </button>
        </div>
        <p style={{ margin: 0 }} className="faint small">
          On a Mac, opening the file adds it to Calendar. For Google Calendar, use Settings, then Import.
        </p>
      </section>

      <h2>Tour</h2>
      <section className="panel" style={{ display: 'grid', gap: 12, maxWidth: 640 }}>
        <p style={{ margin: 0 }} className="muted">
          A one-minute walk through where to add income, spending, recurring items and goals.
        </p>
        <div>
          <button className="btn" onClick={() => useAppStore.getState().startTour()}>
            Show the tour again
          </button>
        </div>
      </section>

      <h2>Start over</h2>
      <section className="panel" style={{ display: 'grid', gap: 12, maxWidth: 640 }}>
        <p style={{ margin: 0 }} className="muted">
          Replace everything with an example budget to explore, or with a blank one to fill in yourself. You can undo
          this straight afterwards.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => replaceWith(sampleData(currentMonth()), 'Example budget loaded.')}>
            Load example budget
          </button>
          <button className="btn btn-danger" onClick={() => replaceWith(emptyData(currentMonth()), 'Budget cleared.')}>
            Clear everything
          </button>
        </div>
      </section>
    </div>
  );
}

const MIN_PASSWORD = 10;

/** Change the app password, and log out this device or every other one. */
function AccountPanel() {
  const showToast = useAppStore((s) => s.showToast);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const mismatch = again !== '' && again !== next;
  const tooShort = next !== '' && [...next].length < MIN_PASSWORD;

  const ended = (n: number) => (n === 0 ? 'No other devices were logged in.' : `${n} other ${n === 1 ? 'device was' : 'devices were'} logged out.`);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mismatch || tooShort) return;
    setBusy(true);
    setError(null);
    try {
      const n = await changePassword(current, next);
      setCurrent('');
      setNext('');
      setAgain('');
      showToast(`Password changed. ${ended(n)}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" style={{ display: 'grid', gap: 16, maxWidth: 640 }}>
      <p style={{ margin: 0 }} className="muted">
        You stay logged in on each device for 30 days after you last use it. Log out on shared computers.
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          className="btn"
          onClick={async () => {
            await logOut().catch(() => undefined);
            location.reload();
          }}
        >
          Log out
        </button>
        <button
          className="btn"
          onClick={() =>
            logOutOthers().then(
              (n) => showToast(ended(n)),
              (err: Error) => showToast(err.message),
            )
          }
        >
          Log out other devices
        </button>
      </div>

      <form className="account-form" onSubmit={submit} aria-labelledby="change-password-title">
        <h3 id="change-password-title" style={{ margin: 0 }}>
          Change password
        </h3>
        <input type="text" name="username" autoComplete="username" value="budget" readOnly hidden />
        <label className="label">
          Current password
          <input
            className="field"
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </label>
        <label className="label">
          New password
          <input
            className="field"
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={tooShort}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <span className="hint">At least {MIN_PASSWORD} characters. Other devices will be logged out.</span>
        </label>
        <label className="label">
          New password again
          <input
            className="field"
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={mismatch}
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
          {mismatch && <span className="hint is-over">The new passwords don’t match.</span>}
        </label>
        {error && (
          <p role="alert" className="is-over" style={{ margin: 0, fontSize: 13 }}>
            {error}
          </p>
        )}
        <div>
          <button className="btn btn-primary" type="submit" disabled={busy || !current || !next || mismatch || tooShort}>
            {busy ? 'Changing…' : 'Change password'}
          </button>
        </div>
      </form>
    </section>
  );
}
