import type { FastifyInstance, FastifyReply } from 'fastify';
import { addLoanReading, getSlcUsername, listLoanReadings, setSlcUsername, type Db } from '../db';
import { fetchStudentLoan, type ClientOptions } from './client';
import { SlcError } from './errors';

/** Checks closer together than this are refused, so a wrong password can't get the account locked. */
export const MIN_INTERVAL_MS = 60_000;
const MAX_FIELD = 200;

/**
 * /api/student-loan: the saved readings, logging in, refreshing and forgetting the login.
 *
 * Only the username is saved. The password and secret answer are held in this closure for the life of the
 * process and never written anywhere: not the database, its backups, logs or responses.
 */
export function studentLoanRoutes(app: FastifyInstance, db: Db, client?: ClientOptions) {
  let secrets: { password: string; secretAnswer: string } | null = null;
  let lastAttempt = 0;

  const state = () => ({ username: getSlcUsername(db), unlocked: secrets !== null, history: listLoanReadings(db) });

  const refresh = async (reply: FastifyReply) => {
    const username = getSlcUsername(db);
    if (!secrets || !username) {
      return reply.code(409).send({ error: 'Log in to Student Finance again to check your balance.' });
    }
    const wait = lastAttempt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) return reply.code(429).send({ error: `Wait ${Math.ceil(wait / 1000)} seconds before checking again.` });
    lastAttempt = Date.now();
    try {
      const summary = await fetchStudentLoan({ username, ...secrets }, client);
      addLoanReading(db, { fetchedAt: new Date().toISOString(), ...summary });
      return state();
    } catch (err) {
      if (!(err instanceof SlcError)) throw err;
      // A rejected login is forgotten so it isn't tried again and again.
      if (err.kind === 'credentials' || err.kind === 'secret-answer') secrets = null;
      app.log.warn({ kind: err.kind, detail: err.detail, steps: err.trace }, 'Student loan refresh failed');
      return reply.code(502).send({ error: err.message, detail: err.detail ?? null, steps: err.trace, ...state() });
    }
  };

  app.get('/api/student-loan', async () => state());

  app.put('/api/student-loan/login', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ok = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= MAX_FIELD;
    if (!ok(body.username) || !ok(body.password) || !ok(body.secretAnswer)) {
      return reply.code(400).send({ error: 'Enter your Student Finance username, password and secret answer.' });
    }
    setSlcUsername(db, body.username.trim());
    secrets = { password: body.password, secretAnswer: body.secretAnswer };
    return refresh(reply);
  });

  app.post('/api/student-loan/refresh', async (_req, reply) => refresh(reply));

  /** Forgets the password; `?all=1` also removes the saved username. Readings are kept. */
  app.delete('/api/student-loan/login', async (req) => {
    secrets = null;
    if ((req.query as Record<string, string>).all === '1') setSlcUsername(db, null);
    return state();
  });
}
