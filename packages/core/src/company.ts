import type { Db } from '@isp/db';
import type { CompanyDto } from '@isp/shared';
import { Errors } from './errors';
import { writeAudit, type Actor } from './audit';

type CompanyRow = {
  id: string;
  name: string;
  logoPath: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  defaultCurrencyId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function dto(c: CompanyRow): CompanyDto {
  return {
    id: c.id,
    name: c.name,
    logoPath: c.logoPath,
    phone: c.phone,
    email: c.email,
    address: c.address,
    defaultCurrencyId: c.defaultCurrencyId,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export async function getCompany(db: Db): Promise<CompanyDto | null> {
  const row = await db.company.findFirst({ orderBy: { createdAt: 'asc' } });
  return row ? dto(row) : null;
}

/** Create-or-update the single company record (name/logo are user-editable). */
export async function saveCompany(
  db: Db,
  actor: Actor,
  input: {
    name?: string;
    logoPath?: string | null;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    defaultCurrencyId?: string | null;
  },
): Promise<CompanyDto> {
  const existing = await db.company.findFirst({ orderBy: { createdAt: 'asc' } });
  if (input.defaultCurrencyId) {
    const c = await db.currency.findUnique({ where: { id: input.defaultCurrencyId } });
    if (!c) throw Errors.notFound('العملة غير موجودة');
  }

  const row = await db.$transaction(async (tx) => {
    const saved = existing
      ? await tx.company.update({ where: { id: existing.id }, data: { ...input } })
      : await tx.company.create({
          data: {
            name: input.name ?? 'ISP-in-a-Box',
            logoPath: input.logoPath ?? null,
            phone: input.phone ?? null,
            email: input.email ?? null,
            address: input.address ?? null,
            defaultCurrencyId: input.defaultCurrencyId ?? null,
          },
        });
    await writeAudit(tx, {
      userId: actor.userId,
      action: existing ? 'COMPANY_UPDATE' : 'COMPANY_CREATE',
      entityType: 'Company',
      entityId: saved.id,
      before: existing ? dto(existing) : null,
      after: dto(saved),
      ip: actor.ip,
    });
    return saved;
  });
  return dto(row);
}
