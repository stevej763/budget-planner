import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { existsSync } from 'node:fs';
import { validateBudget } from '../src/model/validate';
import { dailySnapshot, loadBudget, loadPrefs, saveBudget, savePrefs, VersionConflict, type Db } from './db';
import type { ClientOptions } from './studentLoan/client';
import { studentLoanRoutes } from './studentLoan/routes';

export interface AppOptions {
  db: Db;
  /** Shown in Settings so you know where the data lives. */
  dbPath?: string;
  /** Where daily snapshots go; omit to disable. */
  snapshotDir?: string;
  /** Built front end to serve; omit in development (Vite serves it). */
  staticDir?: string;
  logger?: boolean;
  /** Where the Student Finance client sends its requests; tests point it at studentLoan/fake.ts. */
  slc?: ClientOptions;
}

export function buildApp({ db, dbPath, snapshotDir, staticDir, logger = false, slc }: AppOptions) {
  const app = Fastify({ logger, bodyLimit: 10 * 1024 * 1024 });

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

  studentLoanRoutes(app, db, slc);

  if (staticDir && existsSync(staticDir)) {
    app.register(fastifyStatic, { root: staticDir });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html'),
    );
  }

  return app;
}
