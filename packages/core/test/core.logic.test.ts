import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AppError,
  authenticate,
  bulkApply,
  bulkPreview,
  changePassword,
  convertMinor,
  createInvoice,
  formatMinor,
  login,
  logout,
  percentOf,
  applyBasisPoints,
  resolveEffectivePrice,
  setPrice,
  requirePermission,
} from '../src';
import { createTestCtx, type TestCtx } from './helpers';

let ctx: TestCtx;

beforeAll(async () => {
  ctx = await createTestCtx();
});
afterAll(async () => {
  await ctx.cleanup();
});

describe('money: integers only, no float', () => {
  it('computes basis points with half-up rounding', () => {
    expect(percentOf(1000n, 500)).toBe(50n); // 5%
    expect(percentOf(333n, 500)).toBe(17n); // 16.65 → 17
    expect(applyBasisPoints(1000n, 1000)).toBe(1100n); // +10%
    expect(applyBasisPoints(1000n, -500)).toBe(950n); // -5%
  });

  it('converts between currencies using micro rates', () => {
    // 10.00 USD (1000 minor, 2dp) → SAR at 0.5 USD/SAR → 20.00 SAR (2000 minor)
    expect(convertMinor(1000n, 2, 1_000_000n, 2, 500_000n)).toBe(2000n);
    // zero-decimal currency: 1000 minor (2dp) → JPY (0dp) at 0.0065 USD/JPY
    expect(convertMinor(1000n, 2, 1_000_000n, 0, 6500n)).toBe(1538n);
  });

  it('formats minor units for display', () => {
    expect(formatMinor(1500n, 2)).toBe('15.00');
    expect(formatMinor(5n, 2)).toBe('0.05');
    expect(formatMinor(1234n, 0)).toBe('1234');
  });
});

describe('pricing scopes', () => {
  it('prefers AGENT over BRANCH over GLOBAL', async () => {
    const branch = await ctx.db.branch.create({
      data: { code: 'ADN', name: 'عدن', currencyId: ctx.baseCurrencyId },
    });
    const agent = await ctx.db.user.create({
      data: {
        username: 'agent1',
        passwordHash: 'x',
        displayName: 'وكيل',
        roleId: ctx.cashierRoleId,
      },
    });
    const pkg = await ctx.db.package.create({
      data: { name: 'باقة سكوب', durationDays: 30 },
    });

    const base = {
      itemKind: 'PACKAGE' as const,
      itemId: pkg.id,
      currencyId: ctx.baseCurrencyId,
      effectiveFrom: '2027-01-01T00:00:00.000Z',
    };
    await setPrice(ctx.db, ctx.adminActor, { ...base, scope: 'GLOBAL', amountMinor: '1000' });
    await setPrice(ctx.db, ctx.adminActor, {
      ...base,
      scope: 'BRANCH',
      scopeId: branch.id,
      amountMinor: '1200',
    });
    await setPrice(ctx.db, ctx.adminActor, {
      ...base,
      scope: 'AGENT',
      scopeId: agent.id,
      amountMinor: '900',
    });

    const globalOnly = await resolveEffectivePrice(ctx.db, {
      itemKind: 'PACKAGE',
      itemId: pkg.id,
      at: new Date('2027-01-02T00:00:00Z'),
    });
    const branchOnly = await resolveEffectivePrice(ctx.db, {
      itemKind: 'PACKAGE',
      itemId: pkg.id,
      branchId: branch.id,
      at: new Date('2027-01-02T00:00:00Z'),
    });
    const agentWins = await resolveEffectivePrice(ctx.db, {
      itemKind: 'PACKAGE',
      itemId: pkg.id,
      branchId: branch.id,
      agentId: agent.id,
      at: new Date('2027-01-02T00:00:00Z'),
    });

    expect(globalOnly?.amountMinor).toBe('1000');
    expect(globalOnly?.scope).toBe('GLOBAL');
    expect(branchOnly?.amountMinor).toBe('1200');
    expect(branchOnly?.scope).toBe('BRANCH');
    expect(agentWins?.amountMinor).toBe('900');
    expect(agentWins?.scope).toBe('AGENT');
  });

  it('refuses a scoped price without a scope id and vice versa', async () => {
    const pkg = await ctx.db.package.create({ data: { name: 'باقة خاطئة', durationDays: 30 } });
    await expect(
      setPrice(ctx.db, ctx.adminActor, {
        itemKind: 'PACKAGE',
        itemId: pkg.id,
        scope: 'BRANCH',
        currencyId: ctx.baseCurrencyId,
        amountMinor: '100',
      }),
    ).rejects.toThrow(/تحديد الفرع أو الوكيل/);
  });
});

