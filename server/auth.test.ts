import { describe, expect, it } from 'vitest';
import { buildApp, type AppOptions } from './app';
import { hashPassword, LoginLimiter, passwordProblem, SESSION_COOKIE, setPassword, verifyPassword } from './auth';
import { countSessions, getPasswordHash, openDb } from './db';
import { ensureTestPassword, loggedIn, sessionCookie, TEST_PASSWORD } from './testing';

const DAY = 24 * 60 * 60 * 1000;

function setup(opts: Partial<AppOptions> = {}) {
  const clock = { t: Date.parse('2026-12-20T12:00:00Z') };
  const db = openDb(':memory:');
  const app = buildApp({ db, now: () => clock.t, ...opts });
  const login = (password = TEST_PASSWORD, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: { password }, headers });
  return { db, app, clock, login };
}

/** Every route the app serves, as [method, url], read from Fastify's route tree. */
async function allRoutes(app: ReturnType<typeof buildApp>): Promise<[string, string][]> {
  await app.ready();
  const stack: string[] = [];
  const routes: [string, string][] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = /^([│ ]*)[├└]── (\S+)(?: \(([^)]+)\))?/.exec(line);
    if (!m) continue;
    const depth = m[1].length / 4;
    stack.length = depth;
    stack.push((stack[depth - 1] ?? '') + m[2]);
    for (const method of m[3]?.split(', ') ?? []) routes.push([method, stack[depth]]);
  }
  return routes;
}

describe('passwords', () => {
  it('hashes with a salt and checks only the right password', async () => {
    const a = await hashPassword('a long passphrase');
    const b = await hashPassword('a long passphrase');
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('passphrase');
    expect(await verifyPassword('a long passphrase', a)).toBe(true);
    expect(await verifyPassword('a long passphrasE', a)).toBe(false);
    expect(await verifyPassword('a long passphrase', 'garbage')).toBe(false);
  });

  it('asks for at least 10 characters', () => {
    expect(passwordProblem('short')).toMatch(/at least 10/);
    expect(passwordProblem(42)).toMatch(/at least 10/);
    expect(passwordProblem('ten chars!')).toBeNull();
  });

  it('setPassword refuses a short password and logs everyone out', async () => {
    const { db, login } = setup();
    await ensureTestPassword(db);
    await login();
    expect(countSessions(db)).toBe(1);
    await expect(setPassword(db, 'short')).rejects.toThrow(/at least 10/);
    await setPassword(db, 'a brand new password');
    expect(countSessions(db)).toBe(0);
    expect(await verifyPassword('a brand new password', getPasswordHash(db)!)).toBe(true);
  });
});

