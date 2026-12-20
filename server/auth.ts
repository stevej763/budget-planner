import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  addSession,
  clearPasswordHash,
  deleteExpiredSessions,
  deleteOtherSessions,
  deleteSession,
  getPasswordHash,
  getSession,
  setPasswordHash,
  touchSession,
  type Db,
} from './db';

/**
 * Single-user login, always on. It works like the Folio app's:
 *
 * - The username and a default password come from the environment (APP_USERNAME, APP_DEFAULT_PASSWORD), and
 *   the server won't start without them.
 * - While no password is stored (first start, or after `reset-password`), the default password signs in to a
 *   session that may only choose a real password. Every other /api route answers 403 until it does. Once a
 *   password is stored, only it signs in.
 * - The password is stored only as a scrypt hash (`meta.passwordHash`). Changing it ends every other session.
 * - Signing in issues a random session token in an HttpOnly, SameSite=Strict cookie (Secure over HTTPS).
 *   Only its SHA-256 is stored, in `sessions`. Sessions end after `sessionMs` without use.
 * - Every /api route needs a session unless it is marked `config: { public: true }`.
 * - Requests that change something must come from this app's own pages: a cross-site `Origin` or
 *   `Sec-Fetch-Site` is refused.
 * - Wrong passwords are limited per address and overall (LoginLimiter).
 */

export const SESSION_COOKIE = 'budget_session';
const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_SESSION_MS = 14 * DAY_MS;
/** A session's expiry is pushed back at most this often, so ordinary requests don't all write to the database. */
const TOUCH_EVERY_MS = 60 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 10;
const MAX_FIELD_LENGTH = 1024;

export interface AuthConfig {
  /** APP_USERNAME: the one account's username. */
  username: string;
  /** APP_DEFAULT_PASSWORD: signs in only while no password is stored, and only to choose one. */
  defaultPassword: string;
  /** How long a session lasts without being used (SESSION_TIMEOUT). */
  sessionMs?: number;
}

/** Why the login settings can't be used, or null if they're fine. The server refuses to start otherwise. */
export function authConfigProblem(username: string | undefined, defaultPassword: string | undefined): string | null {
  if (!username?.trim()) return 'APP_USERNAME is not set. Set it in .env: it is the username you sign in with.';
  if (!defaultPassword?.trim()) {
    return 'APP_DEFAULT_PASSWORD is not set. Set it in .env: on first start it gets you past the login screen so you can choose your real password.';
  }
  return null;
}

/** SESSION_TIMEOUT: a number with d, h or m, like "14d". */
export function parseDuration(value: string): number | null {
  const m = /^(\d+)([dhm])$/.exec(value.trim());
  if (!m || Number(m[1]) === 0) return null;
  return Number(m[1]) * { d: DAY_MS, h: 60 * 60 * 1000, m: 60 * 1000 }[m[2] as 'd' | 'h' | 'm'];
}

// ---- Password hashing ----

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 32 };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFC'), salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

const maxmem = (N: number, r: number) => 256 * N * r;

/** Encodes as `scrypt$N$r$p$salt$hash` (base64url), so the cost can be raised later without breaking old hashes. */
export async function hashPassword(password: string): Promise<string> {
  const { N, r, p, keylen } = SCRYPT;
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, keylen, { N, r, p, maxmem: maxmem(N, r) });
  return ['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = encoded.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const N = Number(n);
  const R = Number(r);
  const key = await scrypt(password, Buffer.from(salt, 'base64url'), expected.length, { N, r: R, p: Number(p), maxmem: maxmem(N, R) });
  return timingSafeEqual(key, expected);
}

