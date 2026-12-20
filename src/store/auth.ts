import { create } from 'zustand';

/** Sign-in state, and the fetch wrapper every API call goes through so a lapsed session shows the sign-in box. */

export interface Me {
  username: string;
  /** Signed in with the default password: a real one must be chosen before anything else. */
  passwordChangeRequired: boolean;
}

interface AuthState {
  /** Who is signed in, once known. */
  me: Me | null;
  /** Set when the server answers 401 mid-session; App shows the sign-in box over the page until it clears. */
  locked: boolean;
}

export const useAuthStore = create<AuthState>(() => ({ me: null, locked: false }));

/** The session has ended (signed out elsewhere, expired, or the password was changed). */
export class Unauthorized extends Error {
  constructor() {
    super('Sign in to continue.');
  }
}

/** `fetch`, but a 401 locks the app and throws Unauthorized. */
export async function api(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.status === 401) {
    useAuthStore.setState({ locked: true });
    throw new Unauthorized();
  }
  return res;
}

const post = (url: string, body?: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function errorFrom(res: Response): Promise<Error> {
  const body = await res.json().catch(() => ({}));
  return new Error(body.error ?? `Something went wrong (${res.status}). Try again.`);
}

const UNREACHABLE = 'Couldn’t reach the budget server. Check it’s running and try again.';

/** Who is signed in, or null without a session. Throws if the server can't be reached. */
export async function fetchMe(): Promise<Me | null> {
  const res = await fetch('/api/auth/me');
  if (res.status === 401) return null;
  if (!res.ok) throw await errorFrom(res);
  const me: Me = await res.json();
  useAuthStore.setState({ me });
  return me;
}

/** Throws an Error with a message to show (wrong username or password, too many tries). */
export async function signIn(username: string, password: string): Promise<Me> {
  let res: Response;
  try {
    res = await post('/api/auth/login', { username, password });
  } catch {
    throw new Error(UNREACHABLE);
  }
  if (!res.ok) throw await errorFrom(res);
  const me: Me = await res.json();
  useAuthStore.setState({ me, locked: false });
  return me;
}

export async function signOut(): Promise<void> {
  await post('/api/auth/logout');
}

/** Sets a new password; this session carries on and every other one is ended. Throws an Error with a message to show. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<Me> {
  let res: Response;
  try {
    res = await api('/api/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  } catch (err) {
    if (err instanceof Unauthorized) throw err;
    throw new Error(UNREACHABLE);
  }
  if (!res.ok) throw await errorFrom(res);
  const me: Me = await res.json();
  useAuthStore.setState({ me });
  return me;
}
