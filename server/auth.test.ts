import { describe, expect, it } from 'vitest';
import { buildApp, CONTENT_SECURITY_POLICY, type AppOptions } from './app';
import { authConfigProblem, hashPassword, LoginLimiter, newPasswordProblem, parseDuration, resetPassword, SESSION_COOKIE, verifyPassword } from './auth';
import { countSessions, getPasswordHash, openDb } from './db';
import { ensureTestPassword, loggedIn, sessionCookie, signIn, TEST_AUTH, TEST_PASSWORD } from './testing';

const DAY = 24 * 60 * 60 * 1000;

function setup(opts: Partial<AppOptions> = {}) {
  const clock = { t: Date.parse('2026-12-20T12:00:00Z') };
  const db = openDb(':memory:');
  const app = buildApp({ db, auth: TEST_AUTH, now: () => clock.t, ...opts });
  return { db, app, clock };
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

const call = (app: ReturnType<typeof buildApp>, method: string, url: string, cookie: string) =>
  app.inject({ method: method as 'GET', url, headers: { cookie }, payload: method === 'GET' || method === 'HEAD' ? undefined : {} });

describe('settings', () => {
  it('needs a username and a default password', () => {
    expect(authConfigProblem('', 'x')).toMatch(/^APP_USERNAME is not set/);
    expect(authConfigProblem('stevej', ' ')).toMatch(/^APP_DEFAULT_PASSWORD is not set/);
    expect(authConfigProblem('stevej', 'first-login-key')).toBeNull();
    expect(() => buildApp({ db: openDb(':memory:'), auth: { username: 'stevej', defaultPassword: '' } })).toThrow(/APP_DEFAULT_PASSWORD/);
  });

  it('reads SESSION_TIMEOUT', () => {
    expect(parseDuration('14d')).toBe(14 * DAY);
    expect(parseDuration('12h')).toBe(12 * 60 * 60 * 1000);
    expect(parseDuration('90m')).toBe(90 * 60 * 1000);
    for (const bad of ['14', '0d', '2w', 'soon']) expect(parseDuration(bad)).toBeNull();
  });
});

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

  it('turns down weak new passwords', () => {
    expect(newPasswordProblem('short', TEST_AUTH)).toBe('The new password must be at least 10 characters.');
    expect(newPasswordProblem(42, TEST_AUTH)).toMatch(/at least 10/);
    expect(newPasswordProblem(TEST_AUTH.defaultPassword, TEST_AUTH)).toBe('The new password can’t be the default password.');
    expect(newPasswordProblem('my-SteveJ-password', TEST_AUTH)).toBe('The new password can’t contain the username.');
    expect(newPasswordProblem(TEST_PASSWORD, TEST_AUTH)).toBeNull();
  });
});

describe('first sign-in', () => {
  it('signs in with the default password only to choose a real one', async () => {
    const { db, app } = setup();
    const res = await signIn(app, TEST_AUTH.defaultPassword);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ username: 'stevej', passwordChangeRequired: true });
    const cookie = sessionCookie(res);

    expect((await call(app, 'GET', '/api/auth/me', cookie)).json()).toEqual({ username: 'stevej', passwordChangeRequired: true });
    expect((await call(app, 'GET', '/api/budget', cookie)).statusCode).toBe(403);
    expect((await call(app, 'GET', '/api/budget', cookie)).json().error).toBe('Choose your password first.');

    const choose = (currentPassword: string, newPassword: string) =>
      app.inject({ method: 'POST', url: '/api/auth/password', headers: { cookie }, payload: { currentPassword, newPassword } });
    expect((await choose(TEST_AUTH.defaultPassword, TEST_AUTH.defaultPassword)).json().error).toMatch(/default password/);
    const chosen = await choose(TEST_AUTH.defaultPassword, TEST_PASSWORD);
    expect(chosen.json()).toEqual({ username: 'stevej', passwordChangeRequired: false });
    expect(await verifyPassword(TEST_PASSWORD, getPasswordHash(db)!)).toBe(true);

    // The same session now has full access, and the default password no longer signs in.
    expect((await call(app, 'GET', '/api/budget', cookie)).statusCode).toBe(200);
    expect((await signIn(app, TEST_AUTH.defaultPassword)).statusCode).toBe(401);
    expect((await signIn(app, TEST_PASSWORD)).statusCode).toBe(200);
  });

  it('can be started again with reset-password', async () => {
    const { db, app } = setup();
    await loggedIn(app, db);
    resetPassword(db);
    expect(getPasswordHash(db)).toBeNull();
    expect(countSessions(db)).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).statusCode).toBe(401);
    expect((await signIn(app, TEST_PASSWORD)).statusCode).toBe(401);
    expect((await signIn(app, TEST_AUTH.defaultPassword)).json().passwordChangeRequired).toBe(true);
  });
});

