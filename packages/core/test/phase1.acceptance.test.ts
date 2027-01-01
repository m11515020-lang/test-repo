/**
 * PHASE 1 ACCEPTANCE CRITERION (MASTER PROMPT V4 §8.1)
 * "Changing a price is recorded and does not change previous invoices."
 *
 * This is the automated integration test that proves it end-to-end on a real
 * SQLite database created by the real migration files:
 *   create invoice → change price → invoice unchanged → history/audit exists.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createInvoice,
  getInvoice,
  getPriceHistory,
  resolveEffectivePrice,
  setPrice,
} from '../src';
import { createTestCtx, type TestCtx } from './helpers';

let ctx: TestCtx;
let packageId: string;
let pkgName: string;

beforeAll(async () => {
  ctx = await createTestCtx();
  const pkg = await ctx.db.package.create({
    data: { name: 'باقة 10 ميجا', durationDays: 30, speedDownKbps: 10240 },
  });
  packageId = pkg.id;
  pkgName = pkg.name;

  // Initial price: 15.00 USD → 1500 minor units
  await setPrice(ctx.db, ctx.adminActor, {
    itemKind: 'PACKAGE',
    itemId: packageId,
    scope: 'GLOBAL',
    currencyId: ctx.baseCurrencyId,
    amountMinor: '1500',
    effectiveFrom: '2027-01-01T00:00:00.000Z',
  });
});

afterAll(async () => {
  await ctx.cleanup();
});

describe('Phase 1 acceptance: price change does not rewrite history', () => {
  it('creates an invoice at the price in force', async () => {
    const invoice = await createInvoice(ctx.db, ctx.adminActor, {
      currencyId: ctx.baseCurrencyId,
      lines: [{ itemKind: 'PACKAGE', itemId: packageId, qty: 1 }],
      status: 'PAID',
    });

    expect(invoice.lines).toHaveLength(1);
    expect(invoice.lines[0].amountMinor).toBe('1500');
    expect(invoice.lines[0].itemName).toBe(pkgName);
    expect(invoice.subtotalMinor).toBe('1500');
    expect(invoice.totalMinor).toBe('1500');
    expect(invoice.exchangeRateMicro).toBe('1000000');
    expect(invoice.number).toMatch(/^INV-\d{6}-\d{6}$/);
  });

  it('changing the price afterwards leaves the invoice byte-for-byte identical', async () => {
    const before = await ctx.db.invoice.findFirstOrThrow({
      where: { status: 'PAID' },
      include: { lines: true },
      orderBy: { createdAt: 'asc' },
    });
    const snapshot = {
      subtotalMinor: before.subtotalMinor.toString(),
      taxMinor: before.taxMinor.toString(),
      discountMinor: before.discountMinor.toString(),
      totalMinor: before.totalMinor.toString(),
      exchangeRateMicro: before.exchangeRateMicro.toString(),
      currencyId: before.currencyId,
      lineAmountMinor: before.lines[0].amountMinor.toString(),
      lineName: before.lines[0].itemName,
    };

    // 15.00 → 20.00
    const newPrice = await setPrice(ctx.db, ctx.adminActor, {
      itemKind: 'PACKAGE',
      itemId: packageId,
      scope: 'GLOBAL',
      currencyId: ctx.baseCurrencyId,
      amountMinor: '2000',
      // later than the first price, already in the past relative to "now",
      // so both the history and the "new invoice" assertions are deterministic.
      effectiveFrom: '2027-01-01T10:00:00.000Z',
    });
    expect(newPrice.amountMinor).toBe('2000');

    const after = await ctx.db.invoice.findFirstOrThrow({
      where: { id: before.id },
      include: { lines: true },
    });
    expect(after.subtotalMinor.toString()).toBe(snapshot.subtotalMinor);
    expect(after.taxMinor.toString()).toBe(snapshot.taxMinor);
    expect(after.discountMinor.toString()).toBe(snapshot.discountMinor);
    expect(after.totalMinor.toString()).toBe(snapshot.totalMinor);
    expect(after.exchangeRateMicro.toString()).toBe(snapshot.exchangeRateMicro);
    expect(after.currencyId).toBe(snapshot.currencyId);
    expect(after.lines[0].amountMinor.toString()).toBe(snapshot.lineAmountMinor);
    expect(after.lines[0].itemName).toBe(snapshot.lineName);

    // And through the public read API too
    const viaApi = await getInvoice(ctx.db, before.id);
    expect(viaApi.totalMinor).toBe(snapshot.totalMinor);
    expect(viaApi.lines[0].amountMinor).toBe(snapshot.lineAmountMinor);
  });

  it('the price change is recorded in the audit log with who/when/before/after', async () => {
    const audits = await ctx.db.auditLog.findMany({
      where: { action: 'PRICE_SET', entityType: 'Price' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.length).toBeGreaterThanOrEqual(2);

    const change = audits[audits.length - 1];
    expect(change.userId).toBe(ctx.adminActor.userId);
    expect(change.createdAt).toBeInstanceOf(Date);

    const beforeJson = JSON.parse(change.before as string);
    const afterJson = JSON.parse(change.after as string);
    expect(beforeJson.amountMinor).toBe('1500');
    expect(afterJson.amountMinor).toBe('2000');
    expect(afterJson.currencyId).toBe(ctx.baseCurrencyId);
    expect(afterJson.itemId).toBe(packageId);
  });

  it('keeps a full price history with effective dating', async () => {
    const history = await getPriceHistory(ctx.db, 'PACKAGE', packageId);
    expect(history).toHaveLength(2);

    const sorted = [...history].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    expect(sorted[0].amountMinor).toBe('1500');
    expect(sorted[0].effectiveTo).toBe('2027-01-01T10:00:00.000Z'); // closed, not deleted
    expect(sorted[1].amountMinor).toBe('2000');
    expect(sorted[1].effectiveTo).toBeNull(); // currently in force
  });

  it('resolves the correct price for a given instant', async () => {
    const early = await resolveEffectivePrice(ctx.db, {
      itemKind: 'PACKAGE',
      itemId: packageId,
      at: new Date('2027-01-01T05:00:00.000Z'),
    });
    const later = await resolveEffectivePrice(ctx.db, {
      itemKind: 'PACKAGE',
      itemId: packageId,
      at: new Date('2027-01-01T12:00:00.000Z'),
    });
    expect(early?.amountMinor).toBe('1500');
    expect(later?.amountMinor).toBe('2000');
  });

  it('new invoices use the new price', async () => {
    const invoice = await createInvoice(ctx.db, ctx.adminActor, {
      currencyId: ctx.baseCurrencyId,
      lines: [{ itemKind: 'PACKAGE', itemId: packageId, qty: 2 }],
      status: 'PAID',
    });
    expect(invoice.lines[0].amountMinor).toBe('2000');
    expect(invoice.totalMinor).toBe('4000');
    expect(invoice.number).not.toBe(
      (await ctx.db.invoice.findFirstOrThrow({ orderBy: { createdAt: 'asc' } })).number,
    );
  });

  it('an invoice records the exchange rate and original currency when prices are in another currency', async () => {
    const sar = await ctx.db.currency.create({
      data: { code: 'SAR', name: 'Saudi Riyal', symbol: 'ر.س', minorUnit: 2 },
    });
    // 1 SAR = 0.50 USD → 500000 micro (× 1e6); exact, so no rounding noise
    await ctx.db.exchangeRate.create({
      data: {
        currencyId: sar.id,
        rateMicro: 500000n,
        effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
      },
    });

    const invoice = await createInvoice(ctx.db, ctx.adminActor, {
      currencyId: sar.id,
      lines: [{ itemKind: 'PACKAGE', itemId: packageId, qty: 1 }],
      status: 'PAID',
    });

    // 20.00 USD at 0.50 USD per SAR → 40.00 SAR → 4000 minor
    expect(invoice.exchangeRateMicro).toBe('500000');
    expect(invoice.currencyId).toBe(sar.id);
    expect(invoice.lines[0].amountMinor).toBe('4000');
    expect(invoice.lines[0].originalAmountMinor).toBe('2000');
    expect(invoice.lines[0].originalCurrencyId).toBe(ctx.baseCurrencyId);
    expect(invoice.totalMinor).toBe('4000');
  });
});