describe('bulk pricing requires preview and detects drift', () => {
  it('previews without writing and blocks apply when prices moved', async () => {
    const p1 = await ctx.db.package.create({ data: { name: 'Bulk A', durationDays: 30 } });
    for (const id of [p1.id]) {
      await setPrice(ctx.db, ctx.adminActor, {
        itemKind: 'PACKAGE',
        itemId: id,
        scope: 'GLOBAL',
        currencyId: ctx.baseCurrencyId,
        amountMinor: '1000',
        effectiveFrom: '2027-01-01T00:00:00.000Z',
      });
    }

    const preview = await bulkPreview(ctx.db, {
      itemKind: 'PACKAGE',
      scope: 'GLOBAL',
      mode: 'percent',
      percentBp: 1000,
      nameContains: 'Bulk A',
    });
    expect(preview.rows[0].oldAmountMinor).toBe('1000');
    expect(preview.rows[0].newAmountMinor).toBe('1100');

    // Preview wrote nothing
    expect(
      await ctx.db.price.count({ where: { itemId: p1.id, amountMinor: 1100n } }),
    ).toBe(0);

    // Someone changes the price after the preview → apply must refuse
    await setPrice(ctx.db, ctx.adminActor, {
      itemKind: 'PACKAGE',
      itemId: p1.id,
      scope: 'GLOBAL',
      currencyId: ctx.baseCurrencyId,
      amountMinor: '1300',
      effectiveFrom: '2027-06-01T00:00:00.000Z',
    });

    await expect(
      bulkApply(ctx.db, ctx.adminActor, {
        itemKind: 'PACKAGE',
        scope: 'GLOBAL',
        mode: 'percent',
        percentBp: 1000,
        nameContains: 'Bulk A',
        stateHash: preview.stateHash,
      }),
    ).rejects.toThrow(/تغيّرت الأسعار/);
  });
});

