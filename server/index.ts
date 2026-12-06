import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { openDb } from './db';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = resolve(process.env.BUDGET_DB_PATH ?? join(root, 'data', 'budget.db'));
const port = Number(process.env.PORT ?? 5318);
const serveBuilt = process.argv.includes('--serve-built');

const db = openDb(dbPath);
const app = buildApp({
  db,
  dbPath,
  snapshotDir: join(dirname(dbPath), 'backups'),
  staticDir: serveBuilt ? join(root, 'dist') : undefined,
  logger: true,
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
