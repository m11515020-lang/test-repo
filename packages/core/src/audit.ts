import type { Db, Tx } from '@isp/db';

/** Authenticated principal passed to every business function. */
export interface Actor {
  userId: string;
  username: string;
  permissions: string[];
  branchId: string | null;
  ip?: string | null;
}

export type AuditEntity =
  | 'Price'
  | 'Invoice'
  | 'Branch'
  | 'User'
  | 'Role'
  | 'Currency'
  | 'ExchangeRate'
  | 'Package'
  | 'Product'
  | 'CardProduct'
  | 'ServiceItem'
  | 'TaxRate'
  | 'Company'
  | 'Session';

export interface AuditInput {
  userId: string | null;
  action: string;
  entityType: AuditEntity;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

function jsonOrNull(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
}

/**
 * Append an audit record. Audit rows are insert-only: nothing in this codebase
 * exposes update/delete on AuditLog, and the UI has no endpoint to do so.
 */
export async function writeAudit(db: Db | Tx, input: AuditInput): Promise<void> {
  await db.auditLog.create({
    data: {
      userId: input.userId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      before: jsonOrNull(input.before),
      after: jsonOrNull(input.after),
      ip: input.ip ?? null,
    },
  });
}
