import { PrismaClient } from '@prisma/client';
import { PrismaLibSQL } from '@prisma/adapter-libsql';
import type { Prisma } from '@prisma/client';
import { resolveSqliteUrl } from './migrate';

/**
 * Prisma client factory.
 *
 * The client runs on Prisma's WebAssembly query compiler with the libSQL driver
 * adapter (`engineType = "client"` in schema.prisma), so no native engine binary is
 * needed — required for a packaged Windows desktop app and for offline installs.
 * SQLite runs in WAL mode with a busy timeout so the UI keeps reading while a
 * write transaction is in flight.
 */

let client: PrismaClient | undefined;
let currentUrl: string | undefined;

export function getPrisma(databaseUrl?: string): PrismaClient {
  const url = databaseUrl ?? currentUrl ?? defaultUrl();
  if (client && currentUrl === url) return client;
  if (client) {
    void client.$disconnect();
    client = undefined;
  }
  currentUrl = url;
  const adapter = new PrismaLibSQL({ url });
  client = new PrismaClient({
    adapter,
    log: process.env.ISP_SQL_LOG === '1' ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
  return client;
}

function defaultUrl(): string {
  // Kept in one place: migrate.ts owns the resolution rules.
  return resolveSqliteUrl();
}

/** Apply pragmas that the spec requires (WAL, busy timeout, FK enforcement). */
export async function initDb(databaseUrl?: string): Promise<PrismaClient> {
  const prisma = getPrisma(databaseUrl);
  await prisma.$executeRawUnsafe('PRAGMA journal_mode=WAL');
  await prisma.$executeRawUnsafe('PRAGMA busy_timeout=5000');
  await prisma.$executeRawUnsafe('PRAGMA foreign_keys=ON');
  return prisma;
}

export async function closeDb(): Promise<void> {
  if (client) {
    await client.$disconnect();
    client = undefined;
    currentUrl = undefined;
  }
}

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient;
