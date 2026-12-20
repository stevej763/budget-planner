import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { hashPassword, type AuthConfig } from './auth';
import { getPasswordHash, setPasswordHash, type Db } from './db';

/** Test helpers: not a test file itself. */

export const TEST_AUTH: AuthConfig = { username: 'stevej', defaultPassword: 'first-login-key' };
/** The password "chosen" after the first sign-in. */
export const TEST_PASSWORD = 'correct horse battery';

// scrypt is slow on purpose, so tests share one hash.
let testHash: Promise<string> | undefined;

/** Stores TEST_PASSWORD on `db`, as if it had been chosen after the first sign-in, unless one is stored already. */
export async function ensureTestPassword(db: Db) {
  if (!getPasswordHash(db)) setPasswordHash(db, await (testHash ??= hashPassword(TEST_PASSWORD)));
}

export const sessionCookie = (res: LightMyRequestResponse) => String(res.headers['set-cookie']).split(';')[0];

export const signIn = (app: FastifyInstance, password = TEST_PASSWORD, username = TEST_AUTH.username, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password }, headers });

/** Signs `app` in with a chosen password, and makes its `inject` send the session cookie from then on. */
export async function loggedIn<T extends FastifyInstance>(app: T, db: Db, cookie?: string): Promise<T> {
  await ensureTestPassword(db);
  if (!cookie) {
    const res = await signIn(app);
    if (res.statusCode !== 200) throw new Error(`Test sign-in failed: ${res.body}`);
    cookie = sessionCookie(res);
  }
  const inject = app.inject.bind(app) as (opts: InjectOptions) => Promise<LightMyRequestResponse>;
  return Object.assign(app, {
    inject: (opts: InjectOptions) => inject({ ...opts, headers: { cookie, ...opts.headers } }),
  });
}
