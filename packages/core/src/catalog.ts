import type { Db } from '@isp/db';
import type { CardProductDto, PackageDto, ProductDto, ServiceItemDto, ServiceKind } from '@isp/shared';
import { Errors } from './errors';
import { writeAudit, type Actor } from './audit';

/* ---------------------------------------------------------------- packages */

type PackageRow = {
  id: string;
  name: string;
  description: string | null;
  durationDays: number;
  quotaMB: number | null;
  speedDownKbps: number | null;
  speedUpKbps: number | null;
  branchId: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function packageDto(p: PackageRow): PackageDto {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    durationDays: p.durationDays,
    quotaMB: p.quotaMB,
    speedDownKbps: p.speedDownKbps,
    speedUpKbps: p.speedUpKbps,
    branchId: p.branchId,
    isActive: p.isActive,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export interface PackageInput {
  name?: string;
  description?: string | null;
  durationDays?: number;
  quotaMB?: number | null;
  speedDownKbps?: number | null;
  speedUpKbps?: number | null;
  branchId?: string | null;
  isActive?: boolean;
}

export async function listPackages(db: Db): Promise<PackageDto[]> {
  const rows = await db.package.findMany({ orderBy: { name: 'asc' } });
  return rows.map(packageDto);
}

export async function createPackage(
  db: Db,
  actor: Actor,
  input: PackageInput & { name: string; durationDays: number },
): Promise<PackageDto> {
  const row = await db.$transaction(async (tx) => {
    const created = await tx.package.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        durationDays: input.durationDays,
        quotaMB: input.quotaMB ?? null,
        speedDownKbps: input.speedDownKbps ?? null,
        speedUpKbps: input.speedUpKbps ?? null,
        branchId: input.branchId ?? null,
        isActive: input.isActive ?? true,
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'PACKAGE_CREATE',
      entityType: 'Package',
      entityId: created.id,
      after: packageDto(created),
      ip: actor.ip,
    });
    return created;
  });
  return packageDto(row);
}

export async function updatePackage(
  db: Db,
  actor: Actor,
  id: string,
  input: PackageInput,
): Promise<PackageDto> {
  const existing = await db.package.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('الباقة غير موجودة');
  const row = await db.$transaction(async (tx) => {
    const updated = await tx.package.update({ where: { id }, data: { ...input } });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'PACKAGE_UPDATE',
      entityType: 'Package',
      entityId: id,
      before: packageDto(existing),
      after: packageDto(updated),
      ip: actor.ip,
    });
    return updated;
  });
  return packageDto(row);
}

/* ---------------------------------------------------------------- products */

type ProductRow = {
  id: string;
  name: string;
  sku: string | null;
  description: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function productDto(p: ProductRow): ProductDto {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    description: p.description,
    isActive: p.isActive,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export async function listProducts(db: Db): Promise<ProductDto[]> {
  const rows = await db.product.findMany({ orderBy: { name: 'asc' } });
  return rows.map(productDto);
}

export async function createProduct(
  db: Db,
  actor: Actor,
  input: { name: string; sku?: string | null; description?: string | null; isActive?: boolean },
): Promise<ProductDto> {
  if (input.sku) {
    const dup = await db.product.findUnique({ where: { sku: input.sku } });
    if (dup) throw Errors.conflict(`رمز المنتج «${input.sku}» مستخدم بالفعل`);
  }
  const row = await db.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        name: input.name,
        sku: input.sku ?? null,
        description: input.description ?? null,
        isActive: input.isActive ?? true,
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'PRODUCT_CREATE',
      entityType: 'Product',
      entityId: created.id,
      after: productDto(created),
      ip: actor.ip,
    });
    return created;
  });
  return productDto(row);
}

