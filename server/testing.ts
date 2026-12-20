import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { hashPassword } from './auth';
import { getPasswordHash, setPasswordHash, type Db } from './db';

/** Test helpers: not a test file itself. */

export const TEST_PASSWORD = 'correct horse battery';

// scrypt is slow on purpose, so tests share one hash.
let testHash: Promise<string> | undefined;

/** Sets TEST_PASSWORD on `db` if it has no password yet. */
export async function ensureTestPassword(db: Db) {
  if (!getPasswordHash(db)) setPasswordHash(db, await (testHash ??= hashPassword(TEST_PASSWORD)));
}

export const sessionCookie = (res: LightMyRequestResponse) => String(res.headers['set-cookie']).split(';')[0];

/** Logs `app` in, and makes its `inject` send the session cookie from then on. */
export async function loggedIn<T extends FastifyInstance>(app: T, db: Db, cookie?: string): Promise<T> {
  await ensureTestPassword(db);
  if (!cookie) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: TEST_PASSWORD } });
    if (res.statusCode !== 200) throw new Error(`Test login failed: ${res.body}`);
    cookie = sessionCookie(res);
  }
  const inject = app.inject.bind(app) as (opts: InjectOptions) => Promise<LightMyRequestResponse>;
  return Object.assign(app, {
    inject: (opts: InjectOptions) => inject({ ...opts, headers: { cookie, ...opts.headers } }),
  });
}