describe('signing in', () => {
  it('guards every API route except health, me, login and logout', async () => {
    const { db, app } = setup();
    const open = ['GET /api/health', 'HEAD /api/health', 'GET /api/auth/me', 'HEAD /api/auth/me', 'POST /api/auth/login', 'POST /api/auth/logout'];
    const beforePasswordSet = [...open, 'POST /api/auth/password'];
    const routes = await allRoutes(app);
    expect(routes.length).toBeGreaterThan(15);

    // No session: the guard refuses everything but the open routes. (Those may answer 401 themselves, as me
    // does to say nobody is signed in, and login does for a wrong password, so the guard is told apart by
    // its message.)
    // HEAD replies have no body; the only open HEAD route (health) never answers 401.
    const guarded = (method: string, res: { statusCode: number; body: string }) =>
      res.statusCode === 401 && (method === 'HEAD' || res.body.includes('Sign in to continue.'));
    for (const [method, url] of routes) {
      if (url === '/api/auth/me') continue;
      const res = await call(app, method, url, '');
      expect(guarded(method, res), `${method} ${url}`).toBe(!open.includes(`${method} ${url}`));
    }

    // Signed in with the default password: 403 on everything but choosing a password.
    const firstCookie = sessionCookie(await signIn(app, TEST_AUTH.defaultPassword));
    for (const [method, url] of routes) {
      if (url === '/api/auth/logout') continue; // would end the session
      const res = await call(app, method, url, firstCookie);
      if (beforePasswordSet.includes(`${method} ${url}`)) expect(res.statusCode, `${method} ${url}`).not.toBe(403);
      else expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
    await ensureTestPassword(db);
  });

  it('says only ok on the public health check, with security headers', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json()).toEqual({ ok: true });
    expect(res.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('signs in with the right username and password and sets a locked-down cookie', async () => {
    const { db, app } = setup();
    await ensureTestPassword(db);
    expect((await signIn(app, 'not the password')).json().error).toBe('Wrong username or password.');
    expect((await signIn(app, TEST_PASSWORD, 'someone')).statusCode).toBe(401);
    expect((await signIn(app, TEST_PASSWORD, 'Stevej')).statusCode).toBe(401);
    const res = await signIn(app);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ username: 'stevej', passwordChangeRequired: false });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[\\w-]{43}; Path=/; Max-Age=1209600; HttpOnly; SameSite=Strict$`));
    // Only a hash of the token is stored.
    const token = sessionCookie(res).split('=')[1];
    expect(JSON.stringify(db.prepare('SELECT * FROM sessions').all())).not.toContain(token);

    expect((await call(app, 'GET', '/api/budget', sessionCookie(res))).statusCode).toBe(200);
    expect((await call(app, 'GET', '/api/budget', `${SESSION_COOKIE}=made-up`)).statusCode).toBe(401);
  });

  it('marks the cookie Secure over HTTPS from a trusted proxy only', async () => {
    const proxied = { 'x-forwarded-proto': 'https' };
    const plain = setup();
    await ensureTestPassword(plain.db);
    expect(String((await signIn(plain.app, TEST_PASSWORD, 'stevej', proxied)).headers['set-cookie'])).not.toMatch(/Secure/);
    const trusted = setup({ trustProxy: '127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16' });
    await ensureTestPassword(trusted.db);
    expect(String((await signIn(trusted.app, TEST_PASSWORD, 'stevej', proxied)).headers['set-cookie'])).toMatch(/; Secure$/);
  });

  it('signs out', async () => {
    const { db, app } = setup();
    await loggedIn(app, db);
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout' });
    expect(res.statusCode).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/Max-Age=0/);
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).statusCode).toBe(401);
  });

  it('keeps sessions across restarts, extends them while used and ends them after 14 idle days', async () => {
    const { db, clock, app } = setup();
    await ensureTestPassword(db);
    const cookie = sessionCookie(await signIn(app));
    const restarted = buildApp({ db, auth: TEST_AUTH, now: () => clock.t });
    const signedIn = async () => (await call(restarted, 'GET', '/api/auth/me', cookie)).statusCode === 200;
    expect(await signedIn()).toBe(true);
    clock.t += 13 * DAY;
    expect(await signedIn()).toBe(true); // used on day 13, so it now lasts until day 27
    clock.t += 13 * DAY;
    expect(await signedIn()).toBe(true);
    clock.t += 15 * DAY;
    expect(await signedIn()).toBe(false);
    expect(countSessions(db)).toBe(0);
  });

  it('follows SESSION_TIMEOUT', async () => {
    const { db, app, clock } = setup({ auth: { ...TEST_AUTH, sessionMs: 2 * 60 * 60 * 1000 } });
    await ensureTestPassword(db);
    const res = await signIn(app);
    expect(String(res.headers['set-cookie'])).toMatch(/Max-Age=7200;/);
    clock.t += 2 * 60 * 60 * 1000;
    expect((await call(app, 'GET', '/api/budget', sessionCookie(res))).statusCode).toBe(401);
  });

  it('locks an address out for 15 minutes after 5 wrong passwords', async () => {
    const { db, app, clock } = setup();
    await ensureTestPassword(db);
    for (let i = 0; i < 5; i++) expect((await signIn(app, 'wrong password')).statusCode).toBe(401);
    const blocked = await signIn(app);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error).toBe('Too many failed attempts. Try again in 15 minutes.');
    expect(blocked.headers['retry-after']).toBe('900');
    clock.t += 15 * 60 * 1000;
    expect((await signIn(app)).statusCode).toBe(200);
  });

  it('LoginLimiter also caps guesses spread across addresses', () => {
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

describe('changing the password', () => {
  it('keeps this session and ends the others', async () => {
    const { db, app } = setup();
    await ensureTestPassword(db);
    const other = sessionCookie(await signIn(app));
    await loggedIn(app, db);
    const change = (currentPassword: string, newPassword: string) =>
      app.inject({ method: 'POST', url: '/api/auth/password', payload: { currentPassword, newPassword } });
    const wrong = await change('wrong password', 'a brand new password');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toBe('Current password is wrong.');
    expect((await change(TEST_PASSWORD, 'short')).statusCode).toBe(400);
    expect((await change(TEST_PASSWORD, 'a brand new password')).json()).toEqual({ username: 'stevej', passwordChangeRequired: false });
    expect((await app.inject({ method: 'GET', url: '/api/budget' })).statusCode).toBe(200);
    expect((await call(app, 'GET', '/api/budget', other)).statusCode).toBe(401);
    expect((await signIn(app)).statusCode).toBe(401);
    expect((await signIn(app, 'a brand new password')).statusCode).toBe(200);
  });

  it('counts wrong current passwords towards the lockout', async () => {
    const { db, app } = setup();
    await loggedIn(app, db);
    for (let i = 0; i < 5; i++) {
      await app.inject({ method: 'POST', url: '/api/auth/password', payload: { currentPassword: 'guess', newPassword: 'a brand new password' } });
    }
    const res = await app.inject({ method: 'POST', url: '/api/auth/password', payload: { currentPassword: TEST_PASSWORD, newPassword: 'a brand new password' } });
    expect(res.statusCode).toBe(429);
  });
});

describe('storage info', () => {
  it('shows where the data lives only after signing in', async () => {
    const { db, app } = setup({ dbPath: '/data/budget.db', snapshotDir: '/data/backups' });
    expect((await app.inject({ method: 'GET', url: '/api/info' })).statusCode).toBe(401);
    await loggedIn(app, db);
    expect((await app.inject({ method: 'GET', url: '/api/info' })).json()).toEqual({ dbPath: '/data/budget.db', snapshotDir: '/data/backups' });
  });
});
