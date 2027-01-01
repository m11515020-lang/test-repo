import type { Db } from '@isp/db';
import type { DashboardSummary } from '@isp/shared';
import { mulDiv } from './money';

/**
 * Aggregates for the dashboard. Amounts are summed in the base currency using each
 * invoice's snapshot exchange rate, so historical totals stay stable after rate changes.
 */
export async function dashboardSummary(db: Db): Promise<DashboardSummary> {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const [
    branches,
    packages,
    products,
    cardProducts,
    serviceItems,
    users,
    invoices,
    todayInvoices,
    priceChanges,
    baseCurrency,
    company,
    todayRows,
  ] = await Promise.all([
    db.branch.count(),
    db.package.count(),
    db.product.count(),
    db.cardProduct.count(),
    db.serviceItem.count(),
    db.user.count(),
    db.invoice.count(),
    db.invoice.count({ where: { createdAt: { gte: startOfDay } } }),
    db.auditLog.count({ where: { action: { in: ['PRICE_SET', 'PRICE_BULK_APPLY'] } } }),
    db.currency.findFirst({ where: { isBase: true } }),
    db.company.findFirst({ orderBy: { createdAt: 'asc' } }),
    db.invoice.findMany({
      where: { createdAt: { gte: startOfDay }, status: { not: 'VOID' } },
      select: {
        totalMinor: true,
        exchangeRateMicro: true,
        currency: { select: { minorUnit: true } },
      },
    }),
  ]);

  const baseMinorUnit = baseCurrency?.minorUnit ?? 2;
  const baseScale = 10n ** BigInt(baseMinorUnit);
  // invoice total (invoice minor units) → base minor units, using the snapshot rate
  const todayTotalBaseMinor = todayRows.reduce(
    (sum, r) =>
      sum +
      mulDiv(
        r.totalMinor * r.exchangeRateMicro,
        baseScale,
        10n ** BigInt(r.currency.minorUnit) * 1_000_000n,
      ),
    0n,
  );

  const missingPrices = await findItemsWithoutPrice(db);

  return {
    branches,
    packages,
    products,
    cardProducts,
    serviceItems,
    users,
    invoices,
    todayInvoices,
    priceChanges,
    missingPrices,
    baseCurrency: baseCurrency
      ? { id: baseCurrency.id, code: baseCurrency.code, minorUnit: baseCurrency.minorUnit }
      : null,
    todayTotalBaseMinor: todayTotalBaseMinor.toString(),
    company: company ? { name: company.name, logoPath: company.logoPath } : null,
  };
}

/** Items that exist but have no GLOBAL price — a real sales blocker worth surfacing. */
export async function findItemsWithoutPrice(
  db: Db,
): Promise<Array<{ itemKind: string; itemId: string; itemName: string }>> {
  const out: Array<{ itemKind: string; itemId: string; itemName: string }> = [];
  const sources: Array<[string, string]> = [
    ['PACKAGE', 'package'],
    ['PRODUCT', 'product'],
    ['CARD_PRODUCT', 'cardProduct'],
    ['SERVICE', 'serviceItem'],
  ];
  for (const [kind, model] of sources) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items: Array<{ id: string; name: string }> = await (db as any)[model].findMany({
      where: { isActive: true },
      select: { id: true, name: true },
    });
    if (items.length === 0) continue;
    const priced = await db.price.findMany({
      where: { itemKind: kind, itemId: { in: items.map((i) => i.id) }, effectiveTo: null },
      select: { itemId: true },
    });
    const pricedIds = new Set(priced.map((p) => p.itemId));
    for (const item of items) {
      if (!pricedIds.has(item.id)) out.push({ itemKind: kind, itemId: item.id, itemName: item.name });
    }
  }
  return out;
}
