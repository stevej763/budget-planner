import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  addSession,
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
 * Login for the whole app: one password, no usernames.
 *
 * - The password is stored only as a scrypt hash (`meta.passwordHash`). It is set from the command line
 *   (`set-password`, see index.ts) or changed in Settings, never by a first visitor.
 * - Logging in issues a random session token in an HttpOnly, SameSite=Strict cookie (Secure over HTTPS).
 *   Only its SHA-256 is stored, in `sessions`. Sessions last SESSION_DAYS and are extended as they're used.
 * - Every /api route needs a session unless it is marked `config: { public: true }`.
 * - Requests that change something must come from this app's own pages: a cross-site `Origin` or
 *   `Sec-Fetch-Site` is refused.
 * - Wrong passwords are limited per address and overall (LoginLimiter).
 */

export const SESSION_COOKIE = 'budget_session';
export const SESSION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A session's expiry is pushed back at most this often, so ordinary requests don't all write to the database. */
const TOUCH_EVERY_MS = 60 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 1024;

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

/** Why a new password can't be used, or null if it's fine. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || [...password].length < MIN_PASSWORD_LENGTH) {
    return `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) return 'That password is too long.';
  return null;
}

/** Sets the app password and ends every session, so anyone logged in with the old one has to log in again. */
export async function setPassword(db: Db, password: string) {
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  setPasswordHash(db, await hashPassword(password));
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
  // Behind a reverse proxy this needs TRUST_PROXY, so the server believes X-Forwarded-Proto.
  if (req.protocol === 'https') attrs.push('Secure');
  reply.header('Set-Cookie', attrs.join('; '));
}

declare module 'fastify' {
  interface FastifyRequest {
    /** The SHA-256 of this request's session token, once the auth hook has checked it. */
    sessionHash: string | null;
  }
  interface FastifyContextConfig {
    /** Reachable without logging in. */
    public?: boolean;
  }
}

export interface AuthOptions {
  /** Extra origins (`https://budget.example`) allowed to send changes, for a proxy that doesn't pass on `Host`. */
  allowedOrigins?: string[];
  now?: () => number;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function authRoutes(app: FastifyInstance, db: Db, { allowedOrigins = [], now = Date.now }: AuthOptions = {}) {
  const limiter = new LoginLimiter(now);
  const iso = (ms: number) => new Date(ms).toISOString();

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
    if (t - Date.parse(session.lastSeen) >= TOUCH_EVERY_MS) touchSession(db, tokenHash, iso(t), iso(t + SESSION_DAYS * DAY_MS));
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
    if (!req.sessionHash && !req.routeOptions.config.public) {
      return reply.code(401).send({ error: 'Log in to continue.' });
    }
  });

  const startSession = (req: FastifyRequest, reply: FastifyReply) => {
    const t = now();
    deleteExpiredSessions(db, iso(t));
    const token = randomBytes(32).toString('base64url');
    addSession(db, { tokenHash: hashToken(token), createdAt: iso(t), lastSeen: iso(t), expiresAt: iso(t + SESSION_DAYS * DAY_MS) });
    setSessionCookie(req, reply, token, (SESSION_DAYS * DAY_MS) / 1000);
    return hashToken(token);
  };

  /**
   * Checks a password against the stored one, counting wrong guesses. Sends the error reply and returns false if not.
   * `wrongCode` is 401 for logging in, but 403 when changing the password: the client reads 401 as "logged out".
   */
  const checkPassword = async (req: FastifyRequest, reply: FastifyReply, password: unknown, wrongCode: number): Promise<boolean> => {
    const wait = limiter.waitFor(req.ip);
    if (wait > 0) {
      const minutes = Math.ceil(wait / 60_000);
      reply.code(429).header('Retry-After', Math.ceil(wait / 1000));
      reply.send({ error: `Too many wrong passwords. Wait ${minutes} minute${minutes === 1 ? '' : 's'} and try again.` });
      return false;
    }
    const stored = getPasswordHash(db);
    if (!stored) {
      reply.code(409).send({ error: 'No password has been set yet. Set one on the server with the set-password command, then try again.' });
      return false;
    }
    if (typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH || !(await verifyPassword(password, stored))) {
      limiter.fail(req.ip);
      req.log.warn('Wrong password');
      reply.code(wrongCode).send({ error: 'That password isn’t right. Try again.' });
      return false;
    }
    limiter.succeed(req.ip);
    return true;
  };

  app.get('/api/auth/status', { config: { public: true } }, async (req) => ({
    authenticated: req.sessionHash !== null,
    passwordSet: getPasswordHash(db) !== null,
  }));

  app.post('/api/auth/login', { config: { public: true } }, async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!(await checkPassword(req, reply, body.password, 401))) return reply;
    if (req.sessionHash) deleteSession(db, req.sessionHash);
    startSession(req, reply);
    return { authenticated: true, passwordSet: true };
  });

  app.post('/api/auth/logout', { config: { public: true } }, async (req, reply) => {
    if (req.sessionHash) deleteSession(db, req.sessionHash);
    setSessionCookie(req, reply, '', 0);
    return { authenticated: false, passwordSet: getPasswordHash(db) !== null };
  });

  app.post('/api/auth/logout-others', async (req) => ({ ended: deleteOtherSessions(db, req.sessionHash) }));

  app.post('/api/auth/password', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!(await checkPassword(req, reply, body.current, 403))) return reply;
    const problem = passwordProblem(body.next);
    if (problem) return reply.code(400).send({ error: problem });
    setPasswordHash(db, await hashPassword(body.next as string));
    return { ended: deleteOtherSessions(db, req.sessionHash) };
  });
}