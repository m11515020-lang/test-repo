import type { Db } from '@isp/db';
import type { CurrencyDto, ExchangeRateDto, TaxRateDto } from '@isp/shared';
import { Errors } from './errors';
import { writeAudit, type Actor } from './audit';

type CurrencyRow = {
  id: string;
  code: string;
  name: string;
  symbol: string | null;
  minorUnit: number;
  isBase: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function currencyDto(c: CurrencyRow): CurrencyDto {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    symbol: c.symbol,
    minorUnit: c.minorUnit,
    isBase: c.isBase,
    isActive: c.isActive,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export async function listCurrencies(db: Db): Promise<CurrencyDto[]> {
  const rows = await db.currency.findMany({ orderBy: [{ isBase: 'desc' }, { code: 'asc' }] });
  return rows.map(currencyDto);
}

export async function createCurrency(
  db: Db,
  actor: Actor,
  input: { code: string; name: string; symbol?: string | null; minorUnit?: number; isBase?: boolean },
): Promise<CurrencyDto> {
  const exists = await db.currency.findUnique({ where: { code: input.code } });
  if (exists) throw Errors.conflict(`العملة ${input.code} موجودة بالفعل`);
  if (input.isBase) {
    const base = await db.currency.findFirst({ where: { isBase: true } });
    if (base) throw Errors.conflict('توجد عملة أساس بالفعل. غيّرها من شاشة العملات أولاً.');
  }
  const row = await db.$transaction(async (tx) => {
    const created = await tx.currency.create({
      data: {
        code: input.code,
        name: input.name,
        symbol: input.symbol ?? null,
        minorUnit: input.minorUnit ?? 2,
        isBase: input.isBase ?? false,
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'CURRENCY_CREATE',
      entityType: 'Currency',
      entityId: created.id,
      after: { code: created.code, name: created.name, minorUnit: created.minorUnit },
      ip: actor.ip,
    });
    return created;
  });
  return currencyDto(row);
}

export async function updateCurrency(
  db: Db,
  actor: Actor,
  id: string,
  input: { name?: string; symbol?: string | null; minorUnit?: number; isBase?: boolean; isActive?: boolean },
): Promise<CurrencyDto> {
  const existing = await db.currency.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('العملة غير موجودة');
  if (input.isBase === false && existing.isBase) {
    throw Errors.validation('لا يمكن إلغاء عملة الأساس. عيّن عملة أساس أخرى بدلاً منها.');
  }
  if (input.isBase && !existing.isBase) {
    const base = await db.currency.findFirst({ where: { isBase: true } });
    if (base) throw Errors.conflict('توجد عملة أساس بالفعل');
  }
  const row = await db.$transaction(async (tx) => {
    const updated = await tx.currency.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.symbol !== undefined ? { symbol: input.symbol } : {}),
        ...(input.minorUnit !== undefined ? { minorUnit: input.minorUnit } : {}),
        ...(input.isBase !== undefined ? { isBase: input.isBase } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'CURRENCY_UPDATE',
      entityType: 'Currency',
      entityId: id,
      before: currencyDto(existing),
      after: currencyDto(updated),
      ip: actor.ip,
    });
    return updated;
  });
  return currencyDto(row);
}

function rateDto(r: {
  id: string;
  currencyId: string;
  rateMicro: bigint;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  createdAt: Date;
}): ExchangeRateDto {
  return {
    id: r.id,
    currencyId: r.currencyId,
    rateMicro: r.rateMicro.toString(),
    effectiveFrom: r.effectiveFrom.toISOString(),
    effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function listRates(db: Db, currencyId: string): Promise<ExchangeRateDto[]> {
  const rows = await db.exchangeRate.findMany({
    where: { currencyId },
    orderBy: { effectiveFrom: 'desc' },
  });
  return rows.map(rateDto);
}

/**
 * Add a new exchange rate. The previously open rate is closed at the new
 * effective instant — history is preserved, invoices already issued are untouched.
 */
export async function addRate(
  db: Db,
  actor: Actor,
  input: { currencyId: string; rateMicro: string; effectiveFrom?: string },
): Promise<ExchangeRateDto> {
  const currency = await db.currency.findUnique({ where: { id: input.currencyId } });
  if (!currency) throw Errors.notFound('العملة غير موجودة');
  if (currency.isBase) throw Errors.validation('عملة الأساس سعرها ثابت 1,000,000');
  const rate = BigInt(input.rateMicro);
  if (rate <= 0n) throw Errors.validation('سعر الصرف يجب أن يكون أكبر من صفر');
  const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : new Date();
  if (Number.isNaN(effectiveFrom.getTime())) throw Errors.validation('تاريخ السريان غير صالح');

  const row = await db.$transaction(async (tx) => {
    const open = await tx.exchangeRate.findFirst({
      where: { currencyId: input.currencyId, effectiveTo: null },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (open) {
      await tx.exchangeRate.update({ where: { id: open.id }, data: { effectiveTo: effectiveFrom } });
    }
    const created = await tx.exchangeRate.create({
      data: {
        currencyId: input.currencyId,
        rateMicro: rate,
        effectiveFrom,
        createdBy: actor.userId,
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'EXCHANGE_RATE_ADD',
      entityType: 'ExchangeRate',
      entityId: created.id,
      before: open ? { rateMicro: open.rateMicro.toString() } : null,
      after: { rateMicro: rate.toString(), effectiveFrom: effectiveFrom.toISOString() },
      ip: actor.ip,
    });
    return created;
  });
  return rateDto(row);
}

function taxDto(t: {
  id: string;
  name: string;
  rateBp: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}): TaxRateDto {
  return {
    id: t.id,
    name: t.name,
    rateBp: t.rateBp,
    isActive: t.isActive,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export async function listTaxes(db: Db): Promise<TaxRateDto[]> {
  const rows = await db.taxRate.findMany({ orderBy: { name: 'asc' } });
  return rows.map(taxDto);
}

export async function createTax(
  db: Db,
  actor: Actor,
  input: { name: string; rateBp: number; isActive?: boolean },
): Promise<TaxRateDto> {
  const row = await db.$transaction(async (tx) => {
    const created = await tx.taxRate.create({
      data: { name: input.name, rateBp: input.rateBp, isActive: input.isActive ?? true },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'TAX_CREATE',
      entityType: 'TaxRate',
      entityId: created.id,
      after: { name: created.name, rateBp: created.rateBp },
      ip: actor.ip,
    });
    return created;
  });
  return taxDto(row);
}

export async function updateTax(
  db: Db,
  actor: Actor,
  id: string,
  input: { name?: string; rateBp?: number; isActive?: boolean },
): Promise<TaxRateDto> {
  const existing = await db.taxRate.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('نسبة الضريبة غير موجودة');
  const row = await db.$transaction(async (tx) => {
    const updated = await tx.taxRate.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.rateBp !== undefined ? { rateBp: input.rateBp } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'TAX_UPDATE',
      entityType: 'TaxRate',
      entityId: id,
      before: taxDto(existing),
      after: taxDto(updated),
      ip: actor.ip,
    });
    return updated;
  });
  return taxDto(row);
}