describe('login', () => {
  it('guards every API route except health, status, login and logout', async () => {
    const { app } = setup();
    const open = ['GET /api/health', 'HEAD /api/health', 'GET /api/auth/status', 'HEAD /api/auth/status', 'POST /api/auth/login', 'POST /api/auth/logout'];
    const routes = await allRoutes(app);
    expect(routes.length).toBeGreaterThan(15);
    for (const [method, url] of routes) {
      const res = await app.inject({ method: method as 'GET', url, payload: method === 'GET' || method === 'HEAD' ? undefined : {} });
      if (open.includes(`${method} ${url}`)) expect(res.statusCode, `${method} ${url}`).not.toBe(401);
      else expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('says only ok on the public health check', async () => {
    const { app } = setup();
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json()).toEqual({ ok: true });
  });

  it('explains when no password has been set', async () => {
    const { app, login } = setup();
    expect((await app.inject({ method: 'GET', url: '/api/auth/status' })).json()).toEqual({ authenticated: false, passwordSet: false });
    const res = await login();
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/set-password/);
  });

  it('logs in with the right password and sets a locked-down cookie', async () => {
    const { db, app, login } = setup();
    await ensureTestPassword(db);
    expect((await login('not the password')).statusCode).toBe(401);
    const res = await login();
    expect(res.statusCode).toBe(200);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[\\w-]{43}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict$`));
    // Only a hash of the token is stored.
    const token = sessionCookie(res).split('=')[1];
    expect(JSON.stringify(db.prepare('SELECT * FROM sessions').all())).not.toContain(token);

    const headers = { cookie: sessionCookie(res) };
    expect((await app.inject({ method: 'GET', url: '/api/auth/status', headers })).json()).toEqual({ authenticated: true, passwordSet: true });
    expect((await app.inject({ method: 'GET', url: '/api/budget', headers })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/budget', headers: { cookie: `${SESSION_COOKIE}=made-up` } })).statusCode).toBe(401);
  });

  it('marks the cookie Secure over HTTPS from a trusted proxy only', async () => {
    const proxied = { 'x-forwarded-proto': 'https' };
    const plain = setup();
    await ensureTestPassword(plain.db);
    expect(String((await plain.login(TEST_PASSWORD, proxied)).headers['set-cookie'])).not.toMatch(/Secure/);
    const trusted = setup({ trustProxy: true });
    await ensureTestPassword(trusted.db);
    expect(String((await trusted.login(TEST_PASSWORD, proxied)).headers['set-cookie'])).toMatch(/; Secure$/);
  });

  it('logs out', async () => {
    const { db, app } = setup();
    await loggedIn(app, db);
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout' });
    expect(res.json()).toEqual({ authenticated: false, passwordSet: true });
    expect(String(res.headers['set-cookie'])).toMatch(/Max-Age=0/);
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).statusCode).toBe(401);
  });

  it('keeps sessions across restarts, extends them while used and ends them after 30 idle days', async () => {
    const { db, clock, login } = setup();
    await ensureTestPassword(db);
    const cookie = sessionCookie(await login());
    const restarted = buildApp({ db, now: () => clock.t });
    const status = () => restarted.inject({ method: 'GET', url: '/api/auth/status', headers: { cookie } }).then((r) => r.json().authenticated);
    expect(await status()).toBe(true);
    clock.t += 25 * DAY;
    expect(await status()).toBe(true); // used on day 25, so it now lasts until day 55
    clock.t += 25 * DAY;
    expect(await status()).toBe(true);
    clock.t += 31 * DAY;
    expect(await status()).toBe(false);
    expect(countSessions(db)).toBe(0);
  });

  it('limits wrong passwords, per address and overall', async () => {
    const { db, login, clock } = setup();
    await ensureTestPassword(db);
    for (let i = 0; i < 5; i++) expect((await login('wrong password')).statusCode).toBe(401);
    const blocked = await login();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error).toBe('Too many wrong passwords. Wait 15 minutes and try again.');
    expect(blocked.headers['retry-after']).toBe('900');
    clock.t += 15 * 60 * 1000;
    expect((await login()).statusCode).toBe(200);
  });

  it('LoginLimiter caps guesses spread across addresses', () => {
    let t = 0;
    const limiter = new LoginLimiter(() => t);
    for (let i = 0; i < 20; i++) limiter.fail(`10.0.0.${i}`);
    expect(limiter.waitFor('10.0.0.99')).toBe(15 * 60 * 1000);
    t += 15 * 60 * 1000;
    expect(limiter.waitFor('10.0.0.99')).toBe(0);
  });

  it('refuses changes sent from another site', async () => {
    const { db, app } = setup();
    await loggedIn(app, db);
    const save = (headers: Record<string, string>) =>
      app.inject({ method: 'PATCH', url: '/api/prefs', payload: { tutorialDone: true }, headers: { host: 'budget.lan', ...headers } });
    expect((await save({ origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await save({ 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
    expect((await save({ 'sec-fetch-site': 'same-site' })).statusCode).toBe(403);
    expect((await save({ origin: 'null' })).statusCode).toBe(403);
    expect((await save({ origin: 'https://budget.lan', 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200);
    expect((await save({})).statusCode).toBe(200);
  });

  it('accepts origins listed in allowedOrigins', async () => {
    const { db, app } = setup({ allowedOrigins: ['https://budget.example'] });
    await loggedIn(app, db);
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/prefs',
      payload: { tutorialDone: true },
      headers: { host: '127.0.0.1:5318', origin: 'https://budget.example' },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('managing the password and sessions', () => {
  it('changes the password, keeping this session and ending the others', async () => {
    const { db, app, login } = setup();
    await ensureTestPassword(db);
    const other = sessionCookie(await login());
    await loggedIn(app, db);
    const change = (current: string, next: string) => app.inject({ method: 'POST', url: '/api/auth/password', payload: { current, next } });
    expect((await change('wrong password', 'a brand new password')).statusCode).toBe(403);
    expect((await change(TEST_PASSWORD, 'short')).statusCode).toBe(400);
    const res = await change(TEST_PASSWORD, 'a brand new password');
    expect(res.json()).toEqual({ ended: 1 });
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/budget', headers: { cookie: other } })).statusCode).toBe(401);
    expect((await login()).statusCode).toBe(401);
    expect((await login('a brand new password')).statusCode).toBe(200);
  });

  it('logs out other devices', async () => {
    const { db, app, login } = setup();
    await ensureTestPassword(db);
    await login();
    await login();
    await loggedIn(app, db);
    expect((await app.inject({ method: 'POST', url: '/api/auth/logout-others' })).json()).toEqual({ ended: 2 });
    expect(countSessions(db)).toBe(1);
  });

  it('shows where the data lives only after logging in', async () => {
    const { db, app } = setup({ dbPath: '/data/budget.db', snapshotDir: '/data/backups' });
    expect((await app.inject({ method: 'GET', url: '/api/info' })).statusCode).toBe(401);
    await loggedIn(app, db);
    expect((await app.inject({ method: 'GET', url: '/api/info' })).json()).toEqual({ dbPath: '/data/budget.db', snapshotDir: '/data/backups' });
  });
});
