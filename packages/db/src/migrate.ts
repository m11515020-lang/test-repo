import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient, type Client } from '@libsql/client';

/**
 * Migration runner.
 *
 * Migration files live in packages/db/prisma/migrations/<timestamp>_<name>/migration.sql.
 * They are the same SQL files the Prisma CLI produces, so `prisma migrate dev` can be
 * used on a development machine while a packaged desktop install has no CLI at all —
 * the app applies pending migrations itself at service start.
 *
 * Guarantees:
 *  - Applied in lexicographic (= timestamp) order, each inside a transaction.
 *  - Recorded with a SHA-256 checksum; an edited already-applied file is a hard error.
 *  - Idempotent: re-running applies nothing.
 */

export interface MigrationResult {
  applied: string[];
  alreadyApplied: string[];
}

/**
 * Where the migration SQL lives depends on how the code is loaded:
 *   dev / workspace : packages/db/dist      → ../prisma/migrations
 *   packaged server : .../@isp/db/dist      → ../prisma/migrations (inside the package)
 *   packaged runtime: build/service/index.js → ./prisma/migrations
 * All candidates are tried; ISP_MIGRATIONS_DIR overrides everything.
 */
function resolveMigrationsDir(): string {
  if (process.env.ISP_MIGRATIONS_DIR) return path.resolve(process.env.ISP_MIGRATIONS_DIR);
  const candidates = [
    path.resolve(__dirname, '../prisma/migrations'),
    path.resolve(__dirname, '../../prisma/migrations'),
    path.resolve(process.cwd(), 'prisma/migrations'),
    (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
      ? path.resolve((process as NodeJS.Process & { resourcesPath?: string }).resourcesPath!, 'service/prisma/migrations')
      : '',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `لم يتم العثور على ملفات الهجرة. تم البحث في:\n${candidates.join('\n')}`,
  );
}

function listMigrations(): Array<{ name: string; sql: string; checksum: string }> {
  const MIGRATIONS_DIR = resolveMigrationsDir();
  const migrations = fs
    .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .map((name) => {
      const file = path.join(MIGRATIONS_DIR, name, 'migration.sql');
      const sql = fs.readFileSync(file, 'utf8');
      return {
        name,
        sql,
        checksum: crypto.createHash('sha256').update(sql).digest('hex'),
      };
    });

  if (migrations.length === 0) {
    // Never start on an empty schema silently: the app would fail on the first login.
    throw new Error(`لا توجد ملفات هجرة في ${MIGRATIONS_DIR}`);
  }
  return migrations;
}

/** Execute raw SQL script (split on statement boundaries, Prisma-style). */
async function executeScript(client: Client, sql: string): Promise<void> {
  const statements = sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.replace(/^\s*(--[^\n]*\n\s*)*/g, '').trim())
    .filter((s) => s.length > 0);
  for (const stmt of statements) {
    await client.execute(stmt);
  }
}

export async function runMigrations(databaseUrl: string): Promise<MigrationResult> {
  ensureDbDir(databaseUrl);
  const client = createClient({ url: databaseUrl });
  const applied: string[] = [];
  const alreadyApplied: string[] = [];
  try {
    await client.execute('PRAGMA journal_mode=WAL');
    await client.execute('PRAGMA busy_timeout=5000');
    await client.execute('PRAGMA foreign_keys=ON');

    await client.execute(`CREATE TABLE IF NOT EXISTS "_isp_migrations" (
      "name" TEXT NOT NULL PRIMARY KEY,
      "checksum" TEXT NOT NULL,
      "appliedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);

    const done = await client.execute('SELECT name, checksum FROM "_isp_migrations"');
    const appliedMap = new Map<string, string>(
      done.rows.map((r) => [String(r.name), String(r.checksum)]),
    );

    for (const mig of listMigrations()) {
      const existing = appliedMap.get(mig.name);
      if (existing) {
        if (existing !== mig.checksum) {
          throw new Error(
            `الهجرة ${mig.name} عُدّلت بعد تطبيقها (checksum mismatch). أنشئ هجرة جديدة بدل تعديل القديمة.`,
          );
        }
        alreadyApplied.push(mig.name);
        continue;
      }
      await client.execute('BEGIN');
      try {
        await executeScript(client, mig.sql);
        await client.execute({
          sql: 'INSERT INTO "_isp_migrations" ("name","checksum") VALUES (?,?)',
          args: [mig.name, mig.checksum],
        });
        await client.execute('COMMIT');
      } catch (err) {
        await client.execute('ROLLBACK');
        throw new Error(`فشلت الهجرة ${mig.name}: ${(err as Error).message}`);
      }
      applied.push(mig.name);
    }
  } finally {
    client.close();
  }
  return { applied, alreadyApplied };
}

/**
 * Build a SQLite URL from a filesystem path, portable across Windows and POSIX.
 * libsql wants forward slashes: `file:C:/Users/x/AppData/isp.db` on Windows.
 */
export function toSqliteUrl(filePathOrUrl: string): string {
  if (/^(file|libsql|https?|wss?):\/\//.test(filePathOrUrl) || filePathOrUrl.startsWith('file:')) {
    return filePathOrUrl.replace(/\\/g, '/');
  }
  return `file:${filePathOrUrl.replace(/\\/g, '/')}`;
}

/**
 * Delete a SQLite database file (plus its -wal/-shm companions).
 *
 * Windows keeps the file handle for a moment after the connection is closed, so
 * an immediate unlink fails with EBUSY. We retry briefly and, if the file still
 * cannot be removed, leave it behind instead of failing the caller: a stray temp
 * database is harmless, a failed backup/restore is not.
 */
export function removeDbFiles(url: string, attempts = 20): void {
  if (!url.startsWith('file:')) return;
  const filePath = url.slice('file:'.length).split('?')[0];
  if (!filePath) return;
  for (const suffix of ['', '-wal', '-shm']) {
    const target = `${filePath}${suffix}`;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        fs.rmSync(target, { force: true });
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') break;
        if (attempt === attempts - 1) return; // give up quietly, keep running
        const hint = new Int32Array(new SharedArrayBuffer(4));
        Atomics.wait(hint, 0, 0, 50);
      }
    }
  }
}

/** Ensure the parent directory of a file: URL exists (SQLite cannot create directories). */
export function ensureDbDir(url: string): void {
  const isFileUrl = url.startsWith('file:');
  const isWindowsPath = /^[A-Za-z]:[\\/]/.test(url);
  if (!isFileUrl && !isWindowsPath) return; // remote libsql target (http/https/libsql)
  const raw = isFileUrl ? url.slice('file:'.length) : url;
  const filePath = raw.split('?')[0];
  if (!filePath) return;
  const dir = path.dirname(filePath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
}

/** Build the SQLite URL used by both the migration runner and the Prisma adapter. */
export function resolveSqliteUrl(): string {
  if (process.env.DATABASE_URL) {
    ensureDbDir(process.env.DATABASE_URL);
    return process.env.DATABASE_URL;
  }
  const dataDir =
    process.env.ISP_DATA_DIR ?? path.resolve(__dirname, '../../../data');
  fs.mkdirSync(dataDir, { recursive: true });
  return toSqliteUrl(path.join(dataDir, 'isp.db'));
}