export async function updateProduct(
  db: Db,
  actor: Actor,
  id: string,
  input: { name?: string; sku?: string | null; description?: string | null; isActive?: boolean },
): Promise<ProductDto> {
  const existing = await db.product.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('المنتج غير موجود');
  const row = await db.$transaction(async (tx) => {
    const updated = await tx.product.update({ where: { id }, data: { ...input } });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'PRODUCT_UPDATE',
      entityType: 'Product',
      entityId: id,
      before: productDto(existing),
      after: productDto(updated),
      ip: actor.ip,
    });
    return updated;
  });
  return productDto(row);
}

/* ------------------------------------------------------------ card products */

type CardRow = {
  id: string;
  name: string;
  validityDays: number;
  quotaMB: number | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function cardDto(c: CardRow): CardProductDto {
  return {
    id: c.id,
    name: c.name,
    validityDays: c.validityDays,
    quotaMB: c.quotaMB,
    isActive: c.isActive,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export async function listCardProducts(db: Db): Promise<CardProductDto[]> {
  const rows = await db.cardProduct.findMany({ orderBy: { name: 'asc' } });
  return rows.map(cardDto);
}

export async function createCardProduct(
  db: Db,
  actor: Actor,
  input: { name: string; validityDays: number; quotaMB?: number | null; isActive?: boolean },
): Promise<CardProductDto> {
  const row = await db.$transaction(async (tx) => {
    const created = await tx.cardProduct.create({
      data: {
        name: input.name,
        validityDays: input.validityDays,
        quotaMB: input.quotaMB ?? null,
        isActive: input.isActive ?? true,
      },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'CARD_PRODUCT_CREATE',
      entityType: 'CardProduct',
      entityId: created.id,
      after: cardDto(created),
      ip: actor.ip,
    });
    return created;
  });
  return cardDto(row);
}

export async function updateCardProduct(
  db: Db,
  actor: Actor,
  id: string,
  input: { name?: string; validityDays?: number; quotaMB?: number | null; isActive?: boolean },
): Promise<CardProductDto> {
  const existing = await db.cardProduct.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('منتج الكروت غير موجود');
  const row = await db.$transaction(async (tx) => {
    const updated = await tx.cardProduct.update({ where: { id }, data: { ...input } });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'CARD_PRODUCT_UPDATE',
      entityType: 'CardProduct',
      entityId: id,
      before: cardDto(existing),
      after: cardDto(updated),
      ip: actor.ip,
    });
    return updated;
  });
  return cardDto(row);
}

/* ------------------------------------------------------------ service items */

type ServiceRow = {
  id: string;
  kind: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function serviceDto(s: ServiceRow): ServiceItemDto {
  return {
    id: s.id,
    kind: s.kind as ServiceKind,
    name: s.name,
    isActive: s.isActive,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export async function listServiceItems(db: Db): Promise<ServiceItemDto[]> {
  const rows = await db.serviceItem.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
  return rows.map(serviceDto);
}

export async function createServiceItem(
  db: Db,
  actor: Actor,
  input: { kind: ServiceKind; name: string; isActive?: boolean },
): Promise<ServiceItemDto> {
  const row = await db.$transaction(async (tx) => {
    const created = await tx.serviceItem.create({
      data: { kind: input.kind, name: input.name, isActive: input.isActive ?? true },
    });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'SERVICE_ITEM_CREATE',
      entityType: 'ServiceItem',
      entityId: created.id,
      after: serviceDto(created),
      ip: actor.ip,
    });
    return created;
  });
  return serviceDto(row);
}

export async function updateServiceItem(
  db: Db,
  actor: Actor,
  id: string,
  input: { kind?: ServiceKind; name?: string; isActive?: boolean },
): Promise<ServiceItemDto> {
  const existing = await db.serviceItem.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('بند الخدمة غير موجود');
  const row = await db.$transaction(async (tx) => {
    const updated = await tx.serviceItem.update({ where: { id }, data: { ...input } });
    await writeAudit(tx, {
      userId: actor.userId,
      action: 'SERVICE_ITEM_UPDATE',
      entityType: 'ServiceItem',
      entityId: id,
      before: serviceDto(existing),
      after: serviceDto(updated),
      ip: actor.ip,
    });
    return updated;
  });
  return serviceDto(row);
}
