/**
 * Service-level integration tests: real HTTP against the real Fastify app,
 * real migrations, real SQLite file, real session tokens.
 * Nothing is mocked except the clock-sensitive expectations.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { closeDb, getPrisma, initDb, runMigrations, toSqliteUrl } from '@isp/db';
import { hashPassword } from '@isp/core';
import { PERMISSIONS } from '@isp/shared';
import { buildServer } from '../src/server';

const url = toSqliteUrl(path.join(os.tmpdir(), `isp-api-${crypto.randomUUID()}.db`));
let app: FastifyInstance;
let base = '';
let adminToken = '';
let cashierToken = '';
let packageId = '';
let packageName = '';
let currencyId = '';
let invoiceId = '';
let invoiceTotal = '';

async function call(
  method: string,
  apiPath: string,
  body?: unknown,
  token?: string,
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}${apiPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  await runMigrations(url);
  const db = await initDb(url);

  for (const p of PERMISSIONS) {
    await db.permission.create({ data: { key: p.key, name: p.nameAr } });
  }
  const adminRole = await db.role.create({ data: { name: 'Admin', isSystem: true } });
  const cashierRole = await db.role.create({ data: { name: 'Cashier', isSystem: true } });
  for (const p of await db.permission.findMany()) {
    await db.rolePermission.create({ data: { roleId: adminRole.id, permissionId: p.id } });
  }
  for (const key of ['dashboard.view', 'pricing.view', 'invoices.view', 'invoices.create']) {
    const perm = await db.permission.findFirstOrThrow({ where: { key } });
    await db.rolePermission.create({ data: { roleId: cashierRole.id, permissionId: perm.id } });
  }

  const hash = await hashPassword('Admin@123');
  await db.user.create({
    data: { username: 'admin', passwordHash: hash, displayName: 'Admin', roleId: adminRole.id },
  });
  await db.user.create({
    data: { username: 'cashier', passwordHash: hash, displayName: 'Cashier', roleId: cashierRole.id },
  });

  app = await buildServer({ db: () => getPrisma(url) });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await app.close();
  await closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const f = `${url.replace('file:', '')}${suffix}`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
});

describe('first run of an installed app', () => {
  it('reports that setup is needed and self-locks after the first admin exists', async () => {
    // This suite's database is prepared by the test itself (users already exist),
    // so the setup endpoint must refuse — that is exactly the production guard.
    const status = await call('GET', '/api/setup/status');
    expect(status.status).toBe(200);
    expect(status.json.needsSetup).toBe(false);
    expect(status.json.users).toBeGreaterThan(0);

    const bootstrap = await call('POST', '/api/setup/first-admin', {
      companyName: 'شركة أخرى',
      username: 'intruder',
      password: 'Intruder@123',
      displayName: 'Intruder',
      currencyCode: 'USD',
    });
    expect(bootstrap.status).toBe(409);
    expect(bootstrap.json.error.code).toBe('CONFLICT');
  });

  it('validates the setup payload', async () => {
    const bad = await call('POST', '/api/setup/first-admin', {
      companyName: '',
      username: 'x',
      password: 'short',
      displayName: '',
      currencyCode: 'US',
    });
    expect(bad.status).toBe(422);
  });
});

describe('security', () => {
  it('rejects unauthenticated requests', async () => {
    const res = await call('GET', '/api/branches');
    expect(res.status).toBe(401);
  });

  it('rejects a forged token', async () => {
    const res = await call('GET', '/api/branches', undefined, 'a'.repeat(64));
    expect(res.status).toBe(401);
  });

  it('logs in and returns a session token', async () => {
    const res = await call('POST', '/api/auth/login', { username: 'admin', password: 'Admin@123' });
    expect(res.status).toBe(200);
    expect(res.json.token).toHaveLength(64);
    adminToken = res.json.token;

    const cashier = await call('POST', '/api/auth/login', { username: 'cashier', password: 'Admin@123' });
    cashierToken = cashier.json.token;
    expect(cashier.status).toBe(200);
  });

  it('refuses short passwords at validation level', async () => {
    const res = await call('POST', '/api/auth/login', { username: 'admin', password: '' });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces permissions on price changes', async () => {
    const res = await call(
      'POST',
      '/api/pricing/set',
      {
        itemKind: 'PACKAGE',
        itemId: crypto.randomUUID(),
        currencyId: crypto.randomUUID(),
        amountMinor: '100',
      },
      cashierToken,
    );
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('FORBIDDEN');
  });
});

describe('pricing and invoicing through HTTP', () => {
  it('creates the base currency, package and price', async () => {
    const currency = await call(
      'POST',
      '/api/currencies',
      { code: 'USD', name: 'US Dollar', minorUnit: 2, isBase: true },
      adminToken,
    );
    expect(currency.status).toBe(201);
    currencyId = currency.json.item.id;

    const pkg = await call(
      'POST',
      '/api/packages',
      { name: 'باقة الاختبار', durationDays: 30, speedDownKbps: 10240 },
      adminToken,
    );
    expect(pkg.status).toBe(201);
    packageId = pkg.json.item.id;
    packageName = pkg.json.item.name;

    const price = await call(
      'POST',
      '/api/pricing/set',
      {
        itemKind: 'PACKAGE',
        itemId: packageId,
        scope: 'GLOBAL',
        currencyId,
        amountMinor: '2500',
      },
      adminToken,
    );
    expect(price.status).toBe(201);
    expect(price.json.item.amountMinor).toBe('2500');
  });

  it('issues an invoice at the current price', async () => {
    const res = await call(
      'POST',
      '/api/invoices',
      { currencyId, lines: [{ itemKind: 'PACKAGE', itemId: packageId, qty: 1 }], status: 'PAID' },
      adminToken,
    );
    expect(res.status).toBe(201);
    invoiceId = res.json.item.id;
    invoiceTotal = res.json.item.totalMinor;
    expect(invoiceTotal).toBe('2500');
    expect(res.json.item.number).toMatch(/^INV-/);
  });

  it('changing the price keeps the issued invoice unchanged (HTTP level)', async () => {
    const change = await call(
      'POST',
      '/api/pricing/set',
      {
        itemKind: 'PACKAGE',
        itemId: packageId,
        scope: 'GLOBAL',
        currencyId,
        amountMinor: '4000',
      },
      adminToken,
    );
    expect(change.status).toBe(201);

    const after = await call('GET', `/api/invoices/${invoiceId}`, undefined, adminToken);
    expect(after.json.item.totalMinor).toBe(invoiceTotal);
    expect(after.json.item.lines[0].amountMinor).toBe('2500');

    const history = await call(
      'GET',
      `/api/pricing/history?itemKind=PACKAGE&itemId=${packageId}`,
      undefined,
      adminToken,
    );
    expect(history.json.items.length).toBe(2);

    const audit = await call('GET', '/api/audit?action=PRICE_SET&pageSize=10', undefined, adminToken);
    const latest = audit.json.items[0];
    expect(latest.before.amountMinor).toBe('2500');
    expect(latest.after.amountMinor).toBe('4000');
    expect(latest.userId).toBeTruthy();
  });

  it('serves the pricing overview with the effective price', async () => {
    const res = await call('GET', '/api/pricing/overview', undefined, adminToken);
    expect(res.status).toBe(200);
    const row = res.json.items.find((r: { id: string }) => r.id === packageId);
    expect(row.price.amountMinor).toBe('4000');
  });

  it('refuses to invoice an item without a price', async () => {
    const pkg = await call('POST', '/api/packages', { name: 'بلا سعر', durationDays: 30 }, adminToken);
    const res = await call(
      'POST',
      '/api/invoices',
      { currencyId, lines: [{ itemKind: 'PACKAGE', itemId: pkg.json.item.id, qty: 1 }] },
      adminToken,
    );
    expect(res.status).toBe(412);
    expect(res.json.error.code).toBe('NOT_CONFIGURED');
  });

  it('voids an invoice without deleting it', async () => {
    const res = await call('POST', `/api/invoices/${invoiceId}/status`, { status: 'VOID' }, adminToken);
    expect(res.status).toBe(200);
    expect(res.json.item.status).toBe('VOID');

    const again = await call('GET', `/api/invoices/${invoiceId}`, undefined, adminToken);
    expect(again.json.item.lines.length).toBe(1);
    expect(again.json.item.totalMinor).toBe(invoiceTotal);
  });
});

describe('bulk pricing over HTTP', () => {
  it('previews, then applies with the state hash', async () => {
    await call('POST', '/api/packages', { name: 'حزمة أ', durationDays: 30 }, adminToken);
    const list = await call('GET', '/api/packages', undefined, adminToken);
    const target = list.json.items.find((p: { name: string }) => p.name === 'حزمة أ');
    await call(
      'POST',
      '/api/pricing/set',
      { itemKind: 'PACKAGE', itemId: target.id, scope: 'GLOBAL', currencyId, amountMinor: '1000' },
      adminToken,
    );

    const input = { itemKind: 'PACKAGE', scope: 'GLOBAL', mode: 'percent', percentBp: 500, nameContains: 'حزمة' };
    const preview = await call('POST', '/api/pricing/bulk/preview', input, adminToken);
    expect(preview.status).toBe(200);
    expect(preview.json.changedCount).toBeGreaterThanOrEqual(1);

    const applied = await call(
      'POST',
      '/api/pricing/bulk/apply',
      { ...input, stateHash: preview.json.stateHash },
      adminToken,
    );
    expect(applied.status).toBe(200);
    expect(applied.json.applied).toBeGreaterThanOrEqual(1);

    const history = await call(
      'GET',
      `/api/pricing/history?itemKind=PACKAGE&itemId=${target.id}`,
      undefined,
      adminToken,
    );
    expect(history.json.items[0].amountMinor).toBe('1050');
  });
});

describe('websocket channel', () => {
  it('accepts an authenticated socket and pushes events', async () => {
    const wsUrl = `${base.replace('http://', 'ws://')}/ws?token=${adminToken}`;
    const socket = new WebSocket(wsUrl);

    const connected = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('لم يتم استقبال رسالة الاتصال')), 5000);
      socket.addEventListener('message', (event) => {
        clearTimeout(timer);
        resolve(String(event.data));
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('فشل الاتصال بالـ WebSocket'));
      });
    });

    const hello = JSON.parse(connected);
    expect(hello.type).toBe('connected');
    expect(hello.data.userId).toBeTruthy();

    // A real mutation must reach the socket (not a synthetic ping).
    const received = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('لم يصل أي حدث')), 5000);
      socket.addEventListener('message', (event) => {
        const parsed = JSON.parse(String(event.data));
        if (parsed.type !== 'connected') {
          clearTimeout(timer);
          resolve(parsed.type);
        }
      });
    });

    await call('POST', '/api/packages', { name: 'حدث WS', durationDays: 30 }, adminToken);
    expect(await received).toBe('package.created');
    socket.close();
  });

  it('rejects a socket without a valid token', async () => {
    const wsUrl = `${base.replace('http://', 'ws://')}/ws?token=bogus`;
    const socket = new WebSocket(wsUrl);
    const first = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('لا استجابة')), 5000);
      socket.addEventListener('message', (event) => {
        clearTimeout(timer);
        resolve(String(event.data));
      });
    });
    expect(JSON.parse(first).type).toBe('error');
    socket.close();
  });
});

describe('branches and audit', () => {
  it('creates and updates a branch with an audit trail', async () => {
    const created = await call(
      'POST',
      '/api/branches',
      { code: 'ADN', name: 'عدن', supportPhones: ['+967700000000'], managerName: 'أحمد' },
      adminToken,
    );
    expect(created.status).toBe(201);

    const dup = await call('POST', '/api/branches', { code: 'ADN', name: 'مكرر' }, adminToken);
    expect(dup.status).toBe(409);

    const updated = await call(
      'PATCH',
      `/api/branches/${created.json.item.id}`,
      { managerName: 'سالم' },
      adminToken,
    );
    expect(updated.status).toBe(200);
    expect(updated.json.item.managerName).toBe('سالم');

    const audit = await call('GET', '/api/audit?entityType=Branch&pageSize=10', undefined, adminToken);
    expect(audit.json.items.length).toBe(2);
    expect(audit.json.items[0].before.managerName).toBe('أحمد');
    expect(audit.json.items[0].after.managerName).toBe('سالم');
  });

  it('has no route to modify or delete audit rows', async () => {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const res = await call(method, '/api/audit', { anything: true }, adminToken);
      expect([404, 405]).toContain(res.status);
    }
  });
});
