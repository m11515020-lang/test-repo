/**
 * Seed script (development only — production uses the first-run wizard in phase 6).
 * Creates: permissions, roles (Admin/Manager/Accountant/Cashier), base currency USD,
 * and the initial admin user (admin / Admin@123, mustChangePassword=true).
 * Idempotent: re-running does not overwrite existing passwords or roles' permissions
 * except to ensure the canonical permission set exists.
 */
import { hash } from '@node-rs/argon2';
import { PERMISSIONS } from '@isp/shared';
import { initDb, closeDb } from './client';
import { runMigrations, resolveSqliteUrl } from './migrate';

const ROLE_PERMISSIONS: Record<string, string[]> = {
  Admin: PERMISSIONS.map((p) => p.key),
  Manager: [
    'dashboard.view',
    'branches.view',
    'branches.manage',
    'pricing.view',
    'pricing.manage',
    'users.view',
    'invoices.view',
    'invoices.create',
    'audit.view',
  ],
  Accountant: [
    'dashboard.view',
    'branches.view',
    'pricing.view',
    'invoices.view',
    'audit.view',
  ],
  Cashier: [
    'dashboard.view',
    'branches.view',
    'pricing.view',
    'invoices.view',
    'invoices.create',
  ],
};

async function main(): Promise<void> {
  // The seed is a development convenience; the app itself migrates at service start.
  const url = resolveSqliteUrl();
  await runMigrations(url);
  const prisma = await initDb(url);

  // Permissions
  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key: p.key },
      update: { name: p.nameAr },
      create: { key: p.key, name: p.nameAr },
    });
  }

  // Roles + permission links
  for (const [roleName, keys] of Object.entries(ROLE_PERMISSIONS)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      update: {},
      create: { name: roleName, isSystem: true },
    });
    for (const key of keys) {
      const perm = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }
  }

  // Base currency (admin adds local currency + rate from the UI)
  await prisma.currency.upsert({
    where: { code: 'USD' },
    update: {},
    create: { code: 'USD', name: 'US Dollar', symbol: '$', minorUnit: 2, isBase: true },
  });

  // Initial admin (never overwrite an existing password on re-seed)
  const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'Admin' } });
  const existing = await prisma.user.findUnique({ where: { username: 'admin' } });
  if (!existing) {
    const passwordHash = await hash('Admin@123', {
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    await prisma.user.create({
      data: {
        username: 'admin',
        passwordHash,
        displayName: 'Administrator',
        roleId: adminRole.id,
        mustChangePassword: true,
      },
    });
    console.log('Seeded admin user: admin / Admin@123 (must change password on first login)');
  } else {
    console.log('Admin user already exists — left untouched.');
  }

  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
