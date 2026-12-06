import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply } from 'fastify';
import { existsSync } from 'node:fs';
import { validateBudget } from '../src/model/validate';
import {
  addLoanBalance,
  dailySnapshot,
  getSlcUsername,
  listLoanBalances,
  loadBudget,
  loadPrefs,
  saveBudget,
  savePrefs,
  setSlcUsername,
  VersionConflict,
  type Db,
} from './db';
import { fetchStudentLoan, SlcError, type SlcOptions } from './slc';
import { SlcSession } from './slcSession';

export interface AppOptions {
  db: Db;
  /** Shown in Settings so you know where the data lives. */
  dbPath?: string;
  /** Where daily snapshots go; omit to disable. */
  snapshotDir?: string;
  /** Built front end to serve; omit in development (Vite serves it). */
  staticDir?: string;
  logger?: boolean;
  /** Where the Student Finance client sends its requests; tests point it at a fake. */
  slc?: SlcOptions;
}

/** Refreshes closer together than this are refused, so a wrong password can't lock the account. */
const SLC_MIN_INTERVAL_MS = 60_000;
const MAX_FIELD = 200;

export function buildApp({ db, dbPath, snapshotDir, staticDir, logger = false, slc }: AppOptions) {
  const app = Fastify({ logger, bodyLimit: 10 * 1024 * 1024 });
  const slcSession = new SlcSession();
  let lastSlcAttempt = 0;

  app.get('/api/health', async () => ({ ok: true, dbPath: dbPath ?? null, snapshotDir: snapshotDir ?? null }));

  app.get('/api/budget', async () => loadBudget(db));

  app.get('/api/prefs', async () => loadPrefs(db));

  app.patch('/api/prefs', async (req, reply) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body.tutorialDone !== 'boolean' || Object.keys(body).length !== 1) {
      return reply.code(400).send({ error: 'Send { tutorialDone: true | false }.' });
    }
    return savePrefs(db, { tutorialDone: body.tutorialDone });
  });

  app.put('/api/budget', async (req, reply) => {
    const body = req.body as { baseVersion?: unknown; data?: unknown } | undefined;
    if (!body || !Number.isSafeInteger(body.baseVersion)) {
      return reply.code(400).send({ error: 'baseVersion must be a whole number.' });
    }
    let data;
    try {
      data = validateBudget(body.data);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    try {
      const version = saveBudget(db, data, body.baseVersion as number);
      if (snapshotDir) {
        try {
          dailySnapshot(db, snapshotDir);
        } catch (err) {
          req.log.error(err, 'Daily snapshot failed');
        }
      }
      return { version };
    } catch (err) {
      if (err instanceof VersionConflict) return reply.code(409).send(loadBudget(db));
      throw err;
    }
  });

  // ---- Student loan (Student Finance). The password and secret answer live only in slcSession. ----

  const studentLoanState = () => ({
    username: getSlcUsername(db),
    unlocked: slcSession.has,
    history: listLoanBalances(db),
  });

  /** Logs in with the held login, saves the balance and returns the new state. */
  const refreshStudentLoan = async (reply: FastifyReply) => {
    const secrets = slcSession.get();
    const username = getSlcUsername(db);
    if (!secrets || !username) {
      return reply.code(409).send({ error: 'Enter your Student Finance password again. It’s forgotten when the app restarts.' });
    }
    const wait = lastSlcAttempt + SLC_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) {
      return reply.code(429).send({ error: `Wait ${Math.ceil(wait / 1000)} seconds before checking again.` });
    }
    lastSlcAttempt = Date.now();
    try {
      const summary = await fetchStudentLoan({ username, ...secrets }, slc);
      addLoanBalance(db, { fetchedAt: new Date().toISOString(), ...summary });
      return studentLoanState();
    } catch (err) {
      if (!(err instanceof SlcError)) throw err;
      // A rejected login is forgotten, so it isn't tried again and again.
      if (err.kind === 'credentials' || err.kind === 'secret-answer') slcSession.clear();
      app.log.warn(`Student loan refresh failed: ${err.kind}`);
      return reply.code(502).send({ error: err.message, ...studentLoanState() });
    }
  };

  app.get('/api/student-loan', async () => studentLoanState());

  app.put('/api/student-loan/login', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fields = ['username', 'password', 'secretAnswer'] as const;
    for (const f of fields) {
      const v = body[f];
      if (typeof v !== 'string' || !v.trim() || v.length > MAX_FIELD) {
        return reply.code(400).send({ error: 'Enter your Student Finance username, password and secret answer.' });
      }
    }
    setSlcUsername(db, (body.username as string).trim());
    slcSession.set({ password: body.password as string, secretAnswer: body.secretAnswer as string });
    return refreshStudentLoan(reply);
  });

  app.post('/api/student-loan/refresh', async (_req, reply) => refreshStudentLoan(reply));

  app.delete('/api/student-loan/login', async (req) => {
    slcSession.clear();
    if ((req.query as Record<string, string>).all === '1') setSlcUsername(db, null);
    return studentLoanState();
  });

  if (staticDir && existsSync(staticDir)) {
    app.register(fastifyStatic, { root: staticDir });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html'),
    );
  }

  return app;
}
