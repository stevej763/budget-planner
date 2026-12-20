import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { existsSync } from 'node:fs';
import { validateBudget } from '../src/model/validate';
import { authRoutes, type AuthConfig } from './auth';
import { dailySnapshot, loadBudget, loadPrefs, saveBudget, savePrefs, VersionConflict, type Db } from './db';
import type { ClientOptions } from './studentLoan/client';
import { studentLoanRoutes } from './studentLoan/routes';

export interface AppOptions {
  db: Db;
  /** The login: APP_USERNAME, APP_DEFAULT_PASSWORD and SESSION_TIMEOUT. */
  auth: AuthConfig;
  /** Shown in Settings so you know where the data lives. */
  dbPath?: string;
  /** Where daily snapshots go; omit to disable. */
  snapshotDir?: string;
  /** Built front end to serve; omit in development (Vite serves it). */
  staticDir?: string;
  logger?: boolean;
  /** Where the Student Finance client sends its requests; tests point it at studentLoan/fake.ts. */
  slc?: ClientOptions;
  /**
   * Believe X-Forwarded-For/-Proto/-Host from a reverse proxy: `true`, a number of hops, or addresses
   * (see Fastify's trustProxy). index.ts trusts private network addresses unless TRUST_PROXY says otherwise.
   */
  trustProxy?: boolean | number | string;
  /** Extra origins allowed to send changes; see auth.ts. */
  allowedOrigins?: string[];
  /** Clock for session expiry and login limits; tests replace it. */
  now?: () => number;
}

/**
 * Scripts, styles, fonts and API calls come only from this app. No plugins, framing, or forms posting elsewhere.
 * (React's `style` props are set through the DOM, which a CSP doesn't restrict.)
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function buildApp({ db, auth, dbPath, snapshotDir, staticDir, logger = false, slc, trustProxy = false, allowedOrigins, now }: AppOptions) {
  const app = Fastify({ logger, bodyLimit: 10 * 1024 * 1024, trustProxy });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    reply.header('X-Frame-Options', 'DENY');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
  });

  // Registered first: its hook guards every /api route below.
  authRoutes(app, db, auth, { allowedOrigins, now });

  // Public, for Docker's health check, so it says nothing else.
  app.get('/api/health', { config: { public: true } }, async () => ({ ok: true }));

  /** Where the data lives, shown in Settings. */
  app.get('/api/info', async () => ({ dbPath: dbPath ?? null, snapshotDir: snapshotDir ?? null }));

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
