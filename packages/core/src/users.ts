import type { Db } from '@isp/db';
import type { RoleDto } from '@isp/shared';
import { Errors } from './errors';
import { writeAudit, type Actor } from './audit';
import { hashPassword, toAuthUser, type AuthUser } from './auth';

export async function listUsers(db: Db): Promise<AuthUser[]> {
  const rows = await db.user.findMany({ include: { role: true }, orderBy: { username: 'asc' } });
  return Promise.all(rows.map((u) => toAuthUser(db, u)));
}

export async function createUser(
  db: Db,
  actor: Actor,
  input: {
    username: string;
    password: string;
    displayName: string;
    roleId: string;
    branchId?: string | null;
    isActive?: boolean;
  },
): Promise<AuthUser> {
  const dup = await db.user.findUnique({ where: { username: input.username } });
  if (dup) throw Errors.conflict(`اسم المستخدم «${input.username}» مستخدم بالفعل`);
  const role = await db.role.findUnique({ where: { id: input.roleId } });
  if (!role) throw Errors.notFound('الدور غير موجود');
  if (input.branchId) {
    const branch = await db.branch.findUnique({ where: { id: input.branchId } });
    if (!branch) throw Errors.notFound('الفرع غير موجود');
  }
  const passwordHash = await hashPassword(input.password);

  const created = await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        username: input.username,
        passwordHash,
        displayName: input.displayName,
        roleId: input.roleId,
        branchId: input.branchId ?? null,
        isActive: input.isActive ?? true,
        mustChangePassword: true,
      },
      include: { role: true },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'USER_CREATE',
      entityType: 'User',
      entityId: user.id,
      after: {
        username: user.username,
        displayName: user.displayName,
        roleId: user.roleId,
        branchId: user.branchId,
        isActive: user.isActive,
      },
      ip: actor.ip,
    });
    return user;
  });
  return toAuthUser(db, created);
}

export async function updateUser(
  db: Db,
  actor: Actor,
  id: string,
  input: { displayName?: string; roleId?: string; branchId?: string | null; isActive?: boolean },
): Promise<AuthUser> {
  const existing = await db.user.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('المستخدم غير موجود');
  if (id === actor.userId && input.isActive === false) {
    throw Errors.validation('لا يمكنك تعطيل حسابك الحالي');
  }
  if (input.roleId) {
    const role = await db.role.findUnique({ where: { id: input.roleId } });
    if (!role) throw Errors.notFound('الدور غير موجود');
  }
  if (input.branchId) {
    const branch = await db.branch.findUnique({ where: { id: input.branchId } });
    if (!branch) throw Errors.notFound('الفرع غير موجود');
  }

  const updated = await db.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { id },
      data: {
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.roleId !== undefined ? { roleId: input.roleId } : {}),
        ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      include: { role: true },
    });
    if (input.isActive === false) {
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'USER_UPDATE',
      entityType: 'User',
      entityId: id,
      before: {
        displayName: existing.displayName,
        roleId: existing.roleId,
        branchId: existing.branchId,
        isActive: existing.isActive,
      },
      after: {
        displayName: user.displayName,
        roleId: user.roleId,
        branchId: user.branchId,
        isActive: user.isActive,
      },
      ip: actor.ip,
    });
    return user;
  });
  return toAuthUser(db, updated);
}

/** Admin reset: sets a new password and forces a change on next login. */
export async function resetUserPassword(
  db: Db,
  actor: Actor,
  id: string,
  newPassword: string,
): Promise<void> {
  const user = await db.user.findUnique({ where: { id } });
  if (!user) throw Errors.notFound('المستخدم غير موجود');
  if (newPassword.length < 8) throw Errors.validation('كلمة المرور 8 أحرف على الأقل');
  const passwordHash = await hashPassword(newPassword);
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: {
        passwordHash,
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: null,
      },
    });
    await tx.session.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'USER_PASSWORD_RESET',
      entityType: 'User',
      entityId: id,
      ip: actor.ip,
    });
  });
}

export async function unlockUser(db: Db, actor: Actor, id: string): Promise<void> {
  const user = await db.user.findUnique({ where: { id } });
  if (!user) throw Errors.notFound('المستخدم غير موجود');
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: { failedAttempts: 0, lockedUntil: null },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'USER_UNLOCK',
      entityType: 'User',
      entityId: id,
      before: { lockedUntil: user.lockedUntil?.toISOString() ?? null },
      after: { lockedUntil: null },
      ip: actor.ip,
    });
  });
}

/* ------------------------------------------------------------------- roles */

export async function listRoles(db: Db): Promise<RoleDto[]> {
  const rows = await db.role.findMany({
    include: { permissions: { include: { permission: true } } },
    orderBy: { name: 'asc' },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    isSystem: r.isSystem,
    permissionKeys: r.permissions.map((p) => p.permission.key).sort(),
  }));
}

async function linkPermissions(db: Db, roleId: string, keys: string[]): Promise<void> {
  const perms = await db.permission.findMany({ where: { key: { in: keys } } });
  if (perms.length !== keys.length) {
    const found = new Set(perms.map((p) => p.key));
    const missing = keys.filter((k) => !found.has(k));
    throw Errors.validation(`صلاحيات غير معروفة: ${missing.join(', ')}`);
  }
  await db.rolePermission.deleteMany({ where: { roleId } });
  for (const p of perms) {
    await db.rolePermission.create({ data: { roleId, permissionId: p.id } });
  }
}

export async function createRole(
  db: Db,
  actor: Actor,
  input: { name: string; description?: string | null; permissionKeys: string[] },
): Promise<RoleDto> {
  const dup = await db.role.findUnique({ where: { name: input.name } });
  if (dup) throw Errors.conflict(`الدور «${input.name}» موجود بالفعل`);
  const created = await db.$transaction(async (tx) => {
    const role = await tx.role.create({
      data: { name: input.name, description: input.description ?? null },
    });
    await linkPermissions(tx as unknown as Db, role.id, input.permissionKeys);
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'ROLE_CREATE',
      entityType: 'Role',
      entityId: role.id,
      after: { name: role.name, permissionKeys: input.permissionKeys },
      ip: actor.ip,
    });
    return role;
  });
  const roles = await listRoles(db);
  return roles.find((r) => r.id === created.id)!;
}

export async function updateRole(
  db: Db,
  actor: Actor,
  id: string,
  input: { name?: string; description?: string | null; permissionKeys?: string[] },
): Promise<RoleDto> {
  const existing = await db.role.findUnique({
    where: { id },
    include: { permissions: { include: { permission: true } } },
  });
  if (!existing) throw Errors.notFound('الدور غير موجود');
  if (existing.isSystem && input.permissionKeys && existing.name === 'Admin') {
    throw Errors.validation('لا يمكن تقليص صلاحيات دور المدير العام');
  }
  await db.$transaction(async (tx) => {
    await tx.role.update({
      where: { id },
      data: {
        ...(input.name !== undefined && !existing.isSystem ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
    });
    if (input.permissionKeys) {
      await linkPermissions(tx as unknown as Db, id, input.permissionKeys);
    }
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'ROLE_UPDATE',
      entityType: 'Role',
      entityId: id,
      before: {
        name: existing.name,
        permissionKeys: existing.permissions.map((p) => p.permission.key).sort(),
      },
      after: {
        name: input.name ?? existing.name,
        permissionKeys: input.permissionKeys ?? existing.permissions.map((p) => p.permission.key),
      },
      ip: actor.ip,
    });
  });
  const roles = await listRoles(db);
  return roles.find((r) => r.id === id)!;
}
