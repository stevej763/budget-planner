import { create } from 'zustand';

/** Login state, and the fetch wrapper every API call goes through so a lapsed session shows the login screen. */

export interface AuthStatus {
  authenticated: boolean;
  /** False until a password has been set on the server with the set-password command. */
  passwordSet: boolean;
}

/** `locked` is set when the server answers 401 mid-session; App shows the login screen over the page until it clears. */
export const useAuthStore = create<{ locked: boolean }>(() => ({ locked: false }));

/** The session has ended (logged out elsewhere, expired, or the password was changed). */
export class Unauthorized extends Error {
  constructor() {
    super('Log in to continue.');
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

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch('/api/auth/status');
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

/** Throws an Error with a message to show (wrong password, too many tries, no password set). */
export async function logIn(password: string): Promise<void> {
  let res: Response;
  try {
    res = await post('/api/auth/login', { password });
  } catch {
    throw new Error('Couldn’t reach the budget server. Check it’s running and try again.');
  }
  if (!res.ok) throw await errorFrom(res);
  useAuthStore.setState({ locked: false });
}

export async function logOut(): Promise<void> {
  await post('/api/auth/logout');
}

/** Returns how many other sessions were ended. */
export async function logOutOthers(): Promise<number> {
  const res = await api('/api/auth/logout-others', { method: 'POST' });
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()).ended;
}

/** Returns how many other sessions were ended. Throws an Error with a message to show. */
export async function changePassword(current: string, next: string): Promise<number> {
  const res = await api('/api/auth/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ current, next }),
  });
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()).ended;
}
