import type { Db } from '@isp/db';
import type { CustomerType, InvoiceStatus, ItemKind } from '@isp/shared';
import { Errors } from './errors';
import { writeAudit, type Actor } from './audit';
import { convertMinor, mulDiv, percentOf, parseMinor } from './money';
import { getCurrency, getRateMicro, itemName, resolveEffectivePrice } from './pricing';

export interface InvoiceLineInput {
  itemKind: ItemKind;
  itemId: string;
  qty: number;
}

export interface CreateInvoiceInput {
  branchId?: string | null;
  customerType?: CustomerType;
  customerId?: string | null;
  currencyId: string;
  lines: InvoiceLineInput[];
  taxRateId?: string | null;
  discountMinor?: string;
  status?: InvoiceStatus;
}

export interface InvoiceLineView {
  id: string;
  itemKind: string;
  itemId: string;
  itemName: string;
  qty: number;
  amountMinor: string;
  currencyId: string;
  originalAmountMinor: string | null;
  originalCurrencyId: string | null;
}

export interface InvoiceView {
  id: string;
  number: string;
  branchId: string | null;
  customerType: string;
  customerId: string | null;
  currencyId: string;
  exchangeRateMicro: string;
  subtotalMinor: string;
  taxMinor: string;
  discountMinor: string;
  totalMinor: string;
  status: string;
  createdBy: string | null;
  createdAt: string;
  lines: InvoiceLineView[];
}

function toView(row: {
  id: string;
  number: string;
  branchId: string | null;
  customerType: string;
  customerId: string | null;
  currencyId: string;
  exchangeRateMicro: bigint;
  subtotalMinor: bigint;
  taxMinor: bigint;
  discountMinor: bigint;
  totalMinor: bigint;
  status: string;
  createdBy: string | null;
  createdAt: Date;
  lines: Array<{
    id: string;
    itemKind: string;
    itemId: string;
    itemName: string;
    qty: number;
    amountMinor: bigint;
    currencyId: string;
    originalAmountMinor: bigint | null;
    originalCurrencyId: string | null;
  }>;
}): InvoiceView {
  return {
    id: row.id,
    number: row.number,
    branchId: row.branchId,
    customerType: row.customerType,
    customerId: row.customerId,
    currencyId: row.currencyId,
    exchangeRateMicro: row.exchangeRateMicro.toString(),
    subtotalMinor: row.subtotalMinor.toString(),
    taxMinor: row.taxMinor.toString(),
    discountMinor: row.discountMinor.toString(),
    totalMinor: row.totalMinor.toString(),
    status: row.status,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    lines: row.lines.map((l) => ({
      id: l.id,
      itemKind: l.itemKind,
      itemId: l.itemId,
      itemName: l.itemName,
      qty: l.qty,
      amountMinor: l.amountMinor.toString(),
      currencyId: l.currencyId,
      originalAmountMinor: l.originalAmountMinor !== null ? l.originalAmountMinor.toString() : null,
      originalCurrencyId: l.originalCurrencyId,
    })),
  };
}

