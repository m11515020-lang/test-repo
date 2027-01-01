import type { Db } from '@isp/db';
import type { BranchDto } from '@isp/shared';
import { Errors } from './errors';
import { writeAudit, type Actor } from './audit';

interface BranchRow {
  id: string;
  code: string;
  name: string;
  logoPath: string | null;
  address: string | null;
  supportPhones: string | null;
  managerName: string | null;
  currencyId: string | null;
  settings: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function parsePhones(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseSettings(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function toDto(row: BranchRow): BranchDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    logoPath: row.logoPath,
    address: row.address,
    supportPhones: parsePhones(row.supportPhones),
    managerName: row.managerName,
    currencyId: row.currencyId,
    settings: parseSettings(row.settings),
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface BranchInput {
  code?: string;
  name?: string;
  logoPath?: string | null;
  address?: string | null;
  supportPhones?: string[];
  managerName?: string | null;
  currencyId?: string | null;
  settings?: Record<string, unknown>;
  isActive?: boolean;
}

export async function listBranches(db: Db): Promise<BranchDto[]> {
  const rows = await db.branch.findMany({ orderBy: { name: 'asc' } });
  return rows.map(toDto);
}

export async function getBranch(db: Db, id: string): Promise<BranchDto> {
  const row = await db.branch.findUnique({ where: { id } });
  if (!row) throw Errors.notFound('الفرع غير موجود');
  return toDto(row);
}

export async function createBranch(
  db: Db,
  actor: Actor,
  input: BranchInput & { code: string; name: string },
): Promise<BranchDto> {
  const exists = await db.branch.findUnique({ where: { code: input.code } });
  if (exists) throw Errors.conflict(`رمز الفرع «${input.code}» مستخدم بالفعل`);
  if (input.currencyId) await assertCurrency(db, input.currencyId);

  const branch = await db.$transaction(async (tx) => {
    const row = await tx.branch.create({
      data: {
        code: input.code,
        name: input.name,
        logoPath: input.logoPath ?? null,
        address: input.address ?? null,
        supportPhones: input.supportPhones ? JSON.stringify(input.supportPhones) : null,
        managerName: input.managerName ?? null,
        currencyId: input.currencyId ?? null,
        settings: input.settings ? JSON.stringify(input.settings) : null,
        isActive: input.isActive ?? true,
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'BRANCH_CREATE',
      entityType: 'Branch',
      entityId: row.id,
      after: { code: row.code, name: row.name },
      ip: actor.ip,
    });
    return row;
  });
  return toDto(branch);
}

export async function updateBranch(
  db: Db,
  actor: Actor,
  id: string,
  input: BranchInput & { typeName?: string },
): Promise<BranchDto> {
  const existing = await db.branch.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('الفرع غير موجود');
  if (input.currencyId) await assertCurrency(db, input.currencyId);

  const updated = await db.$transaction(async (tx) => {
    const row = await tx.branch.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.logoPath !== undefined ? { logoPath: input.logoPath } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.supportPhones !== undefined
          ? { supportPhones: input.supportPhones ? JSON.stringify(input.supportPhones) : null }
          : {}),
        ...(input.managerName !== undefined ? { managerName: input.managerName } : {}),
        ...(input.currencyId !== undefined ? { currencyId: input.currencyId } : {}),
        ...(input.settings !== undefined
          ? { settings: input.settings ? JSON.stringify(input.settings) : null }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'BRANCH_UPDATE',
      entityType: 'Branch',
      entityId: id,
      before: toDto(existing),
      after: toDto(row),
      ip: actor.ip,
    });
    return row;
  });
  return toDto(updated);
}

async function assertCurrency(db: Db, currencyId: string): Promise<void> {
  const c = await db.currency.findUnique({ where: { id: currencyId } });
  if (!c) throw Errors.notFound('العملة غير موجودة');
}