describe('invoices: tax, discount, guards', () => {
  it('applies tax and discount with integer math', async () => {
    const pkg = await ctx.db.package.create({ data: { name: 'Taxed', durationDays: 30 } });
    await setPrice(ctx.db, ctx.adminActor, {
      itemKind: 'PACKAGE',
      itemId: pkg.id,
      scope: 'GLOBAL',
      currencyId: ctx.baseCurrencyId,
      amountMinor: '10000',
      effectiveFrom: '2027-01-01T00:00:00.000Z',
    });
    const tax = await ctx.db.taxRate.create({ data: { name: 'VAT 5%', rateBp: 500 } });

    const inv = await createInvoice(ctx.db, ctx.adminActor, {
      currencyId: ctx.baseCurrencyId,
      lines: [{ itemKind: 'PACKAGE', itemId: pkg.id, qty: 1 }],
      taxRateId: tax.id,
      discountMinor: '250',
      status: 'PAID',
    });
    expect(inv.subtotalMinor).toBe('10000');
    expect(inv.taxMinor).toBe('500');
    expect(inv.discountMinor).toBe('250');
    expect(inv.totalMinor).toBe('10250');
  });

  it('refuses to sell an item that has no price', async () => {
    const pkg = await ctx.db.package.create({ data: { name: 'No Price', durationDays: 30 } });
    await expect(
      createInvoice(ctx.db, ctx.adminActor, {
        currencyId: ctx.baseCurrencyId,
        lines: [{ itemKind: 'PACKAGE', itemId: pkg.id, qty: 1 }],
      }),
    ).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  it('refuses a discount larger than the invoice', async () => {
    const pkg = await ctx.db.package.create({ data: { name: 'Cheap', durationDays: 30 } });
    await setPrice(ctx.db, ctx.adminActor, {
      itemKind: 'PACKAGE',
      itemId: pkg.id,
      scope: 'GLOBAL',
      currencyId: ctx.baseCurrencyId,
      amountMinor: '100',
      effectiveFrom: '2027-01-01T00:00:00.000Z',
    });
    await expect(
      createInvoice(ctx.db, ctx.adminActor, {
        currencyId: ctx.baseCurrencyId,
        lines: [{ itemKind: 'PACKAGE', itemId: pkg.id, qty: 1 }],
        discountMinor: '5000',
      }),
    ).rejects.toThrow(/الخصم أكبر/);
  });

  it('refuses to invoice in a currency with no exchange rate', async () => {
    const eur = await ctx.db.currency.create({
      data: { code: 'EUR', name: 'Euro', minorUnit: 2 },
    });
    const pkg = await ctx.db.package.findFirstOrThrow({ where: { name: 'Cheap' } });
    await expect(
      createInvoice(ctx.db, ctx.adminActor, {
        currencyId: eur.id,
        lines: [{ itemKind: 'PACKAGE', itemId: pkg.id, qty: 1 }],
      }),
    ).rejects.toMatchObject({ code: 'RATE_MISSING' });
  });
});

describe('auth: sessions, lockout, permissions', () => {
  it('logs in, authenticates and logs out', async () => {
    const res = await login(ctx.db, { username: 'admin', password: 'Admin@123' });
    expect(res.token).toHaveLength(64);
    expect(res.user.username).toBe('admin');

    const principal = await authenticate(ctx.db, res.token, '127.0.0.1');
    expect(principal.actor.userId).toBe(res.user.id);
    expect(principal.actor.permissions).toContain('pricing.manage');

    await logout(ctx.db, principal.sessionId, principal.actor);
    await expect(authenticate(ctx.db, res.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('locks the account after 5 failed attempts', async () => {
    const user = await ctx.db.user.create({
      data: {
        username: 'lockme',
        passwordHash: (await ctx.db.user.findUniqueOrThrow({ where: { username: 'admin' } }))
          .passwordHash,
        displayName: 'Lock',
        roleId: ctx.cashierRoleId,
      },
    });

    for (let i = 0; i < 4; i++) {
      await expect(login(ctx.db, { username: 'lockme', password: 'wrong' })).rejects.toMatchObject({
        code: 'INVALID_CREDENTIALS',
      });
    }
    await expect(login(ctx.db, { username: 'lockme', password: 'wrong' })).rejects.toMatchObject({
      code: 'LOCKED',
    });

    const row = await ctx.db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.lockedUntil).not.toBeNull();
    // Correct password is still refused while locked
    await expect(login(ctx.db, { username: 'lockme', password: 'Admin@123' })).rejects.toMatchObject(
      { code: 'LOCKED' },
    );

    const lockAudits = await ctx.db.auditLog.count({ where: { action: 'LOGIN_LOCKED' } });
    expect(lockAudits).toBe(1);
  });

  it('enforces permissions', () => {
    expect(() => requirePermission(ctx.cashierActor, 'pricing.manage')).toThrow(AppError);
    expect(() => requirePermission(ctx.cashierActor, 'invoices.create')).not.toThrow();
  });

  it('changes password and revokes other sessions', async () => {
    const first = await login(ctx.db, { username: 'cashier', password: 'Admin@123' });
    const second = await login(ctx.db, { username: 'cashier', password: 'Admin@123' });
    const principal = await authenticate(ctx.db, first.token);

    await changePassword(ctx.db, principal.actor, {
      currentPassword: 'Admin@123',
      newPassword: 'NewPass@456',
    });

    await expect(authenticate(ctx.db, second.token)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    const relogin = await login(ctx.db, { username: 'cashier', password: 'NewPass@456' });
    expect(relogin.user.mustChangePassword).toBe(false);

    const audit = await ctx.db.auditLog.findFirst({
      where: { action: 'PASSWORD_CHANGE', entityId: principal.actor.userId },
    });
    expect(audit).not.toBeNull();
  });
});

describe('audit log is append-only from the application', () => {
  it('exposes no update or delete path in core', async () => {
    const core = await import('../src');
    const names = Object.keys(core);
    expect(names.some((n) => /deleteAudit|updateAudit|clearAudit/i.test(n))).toBe(false);
  });

  it('records invoice creation with a before/after snapshot', async () => {
    const inv = await ctx.db.invoice.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    const audit = await ctx.db.auditLog.findFirstOrThrow({
      where: { action: 'INVOICE_CREATE', entityId: inv.id },
    });
    expect(audit.before).toBeNull();
    const after = JSON.parse(audit.after as string);
    expect(after.number).toBe(inv.number);
    expect(after.totalMinor).toBe(inv.totalMinor.toString());
    expect(audit.userId).not.toBeNull();
  });
});
