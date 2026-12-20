import { useEffect, useRef, useState, type FormEvent } from 'react';
import { logIn } from '../store/auth';

interface Props {
  /** Shown over the app after a session lapses, rather than as the whole page before it loads. */
  overlay?: boolean;
  /** False when the server has no password yet: explain how to set one instead of asking for it. */
  passwordSet?: boolean;
  /** Called after logging in. The overlay needs nothing: logging in clears the lock that shows it. */
  onLoggedIn?: () => void;
}

export function LoginScreen({ overlay = false, passwordSet = true, onLoggedIn }: Props) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await logIn(password);
      setPassword('');
      onLoggedIn?.();
    } catch (err) {
      setError((err as Error).message);
      inputRef.current?.select();
    } finally {
      setBusy(false);
    }
  };

  const card = passwordSet ? (
    <form className="dialog login" role="dialog" aria-modal={overlay} aria-labelledby="login-title" onSubmit={submit}>
      <h2 id="login-title">{overlay ? 'Log in again' : 'Budget Planner'}</h2>
      <p className="muted">
        {overlay
          ? 'You’ve been logged out. Log in to carry on. Changes you haven’t saved yet will be saved then.'
          : 'Enter your password to open your budget.'}
      </p>
      {/* A hidden username lets password managers file the password under this app. */}
      <input type="text" name="username" autoComplete="username" value="budget" readOnly hidden />
      <label className="label">
        Password
        <input
          ref={inputRef}
          className="field"
          type="password"
          name="password"
          autoComplete="current-password"
          required
          aria-invalid={error !== null}
          aria-describedby={error ? 'login-error' : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && (
        <p id="login-error" role="alert" className="is-over">
          {error}
        </p>
      )}
      <button className="btn btn-primary" type="submit" disabled={busy || password === ''}>
        {busy ? 'Logging in…' : 'Log in'}
      </button>
    </form>
  ) : (
    <div className="dialog login" role="dialog" aria-labelledby="login-title">
      <h2 id="login-title">Set a password first</h2>
      <p className="muted">
        Budget Planner needs a password before it opens. Set one on the computer running the server, then reload this
        page.
      </p>
      <p>
        With Docker: <code>docker compose exec budget node build/server.js set-password</code>
      </p>
      <p>
        From the project folder: <code>npm run set-password</code>
      </p>
      <button className="btn btn-primary" type="button" onClick={() => location.reload()}>
        Reload
      </button>
    </div>
  );

  return <div className={overlay ? 'dialog-backdrop' : 'login-page'}>{card}</div>;
}
