/**
 * Local ISP-in-a-Box service.
 *
 * Launched by the Electron shell as a child process (ELECTRON_RUN_AS_NODE) or with
 * `npm run dev:service`. It binds to 127.0.0.1 only and prints
 * "ISP_SERVICE_LISTENING <port>" so the shell knows where to connect.
 */
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { closeDb, getPrisma, initDb, runMigrations, resolveSqliteUrl } from '@isp/db';
import { buildServer } from './server';

const HOST = '127.0.0.1';

async function main(): Promise<void> {
  const databaseUrl = resolveSqliteUrl();

  // 1) Schema first: every start applies pending migrations (idempotent, transactional).
  const migration = await runMigrations(databaseUrl);
  if (migration.applied.length > 0) {
    console.log(`[service] migrations applied: ${migration.applied.join(', ')}`);
  }

  // 2) Prisma client + required SQLite pragmas (WAL, busy timeout, FKs).
  await initDb(databaseUrl);

  const app = await buildServer({
    db: () => getPrisma(databaseUrl),
    logger: process.env.ISP_SERVICE_LOG === '1',
    allowedOrigins: (process.env.ISP_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean),
  });

  const port = Number(process.env.ISP_SERVICE_PORT ?? 0);
  await app.listen({ host: HOST, port });

  const address = app.server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  // Contract with the Electron shell — keep this line stable.
  console.log(`ISP_SERVICE_LISTENING ${actualPort}`);
  console.log(`[service] database: ${databaseUrl}`);
  console.log(`[service] pid: ${process.pid}, node: ${process.version}, platform: ${os.platform()}`);

  // Runtime descriptor for the desktop shell / diagnostics (no secrets inside).
  const runtimeDir = process.env.ISP_DATA_DIR ?? path.dirname(databaseUrl.replace('file:', ''));
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.writeFileSync(
    path.join(runtimeDir, 'service.json'),
    JSON.stringify({ port: actualPort, host: HOST, pid: process.pid, at: new Date().toISOString() }, null, 2),
  );

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[service] shutting down (${signal})`);
    try {
      await app.close();
      await closeDb();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  // Never crash silently: log, flush, exit non-zero so the shell can restart us.
  process.on('unhandledRejection', (reason) => {
    console.error('[service] unhandled rejection:', reason);
  });
}

main().catch((err) => {
  console.error('[service] fatal:', err);
  process.exit(1);
});
