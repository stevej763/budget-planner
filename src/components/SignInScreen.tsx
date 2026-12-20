import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { signIn, useAuthStore, type Me } from '../store/auth';
import { ChangePasswordForm } from './ChangePasswordForm';

function AuthCard({ overlay, labelledBy, children }: { overlay?: boolean; labelledBy: string; children: ReactNode }) {
  return (
    <div className={overlay ? 'dialog-backdrop' : 'auth-page'}>
      <div className="dialog auth-card" role="dialog" aria-modal={overlay} aria-labelledby={labelledBy}>
        {children}
      </div>
    </div>
  );
}

interface SignInProps {
  /** Shown over the app after a session lapses, rather than as the whole page before it loads. */
  overlay?: boolean;
  onSignedIn?: (me: Me) => void;
}

/** Username and password. As an overlay it keeps the page (and any unsaved changes) underneath. */
export function SignInScreen({ overlay = false, onSignedIn }: SignInProps) {
  const known = useAuthStore((s) => s.me?.username ?? '');
  const [username, setUsername] = useState(known);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => (known ? passwordRef : usernameRef).current?.focus(), [known]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await signIn(username, password);
      setPassword('');
      onSignedIn?.(me);
    } catch (err) {
      setError((err as Error).message);
      passwordRef.current?.select();
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard overlay={overlay} labelledBy="sign-in-title">
      <h2 id="sign-in-title">{overlay ? 'Sign in again' : 'Budget Planner'}</h2>
      <p className="muted">
        {overlay
          ? 'You’ve been signed out. Sign in to carry on; changes you haven’t saved yet will be saved then.'
          : 'Sign in to see your budget.'}
      </p>
      <form className="auth-form" onSubmit={submit}>
        <label className="label">
          Username
          <input
            ref={usernameRef}
            className="field"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="label">
          Password
          <input
            ref={passwordRef}
            className="field"
            type="password"
            autoComplete="current-password"
            required
            aria-invalid={error !== null}
            aria-describedby={error ? 'sign-in-error' : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p id="sign-in-error" role="alert" className="is-over form-message">
            {error}
          </p>
        )}
        <div>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      </form>
    </AuthCard>
  );
}

/** First sign-in, with the default password: a real one must be chosen before anything else. */
export function ChoosePasswordScreen({ onDone }: { onDone: () => void }) {
  return (
    <AuthCard labelledBy="choose-password-title">
      <h2 id="choose-password-title">Choose your password</h2>
      <p className="muted">
        You signed in with the default password. Choose your own to continue; the default stops working once you do.
      </p>
      <ChangePasswordForm currentLabel="Default password" onDone={onDone} />
    </AuthCard>
  );
}
