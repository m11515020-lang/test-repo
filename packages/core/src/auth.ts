import crypto from 'node:crypto';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import type { Db } from '@isp/db';
import { AppError, Errors } from './errors';
import { writeAudit, type Actor } from './audit';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;
export const SESSION_HOURS = 12;

const ARGON_OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export async function hashPassword(password: string): Promise<string> {
  return argonHash(password, ARGON_OPTIONS);
}

export async function verifyPassword(hashValue: string, password: string): Promise<boolean> {
  try {
    return await argonVerify(hashValue, password, ARGON_OPTIONS);
  } catch {
    return false;
  }
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export interface AuthUser {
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

async function permissionsOf(db: Db, roleId: string): Promise<string[]> {
  const rows = await db.rolePermission.findMany({
    where: { roleId },
    include: { permission: true },
  });
  return rows.map((r) => r.permission.key).sort();
}

export async function toAuthUser(
  db: Db,
  user: {
    id: string;
    username: string;
    displayName: string;
    roleId: string;
    branchId: string | null;
    isActive: boolean;
    lockedUntil: Date | null;
    mustChangePassword: boolean;
    lastLoginAt: Date | null;
    createdAt: Date;
    role: { name: string };
  },
): Promise<AuthUser> {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    roleId: user.roleId,
    roleName: user.role.name,
    branchId: user.branchId,
    isActive: user.isActive,
    lockedUntil: user.lockedUntil ? user.lockedUntil.toISOString() : null,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
    permissions: await permissionsOf(db, user.roleId),
  };
}

export interface LoginResult {
  token: string;
  expiresAt: string;
  user: AuthUser;
}

export async function login(
  db: Db,
  input: { username: string; password: string },
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<LoginResult> {
  const user = await db.user.findUnique({
    where: { username: input.username },
    include: { role: true },
  });

  // Same message for unknown user and wrong password.
  const invalid = new AppError('INVALID_CREDENTIALS', 'اسم المستخدم أو كلمة المرور غير صحيحة', 401);
  if (!user) throw invalid;

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    throw Errors.locked(`الحساب مقفل بسبب محاولات دخول فاشلة. أعد المحاولة بعد ${minutes} دقيقة.`);
  }
  if (!user.isActive) {
    throw Errors.forbidden('الحساب معطّل. راجع مدير النظام.');
  }

  const ok = await verifyPassword(user.passwordHash, input.password);
  if (!ok) {
    const failed = user.failedAttempts + 1;
    const lock = failed >= MAX_FAILED_ATTEMPTS;
    await db.user.update({
      where: { id: user.id },
      data: {
        failedAttempts: failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      },
    });
    await writeAudit(db, {
      userId: user.id,
      action: lock ? 'LOGIN_LOCKED' : 'LOGIN_FAILED',
      entityType: 'Session',
      entityId: user.id,
      after: { failedAttempts: failed, locked: lock },
      ip: meta.ip ?? null,
    });
    if (lock) {
      throw Errors.locked(
        `تم قفل الحساب بعد ${MAX_FAILED_ATTEMPTS} محاولات فاشلة لمدة ${LOCK_MINUTES} دقيقة.`,
      );
    }
    throw invalid;
  }

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600_000);
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    await tx.session.create({
      data: {
        userId: user.id,
        tokenHash: sha256(token),
        expiresAt,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });
    await writeAudit(tx, {
      userId: user.id,
      action: 'LOGIN_SUCCESS',
      entityType: 'Session',
      entityId: user.id,
      after: { ip: meta.ip ?? null },
      ip: meta.ip ?? null,
    });
  });

  const fresh = await db.user.findUniqueOrThrow({
    where: { id: user.id },
    include: { role: true },
  });
  return { token, expiresAt: expiresAt.toISOString(), user: await toAuthUser(db, fresh) };
}

export interface SessionPrincipal {
  sessionId: string;
  actor: Actor;
}

/** Resolve a bearer token to an actor. Also refreshes lastSeenAt (idle tracking). */
export async function authenticate(
  db: Db,
  token: string,
  ip?: string | null,
): Promise<SessionPrincipal> {
  if (!token) throw Errors.unauthorized();
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { include: { role: true } } },
  });
  if (!session) throw Errors.unauthorized('رمز الجلسة غير صالح');
  if (session.revokedAt) throw Errors.unauthorized('انتهت الجلسة. سجّل الدخول مرة أخرى.');
  if (session.expiresAt.getTime() < Date.now()) {
    throw Errors.unauthorized('انتهت الجلسة. سجّل الدخول مرة أخرى.');
  }
  if (!session.user.isActive) throw Errors.forbidden('الحساب معطّل');

  await db.session.update({
    where: { id: session.id },
    data: { lastSeenAt: new Date() },
  });

  return {
    sessionId: session.id,
    actor: {
      userId: session.user.id,
      username: session.user.username,
      permissions: await permissionsOf(db, session.user.roleId),
      branchId: session.user.branchId,
      ip: ip ?? session.ip ?? null,
    },
  };
}

export async function logout(db: Db, sessionId: string, actor: Actor): Promise<void> {
  await db.session.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
  await writeAudit(db, {
    userId: actor.userId,
    action: 'LOGOUT',
    entityType: 'Session',
    entityId: sessionId,
    ip: actor.ip,
  });
}

export async function changePassword(
  db: Db,
  actor: Actor,
  input: { currentPassword: string; newPassword: string },
): Promise<void> {
  const user = await db.user.findUnique({ where: { id: actor.userId } });
  if (!user) throw Errors.notFound('المستخدم غير موجود');
  const ok = await verifyPassword(user.passwordHash, input.currentPassword);
  if (!ok) throw Errors.validation('كلمة المرور الحالية غير صحيحة');
  if (input.newPassword.length < 8) {
    throw Errors.validation('كلمة المرور الجديدة 8 أحرف على الأقل');
  }
  const newHash = await hashPassword(input.newPassword);
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: newHash, mustChangePassword: false },
    });
    // Invalidate every other session of this user.
    await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'PASSWORD_CHANGE',
      entityType: 'User',
      entityId: user.id,
      ip: actor.ip,
    });
  });
}

export function requirePermission(actor: Actor, permission: string): void {
  if (!actor.permissions.includes(permission)) {
    throw Errors.forbidden(`تحتاج صلاحية «${permission}» لتنفيذ هذا الإجراء`);
  }
}
