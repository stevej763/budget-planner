import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { authConfigProblem, DEFAULT_SESSION_MS, parseDuration, resetPassword } from './auth';
import { countSessions, getPasswordHash, openDb } from './db';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = resolve(process.env.BUDGET_DB_PATH ?? join(root, 'data', 'budget.db'));
const port = Number(process.env.PORT ?? 5318);
const serveBuilt = process.argv.includes('--serve-built');

/** Private network ranges: a reverse proxy elsewhere on the home network is trusted by default, as in Folio. */
const PRIVATE_NETWORKS = '127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7';

/** TRUST_PROXY: unset for private network addresses, "false" for none, "true", a number of hops, or addresses. */
function trustProxy(value = ''): boolean | number | string {
  if (value === '') return PRIVATE_NETWORKS;
  if (value === 'false') return false;
  if (value === 'true') return true;
  return /^\d+$/.test(value) ? Number(value) : value;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/**
 * `reset-password`: for a forgotten password. Forgets it and signs everyone out, so APP_DEFAULT_PASSWORD signs
 * in again to choose a new one. Safe to run while the server is running.
 */
if (process.argv[2] === 'reset-password') {
  const db = openDb(dbPath);
  if (getPasswordHash(db) === null && countSessions(db) === 0) {
    console.log(`No password is set for ${dbPath}. Sign in with APP_USERNAME and APP_DEFAULT_PASSWORD to choose one.`);
  } else {
    resetPassword(db);
    console.log(`Password reset for ${dbPath}. Everyone has been signed out.`);
    console.log('Sign in with APP_USERNAME and APP_DEFAULT_PASSWORD to choose a new password.');
  }
  db.close();
  process.exit(0);
}

const username = process.env.APP_USERNAME;
const defaultPassword = process.env.APP_DEFAULT_PASSWORD;
const problem = authConfigProblem(username, defaultPassword);
if (problem) fail(problem);

const sessionMs = process.env.SESSION_TIMEOUT ? parseDuration(process.env.SESSION_TIMEOUT) : DEFAULT_SESSION_MS;
if (sessionMs === null) fail('SESSION_TIMEOUT must be a number of days, hours or minutes, like 14d, 12h or 90m.');

const db = openDb(dbPath);
const app = buildApp({
  db,
  auth: { username: username!.trim(), defaultPassword: defaultPassword!, sessionMs },
  dbPath,
  snapshotDir: join(dirname(dbPath), 'backups'),
  staticDir: serveBuilt ? join(root, 'dist') : undefined,
  logger: true,
  trustProxy: trustProxy(process.env.TRUST_PROXY),
  allowedOrigins: (process.env.BUDGET_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
});

const shutdown = async () => {
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: process.env.HOST ?? '127.0.0.1', port });
app.log.info(`Budget database: ${dbPath}`);
if (getPasswordHash(db) === null) {
  app.log.warn(`No password set yet: sign in as '${username!.trim()}' with APP_DEFAULT_PASSWORD and choose your password.`);
}
if (serveBuilt) app.log.info(`Open http://localhost:${port}`);