/** Compares without leaking where two strings differ. */
function sameText(a: string, b: string) {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Why a new password can't be used, or null if it's fine. */
export function newPasswordProblem(password: unknown, config: AuthConfig): string | null {
  if (typeof password !== 'string' || [...password].length < MIN_PASSWORD_LENGTH) {
    return `The new password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password.length > MAX_FIELD_LENGTH) return 'The new password is too long.';
  if (password === config.defaultPassword) return 'The new password can’t be the default password.';
  if (password.toLowerCase().includes(config.username.toLowerCase())) return 'The new password can’t contain the username.';
  return null;
}

/**
 * `reset-password`: forgets the stored password and ends every session, so the default password signs in again
 * to choose a new one. For when the password is forgotten.
 */
export function resetPassword(db: Db) {
  clearPasswordHash(db);
  deleteOtherSessions(db);
}

// ---- Wrong-password limits ----

/**
 * Counts wrong passwords in a sliding window: per address, plus an overall cap so many addresses can't share
 * the work of guessing. A correct password clears that address's count.
 */
export class LoginLimiter {
  private failures = new Map<string, number[]>();
  private all: number[] = [];

  constructor(
    private readonly now: () => number,
    readonly perAddress = 5,
    readonly overall = 20,
    readonly windowMs = 15 * 60 * 1000,
  ) {}

  private recent(times: number[]) {
    const since = this.now() - this.windowMs;
    return times.filter((t) => t > since);
  }

  /** Milliseconds until `address` may try again, or 0. */
  waitFor(address: string): number {
    const mine = this.recent(this.failures.get(address) ?? []);
    if (mine.length) this.failures.set(address, mine);
    else this.failures.delete(address);
    this.all = this.recent(this.all);
    const until = (times: number[], limit: number) =>
      times.length >= limit ? times[times.length - limit] + this.windowMs - this.now() : 0;
    return Math.max(until(mine, this.perAddress), until(this.all, this.overall), 0);
  }

  fail(address: string) {
    const t = this.now();
    this.failures.set(address, [...(this.failures.get(address) ?? []), t]);
    this.all.push(t);
  }

  succeed(address: string) {
    this.failures.delete(address);
  }
}

// ---- Sessions ----

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function readCookie(req: FastifyRequest, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim() || null;
  }
  return null;
}

function setSessionCookie(req: FastifyRequest, reply: FastifyReply, token: string, maxAgeSeconds: number) {
  const attrs = [`${SESSION_COOKIE}=${token}`, 'Path=/', `Max-Age=${maxAgeSeconds}`, 'HttpOnly', 'SameSite=Strict'];
  // Behind a reverse proxy this relies on trusting it (TRUST_PROXY), so the server believes X-Forwarded-Proto.
  if (req.protocol === 'https') attrs.push('Secure');
  reply.header('Set-Cookie', attrs.join('; '));
}

declare module 'fastify' {
  interface FastifyRequest {
    /** The SHA-256 of this request's session token, once the auth hook has checked it. */
    sessionHash: string | null;
  }
  interface FastifyContextConfig {
    /** Reachable without signing in. */
    public?: boolean;
    /** Reachable by a session signed in with the default password, which may only choose a real one. */
    beforePasswordSet?: boolean;
  }
}

export interface AuthOptions {
  /** Extra origins (`https://budget.example`) allowed to send changes, for a proxy that doesn't pass on `Host`. */
  allowedOrigins?: string[];
  now?: () => number;
}

/** What /api/auth/me and sign-in answer. */
export interface Me {
  username: string;
  /** Signed in with the default password: a real one must be chosen before anything else. */
  passwordChangeRequired: boolean;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function authRoutes(app: FastifyInstance, db: Db, config: AuthConfig, { allowedOrigins = [], now = Date.now }: AuthOptions = {}) {
  const problem = authConfigProblem(config.username, config.defaultPassword);
  if (problem) throw new Error(problem);
  const sessionMs = config.sessionMs ?? DEFAULT_SESSION_MS;
  const limiter = new LoginLimiter(now);
  const iso = (ms: number) => new Date(ms).toISOString();
  const me = (): Me => ({ username: config.username, passwordChangeRequired: getPasswordHash(db) === null });

  /** The session this request carries, extended if it's due, or null. */
  const currentSession = (req: FastifyRequest): string | null => {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) return null;
    const tokenHash = hashToken(token);
    const session = getSession(db, tokenHash);
    if (!session) return null;
    const t = now();
    if (Date.parse(session.expiresAt) <= t) {
      deleteSession(db, tokenHash);
      return null;
    }
    if (t - Date.parse(session.lastSeen) >= TOUCH_EVERY_MS) touchSession(db, tokenHash, iso(t), iso(t + sessionMs));
    return tokenHash;
  };

  const sameOrigin = (req: FastifyRequest) => {
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return false;
    const origin = req.headers.origin;
    if (!origin) return true; // not sent by browsers for same-origin GETs, nor by tools like curl
    if (allowedOrigins.includes(origin)) return true;
    try {
      return new URL(origin).host === req.host;
    } catch {
      return false;
    }
  };

  app.decorateRequest('sessionHash', null);

  app.addHook('onRequest', async (req, reply) => {
    const route = req.routeOptions.url;
    if (!route?.startsWith('/api/')) return; // the app's own files, and 404s
    if (!SAFE_METHODS.has(req.method) && !sameOrigin(req)) {
      return reply.code(403).send({ error: 'This request came from another site, so it was refused.' });
    }
    req.sessionHash = currentSession(req);
    const { config: routeConfig } = req.routeOptions;
    if (routeConfig.public) return;
    if (!req.sessionHash) return reply.code(401).send({ error: 'Sign in to continue.' });
    if (getPasswordHash(db) === null && !routeConfig.beforePasswordSet) {
      return reply.code(403).send({ error: 'Choose your password first.' });
    }
  });

  const startSession = (req: FastifyRequest, reply: FastifyReply) => {
    const t = now();
    deleteExpiredSessions(db, iso(t));
    const token = randomBytes(32).toString('base64url');
    addSession(db, { tokenHash: hashToken(token), createdAt: iso(t), lastSeen: iso(t), expiresAt: iso(t + sessionMs) });
    setSessionCookie(req, reply, token, Math.floor(sessionMs / 1000));
  };

  /** Refuses with 429 while this address (or everyone) has had too many wrong passwords. */
  const lockedOut = (req: FastifyRequest, reply: FastifyReply): boolean => {
    const wait = limiter.waitFor(req.ip);
    if (wait <= 0) return false;
    const minutes = Math.ceil(wait / 60_000);
    reply.code(429).header('Retry-After', Math.ceil(wait / 1000));
    reply.send({ error: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` });
    return true;
  };

  /** The stored password, or the default while none is stored. */
  const passwordMatches = async (password: unknown): Promise<boolean> => {
    if (typeof password !== 'string' || password.length > MAX_FIELD_LENGTH) return false;
    const stored = getPasswordHash(db);
    return stored ? verifyPassword(password, stored) : sameText(password, config.defaultPassword);
  };

  /** Who is signed in, and whether they must replace the default password; 401 without a session. */
  app.get('/api/auth/me', { config: { public: true } }, async (req, reply) =>
    req.sessionHash ? me() : reply.code(401).send({ error: 'Sign in to continue.' }),
  );

  app.post('/api/auth/login', { config: { public: true } }, async (req, reply) => {
    if (lockedOut(req, reply)) return reply;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const userOk = typeof body.username === 'string' && sameText(body.username, config.username);
    // The password is checked even for a wrong username, so the answer takes as long either way.
    const passwordOk = await passwordMatches(body.password);
    if (!userOk || !passwordOk) {
      limiter.fail(req.ip);
      req.log.warn('Failed sign-in');
      return reply.code(401).send({ error: 'Wrong username or password.' });
    }
    limiter.succeed(req.ip);
    if (req.sessionHash) deleteSession(db, req.sessionHash);
    startSession(req, reply);
    return me();
  });

  app.post('/api/auth/logout', { config: { public: true } }, async (req, reply) => {
    if (req.sessionHash) deleteSession(db, req.sessionHash);
    setSessionCookie(req, reply, '', 0);
    return reply.code(204).send();
  });

  /** Sets a new password. This session carries on with full access; every other session is ended. */
  app.post('/api/auth/password', { config: { beforePasswordSet: true } }, async (req, reply) => {
    if (lockedOut(req, reply)) return reply;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!(await passwordMatches(body.currentPassword))) {
      limiter.fail(req.ip);
      return reply.code(400).send({ error: 'Current password is wrong.' });
    }
    const problem = newPasswordProblem(body.newPassword, config);
    if (problem) return reply.code(400).send({ error: problem });
    setPasswordHash(db, await hashPassword(body.newPassword as string));
    deleteOtherSessions(db, req.sessionHash);
    req.log.info('Password changed');
    return me();
  });
}
