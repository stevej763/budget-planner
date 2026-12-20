import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { passwordProblem, setPassword } from './auth';
import { countSessions, openDb } from './db';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = resolve(process.env.BUDGET_DB_PATH ?? join(root, 'data', 'budget.db'));
const port = Number(process.env.PORT ?? 5318);
const serveBuilt = process.argv.includes('--serve-built');

/** TRUST_PROXY: unset or "false" for none, "true", a number of proxy hops, or comma-separated proxy addresses. */
function trustProxy(value = ''): boolean | number | string {
  if (value === '' || value === 'false') return false;
  if (value === 'true') return true;
  return /^\d+$/.test(value) ? Number(value) : value;
}

/** Reads a line from the terminal without echoing it, or a plain line when input is piped in. */
function readSecret(prompt: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    return new Promise((done) => {
      const rl = createInterface({ input: stdin });
      rl.once('line', (line) => (done(line), rl.close()));
      rl.once('close', () => done(''));
    });
  }
  process.stdout.write(prompt);
  return new Promise((done, fail) => {
    let text = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const finish = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stdout.write('\n');
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish(), done(text);
        if (ch === '\u0003') return finish(), fail(new Error('Cancelled.'));
        if (ch === '\u007f' || ch === '\b') text = [...text].slice(0, -1).join('');
        else if (ch >= ' ') text += ch;
      }
    };
    stdin.on('data', onData);
  });
}

/** `set-password`: sets the app password and logs everyone out. Safe to run while the server is running. */
async function setPasswordCommand() {
  const db = openDb(dbPath);
  try {
    console.log(`Setting the Budget Planner password for ${dbPath}`);
    const password = await readSecret('New password: ');
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    if (process.stdin.isTTY && (await readSecret('Type it again: ')) !== password) {
      throw new Error('The two passwords didn’t match. Run the command again.');
    }
    const sessions = countSessions(db);
    await setPassword(db, password);
    console.log(`Password set.${sessions ? ' Everyone has been logged out.' : ''}`);
  } finally {
    db.close();
  }
}

if (process.argv[2] === 'set-password') {
  try {
    await setPasswordCommand();
    process.exit(0);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}

const db = openDb(dbPath);
const app = buildApp({
  db,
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
if (serveBuilt) app.log.info(`Open http://localhost:${port}`);
