import { z } from 'zod';
import { CUSTOMER_TYPES, INVOICE_STATUSES, ITEM_KINDS, PRICE_SCOPES, SERVICE_KINDS } from './types';

export const uuidSchema = z.string().uuid('معرف غير صالح');
export const optionalUuid = uuidSchema.nullable().optional();

/** Non-negative integer amount in smallest unit, as decimal string (no float, ever). */
export const amountMinorSchema = z
  .string()
  .regex(/^\d{1,18}$/, 'المبلغ يجب أن يكون عدداً صحيحاً بأصغر وحدة');

/** Exchange rate × 1_000_000 as decimal string. */
export const rateMicroSchema = z
  .string()
  .regex(/^\d{1,18}$/, 'سعر الصرف يجب أن يكون عدداً صحيحاً (× 1,000,000)');

export const loginSchema = z.object({
  username: z.string().min(1, 'اسم المستخدم مطلوب').max(64),
  password: z.string().min(1, 'كلمة المرور مطلوبة').max(256),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(8, 'كلمة المرور 8 أحرف على الأقل').max(256),
});

const supportPhonesSchema = z.array(z.string().min(1).max(32)).max(10).optional();

export const branchCreateSchema = z.object({
  code: z.string().min(1).max(16),
  name: z.string().min(1).max(120),
  logoPath: z.string().max(512).nullable().optional(),
  address: z.string().max(512).nullable().optional(),
  supportPhones: supportPhonesSchema,
  managerName: z.string().max(120).nullable().optional(),
  currencyId: optionalUuid,
  settings: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
});
export const branchUpdateSchema = branchCreateSchema.partial();

export const packageCreateSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).nullable().optional(),
  durationDays: z.number().int().min(1).max(3650),
  quotaMB: z.number().int().min(0).max(10_000_000).nullable().optional(),
  speedDownKbps: z.number().int().min(0).max(10_000_000).nullable().optional(),
  speedUpKbps: z.number().int().min(0).max(10_000_000).nullable().optional(),
  branchId: optionalUuid,
  isActive: z.boolean().optional(),
});
export const packageUpdateSchema = packageCreateSchema.partial();

export const productCreateSchema = z.object({
  name: z.string().min(1).max(120),
  sku: z.string().max(64).nullable().optional(),
  description: z.string().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export const productUpdateSchema = productCreateSchema.partial();

export const cardProductCreateSchema = z.object({
  name: z.string().min(1).max(120),
  validityDays: z.number().int().min(1).max(3650),
  quotaMB: z.number().int().min(0).max(10_000_000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export const cardProductUpdateSchema = cardProductCreateSchema.partial();

export const serviceItemCreateSchema = z.object({
  kind: z.enum(SERVICE_KINDS),
  name: z.string().min(1).max(120),
  isActive: z.boolean().optional(),
});
export const serviceItemUpdateSchema = serviceItemCreateSchema.partial();

export const currencyCreateSchema = z.object({
  code: z.string().regex(/^[A-Z]{3}$/, 'رمز العملة 3 أحرف كبيرة (ISO)'),
  name: z.string().min(1).max(80),
  symbol: z.string().max(8).nullable().optional(),
  minorUnit: z.number().int().min(0).max(3).optional(),
  isBase: z.boolean().optional(),
});
export const currencyUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  symbol: z.string().max(8).nullable().optional(),
  minorUnit: z.number().int().min(0).max(3).optional(),
  isBase: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const rateCreateSchema = z.object({
  currencyId: uuidSchema,
  rateMicro: rateMicroSchema,
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
});

export const taxCreateSchema = z.object({
  name: z.string().min(1).max(80),
  rateBp: z.number().int().min(0).max(10000),
  isActive: z.boolean().optional(),
});
export const taxUpdateSchema = taxCreateSchema.partial();

export const setPriceSchema = z.object({
  itemKind: z.enum(ITEM_KINDS),
  itemId: uuidSchema,
  scope: z.enum(PRICE_SCOPES).default('GLOBAL'),
  scopeId: optionalUuid,
  currencyId: uuidSchema,
  amountMinor: amountMinorSchema,
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
});

export const bulkEditSchema = z.object({
  itemKind: z.enum(ITEM_KINDS),
  scope: z.enum(PRICE_SCOPES).default('GLOBAL'),
  scopeId: optionalUuid,
  currencyId: optionalUuid,
  nameContains: z.string().max(120).optional(),
  mode: z.enum(['set', 'percent']),
  amountMinor: amountMinorSchema.optional(),
  /** basis points change: 1000 = +10%, -500 = -5% */
  percentBp: z.number().int().min(-10000).max(100000).optional(),
});

export const userCreateSchema = z.object({
  username: z.string().min(2).max(64).regex(/^[A-Za-z0-9_.-]+$/, 'أحرف وأرقام و _ . - فقط'),
  password: z.string().min(8, 'كلمة المرور 8 أحرف على الأقل').max(256),
  displayName: z.string().min(1).max(120),
  roleId: uuidSchema,
  branchId: optionalUuid,
  isActive: z.boolean().optional(),
});
export const userUpdateSchema = z.object({
  displayName: z.string().min(1).max(120).optional(),
  roleId: uuidSchema.optional(),
  branchId: optionalUuid,
  isActive: z.boolean().optional(),
});

export const roleCreateSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(256).nullable().optional(),
  permissionKeys: z.array(z.string()).max(64),
});
export const roleUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(256).nullable().optional(),
  permissionKeys: z.array(z.string()).max(64).optional(),
});

export const invoiceLineInputSchema = z.object({
  itemKind: z.enum(ITEM_KINDS),
  itemId: uuidSchema,
  qty: z.number().int().min(1).max(100000).default(1),
});

export const invoiceCreateSchema = z.object({
  branchId: optionalUuid,
  customerType: z.enum(CUSTOMER_TYPES).default('WALKIN'),
  customerId: z.string().max(128).nullable().optional(),
  currencyId: uuidSchema,
  lines: z.array(invoiceLineInputSchema).min(1).max(500),
  taxRateId: optionalUuid,
  discountMinor: amountMinorSchema.optional(),
  status: z.enum(INVOICE_STATUSES).default('DRAFT'),
});

export const companyUpdateSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  logoPath: z.string().max(512).nullable().optional(),
  phone: z.string().max(64).nullable().optional(),
  email: z.string().email().max(160).nullable().optional(),
  address: z.string().max(512).nullable().optional(),
  defaultCurrencyId: optionalUuid,
});

export const auditQuerySchema = z.object({
  entityType: z.string().max(64).optional(),
  action: z.string().max(64).optional(),
  userId: optionalUuid,
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const setupStatusSchema = z.object({});

export const bootstrapSchema = z.object({
  companyName: z.string().min(1, 'اسم الشركة مطلوب').max(160),
  username: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9_.-]+$/, 'أحرف وأرقام و _ . - فقط'),
  password: z.string().min(8, 'كلمة المرور 8 أحرف على الأقل').max(256),
  displayName: z.string().min(1).max(120),
  currencyCode: z.string().regex(/^[A-Za-z]{3}$/, 'رمز العملة 3 أحرف'),
  currencyName: z.string().max(80).optional(),
  baseCountryMinorUnit: z.number().int().min(0).max(3).optional(),
});
