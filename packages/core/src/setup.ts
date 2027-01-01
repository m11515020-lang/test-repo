import type { Db } from '@isp/db';
import { PERMISSIONS, ROLE_DESCRIPTIONS, ROLE_PERMISSIONS } from '@isp/shared';
import { Errors } from './errors';
import { writeAudit } from './audit';
import { hashPassword } from './auth';

export interface SetupStatus {
  needsSetup: boolean;
  users: number;
  currency: string | null;
  company: string | null;
}

/** A freshly installed app has an empty schema and needs its first administrator. */
export async function setupStatus(db: Db): Promise<SetupStatus> {
  const [users, currency, company] = await Promise.all([
    db.user.count(),
    db.currency.findFirst({ where: { isBase: true }, select: { code: true } }),
    db.company.findFirst({ orderBy: { createdAt: 'asc' }, select: { name: true } }),
  ]);
  return {
    needsSetup: users === 0,
    users,
    currency: currency?.code ?? null,
    company: company?.name ?? null,
  };
}

export interface BootstrapInput {
  companyName: string;
  username: string;
  password: string;
  displayName: string;
  currencyCode: string;
  currencyName?: string;
  baseCountryMinorUnit?: number;
}

/**
 * First-run setup: creates the canonical roles/permissions, the base currency, the
 * company record and the first administrator — in one transaction, audited.
 * Refuses to run once any user exists (so it can never be used to add admins later).
 */
export async function bootstrapFirstAdmin(
  db: Db,
  input: BootstrapInput,
): Promise<{ userId: string; companyId: string; currencyId: string }> {
  const existing = await db.user.count();
  if (existing > 0) {
    throw Errors.conflict('تم إعداد النظام مسبقاً. سجّل الدخول بحساب المدير الحالي.');
  }
  const username = input.username.trim();
  const companyName = input.companyName.trim();
  const currencyCode = input.currencyCode.trim().toUpperCase();
  if (!/^[A-Za-z0-9_.-]{2,64}$/.test(username)) {
    throw Errors.validation('اسم المستخدم: أحرف وأرقام و _ . - فقط (حرفان على الأقل)');
  }
  if (input.password.length < 8) {
    throw Errors.validation('كلمة المرور 8 أحرف على الأقل');
  }
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    throw Errors.validation('رمز العملة 3 أحرف لاتينية (ISO)');
  }
  if (!companyName) throw Errors.validation('اسم الشركة مطلوب');

  const passwordHash = await hashPassword(input.password);

  return db.$transaction(async (tx) => {
    // Permissions (idempotent: safe if a previous attempt was interrupted)
    for (const p of PERMISSIONS) {
      await tx.permission.upsert({
        where: { key: p.key },
        update: { name: p.nameAr },
        create: { key: p.key, name: p.nameAr },
      });
    }

    for (const [roleName, keys] of Object.entries(ROLE_PERMISSIONS)) {
      const role = await tx.role.upsert({
        where: { name: roleName },
        update: {},
        create: { name: roleName, isSystem: true, description: ROLE_DESCRIPTIONS[roleName] ?? null },
      });
      for (const key of keys) {
        const perm = await tx.permission.findUniqueOrThrow({ where: { key } });
        await tx.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
    }

    const currency = await tx.currency.upsert({
      where: { code: currencyCode },
      update: { isBase: true },
      create: {
        code: currencyCode,
        name: input.currencyName?.trim() || currencyCode,
        minorUnit: input.baseCountryMinorUnit ?? 2,
        isBase: true,
      },
    });

    const company = await tx.company.create({
      data: { name: companyName, defaultCurrencyId: currency.id },
    });

    const adminRole = await tx.role.findUniqueOrThrow({ where: { name: 'Admin' } });
    const user = await tx.user.create({
      data: {
        username,
        passwordHash,
        displayName: input.displayName.trim() || username,
        roleId: adminRole.id,
        // The operator chose this password during setup, so it is theirs to keep.
        mustChangePassword: false,
      },
    });

    await writeAudit(tx, {
      userId: user.id,
      action: 'SETUP_COMPLETE',
      entityType: 'Company',
      entityId: company.id,
      after: {
        companyName,
        username,
        currencyCode,
        baseCurrencyMinorUnit: currency.minorUnit,
      },
    });

    return { userId: user.id, companyId: company.id, currencyId: currency.id };
  });
}
