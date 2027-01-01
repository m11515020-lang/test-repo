import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runMigrations, initDb, closeDb, toSqliteUrl } from '@isp/db';
import type { Db } from '@isp/db';
import { PERMISSIONS } from '@isp/shared';
import { hashPassword, type Actor } from '../src';

export interface TestCtx {
  db: Db;
  url: string;
  adminRoleId: string;
  cashierRoleId: string;
  adminActor: Actor;
  cashierActor: Actor;
  baseCurrencyId: string;
  cleanup: () => Promise<void>;
}

/**
 * Fresh SQLite database per test file: migrations applied for real (not a stub),
 * then a minimal but realistic seed (permissions, roles, users, base currency).
 */
export async function createTestCtx(): Promise<TestCtx> {
  const url = toSqliteUrl(path.join(os.tmpdir(), `isp-test-${crypto.randomUUID()}.db`));
  await runMigrations(url);
  const db = await initDb(url);

  for (const p of PERMISSIONS) {
    await db.permission.create({ data: { key: p.key, name: p.nameAr } });
  }

  const adminRole = await db.role.create({ data: { name: 'Admin', isSystem: true } });
  const cashierRole = await db.role.create({ data: { name: 'Cashier', isSystem: true } });

  const allPerms = await db.permission.findMany();
  for (const p of allPerms) {
    await db.rolePermission.create({ data: { roleId: adminRole.id, permissionId: p.id } });
  }
  for (const key of ['invoices.view', 'invoices.create', 'pricing.view']) {
    const p = allPerms.find((x) => x.key === key)!;
    await db.rolePermission.create({ data: { roleId: cashierRole.id, permissionId: p.id } });
  }

  const passwordHash = await hashPassword('Admin@123');
  const admin = await db.user.create({
    data: {
      username: 'admin',
      passwordHash,
      displayName: 'Admin',
      roleId: adminRole.id,
    },
  });
  const cashier = await db.user.create({
    data: {
      username: 'cashier',
      passwordHash,
      displayName: 'Cashier',
      roleId: cashierRole.id,
    },
  });

  const baseCurrency = await db.currency.create({
    data: { code: 'USD', name: 'US Dollar', symbol: '$', minorUnit: 2, isBase: true },
  });

  const cleanup = async () => {
    await closeDb();
    for (const suffix of ['', '-wal', '-shm']) {
      const f = `${url.replace('file:', '')}${suffix}`;
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  };

  return {
    db,
    url,
    adminRoleId: adminRole.id,
    cashierRoleId: cashierRole.id,
    adminActor: {
      userId: admin.id,
      username: 'admin',
      permissions: allPerms.map((p) => p.key),
      branchId: null,
      ip: '127.0.0.1',
    },
    cashierActor: {
      userId: cashier.id,
      username: 'cashier',
      permissions: ['invoices.view', 'invoices.create', 'pricing.view'],
      branchId: null,
      ip: '127.0.0.1',
    },
    baseCurrencyId: baseCurrency.id,
    cleanup,
  };
}
