import crypto from 'node:crypto';
import type { Db } from '@isp/db';
import type { ItemKind, PriceScope } from '@isp/shared';
import { AppError, Errors } from './errors';
import { writeAudit, type Actor } from './audit';
import { applyBasisPoints, parseMinor } from './money';

export const SCOPE_ORDER: PriceScope[] = ['AGENT', 'BRANCH', 'GLOBAL'];

/* ------------------------------------------------------------------ items */

const ITEM_MODELS = {
  PACKAGE: 'package',
  PRODUCT: 'product',
  CARD_PRODUCT: 'cardProduct',
  SERVICE: 'serviceItem',
} as const;

export async function itemName(
  db: Db,
  itemKind: ItemKind,
  itemId: string,
): Promise<string> {
  const model = ITEM_MODELS[itemKind];
  if (!model) throw Errors.validation(`نوع العنصر غير مدعوم: ${itemKind}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const row = await (db as any)[model].findUnique({ where: { id: itemId } });
  if (!row) throw Errors.notFound('العنصر المسعّر غير موجود');
  return row.name as string;
}

/* -------------------------------------------------------------- currencies */

export interface CurrencyInfo {
  id: string;
  code: string;
  minorUnit: number;
  isBase: boolean;
}

export async function getCurrency(db: Db, currencyId: string): Promise<CurrencyInfo> {
  const c = await db.currency.findUnique({ where: { id: currencyId } });
  if (!c) throw Errors.notFound('العملة غير موجودة');
  return { id: c.id, code: c.code, minorUnit: c.minorUnit, isBase: c.isBase };
}

/** Effective rate of `currencyId` to the base currency at `at`, × 1e6. */
export async function getRateMicro(
  db: Db,
  currencyId: string,
  at: Date = new Date(),
): Promise<bigint> {
  const currency = await getCurrency(db, currencyId);
  if (currency.isBase) return 1_000_000n;
  const rate = await db.exchangeRate.findFirst({
    where: {
      currencyId,
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
    },
    orderBy: { effectiveFrom: 'desc' },
  });
  if (!rate) {
    throw new AppError(
      'RATE_MISSING',
      `لا يوجد سعر صرف ساري للعملة ${currency.code}. أضف سعر صرف من شاشة العملات.`,
      412,
    );
  }
  return rate.rateMicro;
}

/* ----------------------------------------------------------------- prices */

export interface EffectivePrice {
  priceId: string;
  itemKind: ItemKind;
  itemId: string;
  scope: PriceScope;
  scopeId: string | null;
  currencyId: string;
  amountMinor: string;
  effectiveFrom: Date;
}

export async function resolveEffectivePrice(
  db: Db,
  opts: {
    itemKind: ItemKind;
    itemId: string;
    branchId?: string | null;
    agentId?: string | null;
    at?: Date;
  },
): Promise<EffectivePrice | null> {
  const at = opts.at ?? new Date();
  const candidates: Array<{ scope: PriceScope; scopeId: string | null }> = [];
  if (opts.agentId) candidates.push({ scope: 'AGENT', scopeId: opts.agentId });
  if (opts.branchId) candidates.push({ scope: 'BRANCH', scopeId: opts.branchId });
  candidates.push({ scope: 'GLOBAL', scopeId: null });

  for (const c of candidates) {
    const row = await db.price.findFirst({
      where: {
        itemKind: opts.itemKind,
        itemId: opts.itemId,
        scope: c.scope,
        scopeId: c.scopeId,
        effectiveFrom: { lte: at },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (row) {
      return {
        priceId: row.id,
        itemKind: row.itemKind as ItemKind,
        itemId: row.itemId,
        scope: row.scope as PriceScope,
        scopeId: row.scopeId,
        currencyId: row.currencyId,
        amountMinor: row.amountMinor.toString(),
        effectiveFrom: row.effectiveFrom,
      };
    }
  }
  return null;
}

export interface SetPriceInput {
  itemKind: ItemKind;
  itemId: string;
  scope: PriceScope;
  scopeId?: string | null;
  currencyId: string;
  amountMinor: string;
  effectiveFrom?: string;
}

export interface PriceView {
  id: string;
  itemKind: string;
  itemId: string;
  itemName: string;
  scope: string;
  scopeId: string | null;
  currencyId: string;
  amountMinor: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
}

function priceView(
  row: {
    id: string;
    itemKind: string;
    itemId: string;
    scope: string;
    scopeId: string | null;
    currencyId: string;
    amountMinor: bigint;
    effectiveFrom: Date;
    effectiveTo: Date | null;
    createdAt: Date;
  },
  name: string,
): PriceView {
  return {
    id: row.id,
    itemKind: row.itemKind,
    itemId: row.itemId,
    itemName: name,
    scope: row.scope,
    scopeId: row.scopeId,
    currencyId: row.currencyId,
    amountMinor: row.amountMinor.toString(),
    effectiveFrom: row.effectiveFrom.toISOString(),
    effectiveTo: row.effectiveTo ? row.effectiveTo.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Set a price. Never mutates historical prices' amounts:
 * the open row for the same key is closed (effectiveTo) and a new row is inserted,
 * so every past invoice can still be traced to the price that was in force.
 * Every change is audited with who/when/before/after.
 */
export async function setPrice(
  db: Db,
  actor: Actor,
  input: SetPriceInput,
): Promise<PriceView> {
  const amount = parseMinor(input.amountMinor);
  if (amount <= 0n) throw Errors.validation('السعر يجب أن يكون أكبر من صفر');
  if (input.scope !== 'GLOBAL' && !input.scopeId) {
    throw Errors.validation('التخصيص يتطلب تحديد الفرع أو الوكيل');
  }
  if (input.scope === 'GLOBAL' && input.scopeId) {
    throw Errors.validation('السعر العام لا يقبل معرّف تخصيص');
  }

  const name = await itemName(db, input.itemKind, input.itemId);
  await getCurrency(db, input.currencyId); // existence check
  const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : new Date();
  if (Number.isNaN(effectiveFrom.getTime())) {
    throw Errors.validation('تاريخ السريان غير صالح');
  }

  const result = await db.$transaction(async (tx) => {
    const scopeId = input.scope === 'GLOBAL' ? null : (input.scopeId ?? null);
    const open = await tx.price.findFirst({
      where: {
        itemKind: input.itemKind,
        itemId: input.itemId,
        scope: input.scope,
        scopeId,
        effectiveTo: null,
      },
      orderBy: { effectiveFrom: 'desc' },
    });

    const before = open
      ? {
          amountMinor: open.amountMinor.toString(),
          currencyId: open.currencyId,
          effectiveFrom: open.effectiveFrom.toISOString(),
        }
      : null;

    let row;
    if (open && open.effectiveFrom.getTime() === effectiveFrom.getTime()) {
      // Same instant: correct the row in place, keeping an audit trail.
      row = await tx.price.update({
        where: { id: open.id },
        data: { amountMinor: amount, currencyId: input.currencyId, createdBy: actor.userId },
      });
    } else {
      if (open) {
        await tx.price.update({
          where: { id: open.id },
          data: { effectiveTo: effectiveFrom },
        });
      }
      row = await tx.price.create({
        data: {
          itemKind: input.itemKind,
          itemId: input.itemId,
          scope: input.scope,
          scopeId,
          currencyId: input.currencyId,
          amountMinor: amount,
          effectiveFrom,
          createdBy: actor.userId,
        },
      });
    }

    await writeAudit(tx, {
      userId: actor.userId,
      action: 'PRICE_SET',
      entityType: 'Price',
      entityId: row.id,
      before,
      after: {
        itemKind: input.itemKind,
        itemId: input.itemId,
        itemName: name,
        scope: input.scope,
        scopeId,
        amountMinor: amount.toString(),
        currencyId: input.currencyId,
        effectiveFrom: effectiveFrom.toISOString(),
      },
      ip: actor.ip,
    });

    return row;
  });

  return priceView(result, name);
}

export async function getPriceHistory(
  db: Db,
  itemKind: ItemKind,
  itemId: string,
): Promise<PriceView[]> {
  const name = await itemName(db, itemKind, itemId);
  const rows = await db.price.findMany({
    where: { itemKind, itemId },
    orderBy: [{ scope: 'asc' }, { effectiveFrom: 'desc' }],
  });
  return rows.map((r) => priceView(r, name));
}

/* -------------------------------------------------------------- bulk edit */

export interface BulkEditInput {
  itemKind: ItemKind;
  scope: PriceScope;
  scopeId?: string | null;
  currencyId?: string | null;
  nameContains?: string;
  mode: 'set' | 'percent';
  amountMinor?: string;
  percentBp?: number;
}

export interface BulkRow {
  itemId: string;
  itemName: string;
  scope: PriceScope;
  scopeId: string | null;
  currencyId: string | null;
  oldAmountMinor: string;
  newAmountMinor: string;
  changed: boolean;
  skipReason?: string;
}

export interface BulkPreviewResult {
  rows: BulkRow[];
  stateHash: string;
  changedCount: number;
  skippedCount: number;
}

async function listItems(
  db: Db,
  itemKind: ItemKind,
): Promise<Array<{ id: string; name: string; isActive: boolean }>> {
  const model = ITEM_MODELS[itemKind];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db as any)[model].findMany({ orderBy: { name: 'asc' } });
  return rows.map((r: { id: string; name: string; isActive: boolean }) => ({
    id: r.id,
    name: r.name,
    isActive: r.isActive,
  }));
}

function stateHashOf(rows: BulkRow[]): string {
  const payload = rows
    .map((r) => `${r.itemId}|${r.oldAmountMinor}|${r.currencyId ?? ''}`)
    .sort()
    .join('\n');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

async function computeBulk(db: Db, input: BulkEditInput): Promise<BulkPreviewResult> {
  if (!input.currencyId && input.mode === 'set') {
    throw Errors.validation('حدد العملة عند تحديد سعر ثابت');
  }
  if (input.mode === 'set' && !input.amountMinor) {
    throw Errors.validation('حدد السعر الجديد');
  }
  if (input.mode === 'percent' && (input.percentBp === undefined || input.percentBp === null)) {
    throw Errors.validation('حدد نسبة التغيير');
  }
  const scopeId = input.scope === 'GLOBAL' ? null : (input.scopeId ?? null);
  if (input.scope !== 'GLOBAL' && !scopeId) {
    throw Errors.validation('التخصيص يتطلب تحديد الفرع أو الوكيل');
  }

  const items = await listItems(db, input.itemKind);
  const filtered = input.nameContains
    ? items.filter((i) => i.name.toLowerCase().includes(input.nameContains!.toLowerCase()))
    : items;

  const rows: BulkRow[] = [];
  for (const item of filtered) {
    const current = await db.price.findFirst({
      where: {
        itemKind: input.itemKind,
        itemId: item.id,
        scope: input.scope,
        scopeId,
        effectiveTo: null,
      },
      orderBy: { effectiveFrom: 'desc' },
    });
    const oldAmountMinor = current ? current.amountMinor.toString() : '0';
    const currencyId = input.currencyId ?? current?.currencyId ?? null;

    if (!item.isActive) {
      rows.push({
        itemId: item.id,
        itemName: item.name,
        scope: input.scope,
        scopeId,
        currencyId,
        oldAmountMinor,
        newAmountMinor: oldAmountMinor,
        changed: false,
        skipReason: 'العنصر غير مفعّل',
      });
      continue;
    }

    let newAmount: bigint;
    if (input.mode === 'set') {
      newAmount = parseMinor(input.amountMinor!);
    } else {
      if (!current) {
        rows.push({
          itemId: item.id,
          itemName: item.name,
          scope: input.scope,
          scopeId,
          currencyId,
          oldAmountMinor,
          newAmountMinor: oldAmountMinor,
          changed: false,
          skipReason: 'لا يوجد سعر حالي لتطبيق النسبة',
        });
        continue;
      }
      newAmount = applyBasisPoints(current.amountMinor, input.percentBp!);
      if (newAmount < 0n) newAmount = 0n;
    }

    rows.push({
      itemId: item.id,
      itemName: item.name,
      scope: input.scope,
      scopeId,
      currencyId,
      oldAmountMinor,
      newAmountMinor: newAmount.toString(),
      changed: newAmount.toString() !== oldAmountMinor || !current,
    });
  }

  return {
    rows,
    stateHash: stateHashOf(rows),
    changedCount: rows.filter((r) => r.changed).length,
    skippedCount: rows.filter((r) => !r.changed).length,
  };
}

/** Preview only — writes nothing. */
export async function bulkPreview(db: Db, input: BulkEditInput): Promise<BulkPreviewResult> {
  return computeBulk(db, input);
}

/**
 * Apply a bulk price change. The caller MUST pass the stateHash returned by the
 * preview; if prices changed in between, we refuse rather than silently overwrite.
 */
export async function bulkApply(
  db: Db,
  actor: Actor,
  input: BulkEditInput & { stateHash: string },
): Promise<{ applied: number; rows: BulkRow[] }> {
  const preview = await computeBulk(db, input);
  if (preview.stateHash !== input.stateHash) {
    throw Errors.conflict(
      'تغيّرت الأسعار بعد المعاينة. أعد المعاينة قبل التطبيق حتى لا تُطمس تغييرات الآخرين.',
    );
  }
  const toApply = preview.rows.filter((r) => r.changed && !r.skipReason);
  for (const row of toApply) {
    await setPrice(db, actor, {
      itemKind: input.itemKind,
      itemId: row.itemId,
      scope: input.scope,
      scopeId: input.scopeId ?? null,
      currencyId: row.currencyId!,
      amountMinor: row.newAmountMinor,
    });
  }
  await writeAudit(db, {
    userId: actor.userId,
    action: 'PRICE_BULK_APPLY',
    entityType: 'Price',
    before: null,
    after: {
      mode: input.mode,
      itemKind: input.itemKind,
      scope: input.scope,
      scopeId: input.scopeId ?? null,
      applied: toApply.length,
      changes: toApply.map((r) => ({
        itemId: r.itemId,
        name: r.itemName,
        from: r.oldAmountMinor,
        to: r.newAmountMinor,
      })),
    },
    ip: actor.ip,
  });
  return { applied: toApply.length, rows: preview.rows };
}