async function nextInvoiceNumber(tx: Db, at: Date): Promise<string> {
  const ym = `${at.getUTCFullYear()}${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
  const key = `invoice_seq:${ym}`;
  const existing = await tx.setting.findUnique({ where: { key } });
  const next = (existing ? Number(existing.value) : 0) + 1;
  await tx.setting.upsert({
    where: { key },
    update: { value: String(next) },
    create: { key, value: String(next) },
  });
  return `INV-${ym}-${String(next).padStart(6, '0')}`;
}

/**
 * Create an invoice.
 *
 * Every line stores the price, currency and exchange rate that were in force at
 * this moment. Later price edits never reach back into an existing invoice.
 */
export async function createInvoice(
  db: Db,
  actor: Actor,
  input: CreateInvoiceInput,
): Promise<InvoiceView> {
  if (!input.lines || input.lines.length === 0) {
    throw Errors.validation('الفاتورة تحتاج بنداً واحداً على الأقل');
  }
  const invoiceCurrency = await getCurrency(db, input.currencyId);
  const now = new Date();
  const invoiceRate = await getRateMicro(db, input.currencyId, now);

  // Resolve every line before opening the transaction: reads are the slow part
  // and failures must not leave a half-written invoice.
  const resolved: Array<{
    itemKind: ItemKind;
    itemId: string;
    itemName: string;
    qty: number;
    amountMinor: bigint;
    currencyId: string;
    originalAmountMinor: bigint | null;
    originalCurrencyId: string | null;
  }> = [];

  for (const line of input.lines) {
    if (!Number.isInteger(line.qty) || line.qty < 1) {
      throw Errors.validation('الكمية يجب أن تكون عدداً صحيحاً أكبر من صفر');
    }
    const name = await itemName(db, line.itemKind, line.itemId);
    const price = await resolveEffectivePrice(db, {
      itemKind: line.itemKind,
      itemId: line.itemId,
      branchId: input.branchId ?? actor.branchId ?? null,
      at: now,
    });
    if (!price) {
      throw Errors.notConfigured(
        `لا يوجد سعر ساري لـ «${name}». حدّد السعر من شاشة الأسعار أولاً.`,
      );
    }
    const priceAmount = parseMinor(price.amountMinor);
    let amountMinor = priceAmount;
    let originalAmountMinor: bigint | null = null;
    let originalCurrencyId: string | null = null;

    if (price.currencyId !== input.currencyId) {
      const priceCurrency = await getCurrency(db, price.currencyId);
      const priceRate = await getRateMicro(db, price.currencyId, now);
      amountMinor = convertMinor(
        priceAmount,
        priceCurrency.minorUnit,
        priceRate,
        invoiceCurrency.minorUnit,
        invoiceRate,
      );
      originalAmountMinor = priceAmount;
      originalCurrencyId = price.currencyId;
    }

    resolved.push({
      itemKind: line.itemKind,
      itemId: line.itemId,
      itemName: name,
      qty: line.qty,
      amountMinor,
      currencyId: input.currencyId,
      originalAmountMinor,
      originalCurrencyId,
    });
  }

  const subtotal = resolved.reduce((sum, l) => sum + l.amountMinor * BigInt(l.qty), 0n);

  let taxRateBp = 0;
  let taxName: string | null = null;
  if (input.taxRateId) {
    const tax = await db.taxRate.findUnique({ where: { id: input.taxRateId } });
    if (!tax) throw Errors.notFound('نسبة الضريبة غير موجودة');
    taxRateBp = tax.rateBp;
    taxName = tax.name;
  }
  const tax = percentOf(subtotal, taxRateBp);
  const discount = input.discountMinor ? parseMinor(input.discountMinor) : 0n;
  if (discount > subtotal + tax) {
    throw Errors.validation('الخصم أكبر من إجمالي الفاتورة');
  }
  const total = subtotal + tax - discount;

  const created = await db.$transaction(async (tx) => {
    const number = await nextInvoiceNumber(tx as unknown as Db, now);
    const invoice = await tx.invoice.create({
      data: {
        number,
        branchId: input.branchId ?? actor.branchId ?? null,
        customerType: input.customerType ?? 'WALKIN',
        customerId: input.customerId ?? null,
        currencyId: input.currencyId,
        exchangeRateMicro: invoiceRate,
        subtotalMinor: subtotal,
        taxMinor: tax,
        discountMinor: discount,
        totalMinor: total,
        status: input.status ?? 'DRAFT',
        createdBy: actor.userId,
        createdAt: now,
        lines: {
          create: resolved.map((l) => ({
            itemKind: l.itemKind,
            itemId: l.itemId,
            itemName: l.itemName,
            qty: l.qty,
            amountMinor: l.amountMinor,
            currencyId: l.currencyId,
            originalAmountMinor: l.originalAmountMinor,
            originalCurrencyId: l.originalCurrencyId,
          })),
        },
      },
      include: { lines: true },
    });

    await writeAudit(tx, {
      userId: actor.userId,
      action: 'INVOICE_CREATE',
      entityType: 'Invoice',
      entityId: invoice.id,
      before: null,
      after: {
        number: invoice.number,
        totalMinor: total.toString(),
        currencyId: input.currencyId,
        exchangeRateMicro: invoiceRate.toString(),
        status: invoice.status,
        lines: resolved.map((l) => ({
          itemName: l.itemName,
          itemId: l.itemId,
          qty: l.qty,
          amountMinor: l.amountMinor.toString(),
          originalAmountMinor: l.originalAmountMinor?.toString() ?? null,
        })),
      },
      ip: actor.ip,
    });

    return invoice;
  });

  return toView(created);
}

export async function getInvoice(db: Db, id: string): Promise<InvoiceView> {
  const row = await db.invoice.findUnique({ where: { id }, include: { lines: true } });
  if (!row) throw Errors.notFound('الفاتورة غير موجودة');
  return toView(row);
}

export async function listInvoices(
  db: Db,
  opts: { branchId?: string | null; status?: string; page?: number; pageSize?: number } = {},
): Promise<{ items: InvoiceView[]; total: number; page: number; pageSize: number }> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 50;
  const where = {
    ...(opts.branchId ? { branchId: opts.branchId } : {}),
    ...(opts.status ? { status: opts.status } : {}),
  };
  const [rows, total] = await Promise.all([
    db.invoice.findMany({
      where,
      include: { lines: true },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.invoice.count({ where }),
  ]);
  return { items: rows.map(toView), total, page, pageSize };
}

/** Status change is a correction: the invoice is never deleted. */
export async function setInvoiceStatus(
  db: Db,
  actor: Actor,
  id: string,
  status: InvoiceStatus,
): Promise<InvoiceView> {
  const existing = await db.invoice.findUnique({ where: { id }, include: { lines: true } });
  if (!existing) throw Errors.notFound('الفاتورة غير موجودة');
  if (existing.status === status) return toView(existing);
  const updated = await db.$transaction(async (tx) => {
    const row = await tx.invoice.update({
      where: { id },
      data: { status },
      include: { lines: true },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: status === 'VOID' ? 'INVOICE_VOID' : 'INVOICE_STATUS_CHANGE',
      entityType: 'Invoice',
      entityId: id,
      before: { status: existing.status },
      after: { status },
      ip: actor.ip,
    });
    return row;
  });
  return toView(updated);
}

/** Base-currency total of an invoice, using the snapshot rate (for reports). */
export function baseTotalMinor(invoice: InvoiceView, baseMinorUnit: number): bigint {
  return mulDiv(parseMinor(invoice.totalMinor) * parseMinor(invoice.exchangeRateMicro), 10n ** BigInt(baseMinorUnit), 1_000_000n);
}
