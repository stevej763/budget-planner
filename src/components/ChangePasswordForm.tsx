import { useState, type FormEvent } from 'react';
import { changePassword } from '../store/auth';

const MIN_LENGTH = 10;

interface Props {
  /** "Default password" on first sign-in. */
  currentLabel?: string;
  submitLabel?: string;
  onDone?: () => void;
}

/** Current password, then the new one twice. Used on first sign-in and in Settings. */
export function ChangePasswordForm({ currentLabel = 'Current password', submitLabel = 'Save password', onDone }: Props) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const mismatch = repeat.length > 0 && next !== repeat;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mismatch) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      setRepeat('');
      setDone(true);
      onDone?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={submit}>
      <label className="label">
        {currentLabel}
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
        New password (at least {MIN_LENGTH} characters)
        <input
          className="field"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_LENGTH}
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </label>
      <label className="label">
        Repeat new password
        <input
          className="field"
          type="password"
          autoComplete="new-password"
          required
          aria-invalid={mismatch}
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
      </label>
      {mismatch && <p className="is-over form-message">The new passwords don’t match.</p>}
      {error && (
        <p role="alert" className="is-over form-message">
          {error}
        </p>
      )}
      {done && !onDone && (
        <p role="status" className="form-message">
          Password changed. Any other devices have been signed out.
        </p>
      )}
      <div>
        <button className="btn btn-primary" type="submit" disabled={busy || mismatch}>
          {busy ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
