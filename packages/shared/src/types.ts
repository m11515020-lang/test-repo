/**
 * Shared contracts between the local service and the desktop UI.
 * Amounts are ALWAYS integers in the smallest currency unit (BigInt in core),
 * transported over JSON as decimal strings. No float anywhere.
 */

export const PERMISSIONS = [
  { key: 'dashboard.view', nameAr: 'عرض لوحة التحكم' },
  { key: 'branches.view', nameAr: 'عرض الفروع' },
  { key: 'branches.manage', nameAr: 'إدارة الفروع' },
  { key: 'pricing.view', nameAr: 'عرض الأسعار والباقات' },
  { key: 'pricing.manage', nameAr: 'إدارة الأسعار والباقات' },
  { key: 'users.view', nameAr: 'عرض المستخدمين' },
  { key: 'users.manage', nameAr: 'إدارة المستخدمين' },
  { key: 'roles.manage', nameAr: 'إدارة الأدوار والصلاحيات' },
  { key: 'audit.view', nameAr: 'عرض سجل التدقيق' },
  { key: 'settings.manage', nameAr: 'إدارة إعدادات الشركة' },
  { key: 'invoices.view', nameAr: 'عرض الفواتير' },
  { key: 'invoices.create', nameAr: 'إنشاء الفواتير' },
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];

export const ITEM_KINDS = ['PACKAGE', 'PRODUCT', 'CARD_PRODUCT', 'SERVICE'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const PRICE_SCOPES = ['GLOBAL', 'BRANCH', 'AGENT'] as const;
export type PriceScope = (typeof PRICE_SCOPES)[number];

export const SERVICE_KINDS = ['INSTALLATION', 'MAINTENANCE', 'FINE', 'OTHER'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export const CUSTOMER_TYPES = ['SUBSCRIBER', 'AGENT', 'WALKIN'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const INVOICE_STATUSES = ['DRAFT', 'PAID', 'REFUNDED', 'VOID'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** Error shape returned by the service: { error: { code, message } } */
export interface ApiErrorBody {
  error: { code: string; message: string };
}

export interface UserDto {
  id: string;
  username: string;
  displayName: string;
  roleId: string;
  roleName: string;
  branchId: string | null;
  isActive: boolean;
  lockedUntil: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  permissions: string[];
}

export interface BranchDto {
  id: string;
  code: string;
  name: string;
  logoPath: string | null;
  address: string | null;
  supportPhones: string[];
  managerName: string | null;
  currencyId: string | null;
  settings: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PackageDto {
  id: string;
  name: string;
  description: string | null;
  durationDays: number;
  quotaMB: number | null;
  speedDownKbps: number | null;
  speedUpKbps: number | null;
  branchId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductDto {
  id: string;
  name: string;
  sku: string | null;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CardProductDto {
  id: string;
  name: string;
  validityDays: number;
  quotaMB: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceItemDto {
  id: string;
  kind: ServiceKind;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CurrencyDto {
  id: string;
  code: string;
  name: string;
  symbol: string | null;
  minorUnit: number;
  isBase: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ExchangeRateDto {
  id: string;
  currencyId: string;
  /** rate to base currency × 1_000_000, as decimal string */
  rateMicro: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
}

export interface TaxRateDto {
  id: string;
  name: string;
  /** basis points: 500 = 5% */
  rateBp: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PriceDto {
  id: string;
  itemKind: ItemKind;
  itemId: string;
  scope: PriceScope;
  scopeId: string | null;
  currencyId: string;
  /** amount in smallest unit, as decimal string */
  amountMinor: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
}

export interface EffectivePriceDto {
  priceId: string;
  itemKind: ItemKind;
  itemId: string;
  scope: PriceScope;
  scopeId: string | null;
  currencyId: string;
  amountMinor: string;
  effectiveFrom: string;
}

export interface BulkPreviewRow {
  itemId: string;
  itemName: string;
  scope: PriceScope;
  scopeId: string | null;
  currencyId: string;
  oldAmountMinor: string;
  newAmountMinor: string;
}

export interface InvoiceLineDto {
  id: string;
  itemKind: ItemKind;
  itemId: string;
  itemName: string;
  qty: number;
  /** unit price snapshot, in invoice currency */
  amountMinor: string;
  currencyId: string;
  /** original price snapshot before conversion (if currency differed) */
  originalAmountMinor: string | null;
  originalCurrencyId: string | null;
}

export interface InvoiceDto {
  id: string;
  number: string;
  branchId: string | null;
  customerType: CustomerType;
  customerId: string | null;
  currencyId: string;
  /** snapshot: rate of invoice currency to base × 1_000_000 */
  exchangeRateMicro: string;
  subtotalMinor: string;
  taxMinor: string;
  discountMinor: string;
  totalMinor: string;
  status: InvoiceStatus;
  createdBy: string | null;
  createdAt: string;
  lines: InvoiceLineDto[];
}

export interface RoleDto {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissionKeys: string[];
}

export interface AuditLogDto {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: string;
}

export interface CompanyDto {
  id: string;
  name: string;
  logoPath: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  defaultCurrencyId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LoginResponse {
  token: string;
  user: UserDto;
  mustChangePassword: boolean;
}

/** WebSocket event pushed by the service */
export interface ServiceEvent {
  type: string;
  data: unknown;
  at: string;
}

/** Dashboard aggregates (computed by the service, shown as-is). */
export interface DashboardSummary {
  branches: number;
  packages: number;
  products: number;
  cardProducts: number;
  serviceItems: number;
  users: number;
  invoices: number;
  todayInvoices: number;
  priceChanges: number;
  missingPrices: Array<{ itemKind: string; itemId: string; itemName: string }>;
  baseCurrency: { id: string; code: string; minorUnit: number } | null;
  todayTotalBaseMinor: string;
  company: { name: string; logoPath: string | null } | null;
}

export interface PricingOverviewRow {
  itemKind: ItemKind;
  id: string;
  name: string;
  isActive: boolean;
  price: {
    priceId: string;
    itemKind: ItemKind;
    itemId: string;
    scope: PriceScope;
    scopeId: string | null;
    currencyId: string;
    amountMinor: string;
    effectiveFrom: string;
  } | null;
}

/** Service runtime event pushed over WebSocket. */
export interface RuntimeEvent {
  type: string;
  data: unknown;
  at: string;
}
