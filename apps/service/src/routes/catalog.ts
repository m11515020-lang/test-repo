import type { FastifyInstance } from 'fastify';
import {
  createBranch,
  createCardProduct,
  createCurrency,
  createPackage,
  createProduct,
  createRole,
  createServiceItem,
  createTax,
  createUser,
  getBranch,
  getCompany,
  listBranches,
  listCardProducts,
  listCurrencies,
  listPackages,
  listProducts,
  listRoles,
  listServiceItems,
  listTaxes,
  listUsers,
  requirePermission,
  resetUserPassword,
  saveCompany,
  unlockUser,
  updateBranch,
  updateCardProduct,
  updateCurrency,
  updatePackage,
  updateProduct,
  updateRole,
  updateServiceItem,
  updateTax,
  updateUser,
  addRate,
  listRates,
  queryAudit,
  auditActions,
  dashboardSummary,
} from '@isp/core';
import {
  branchCreateSchema,
  branchUpdateSchema,
  cardProductCreateSchema,
  cardProductUpdateSchema,
  companyUpdateSchema,
  currencyCreateSchema,
  currencyUpdateSchema,
  packageCreateSchema,
  packageUpdateSchema,
  productCreateSchema,
  productUpdateSchema,
  rateCreateSchema,
  roleCreateSchema,
  roleUpdateSchema,
  serviceItemCreateSchema,
  serviceItemUpdateSchema,
  taxCreateSchema,
  taxUpdateSchema,
  userCreateSchema,
  userUpdateSchema,
  auditQuerySchema,
  uuidSchema,
} from '@isp/shared';
import { z } from 'zod';
import { actorOf, parse, sendError } from '../http';
import { emit } from '../events';
import type { ServiceContext } from '../context';

const idParams = z.object({ id: uuidSchema });
const resetPasswordSchema = z.object({ newPassword: z.string().min(8).max(256) });

export function registerCatalogRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  /* ------------------------------------------------------------ branches */
  app.get('/api/branches', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'branches.view');
      return reply.send({ items: await listBranches(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/branches/:id', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'branches.view');
      const { id } = parse(idParams, request.params);
      return reply.send({ item: await getBranch(ctx.db(), id) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/branches', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'branches.manage');
      const input = parse(branchCreateSchema, request.body);
      const item = await createBranch(ctx.db(), actor, input as never);
      emit('branch.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/branches/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'branches.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(branchUpdateSchema, request.body);
      const item = await updateBranch(ctx.db(), actor, id, input as never);
      emit('branch.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ---------------------------------------------------------- currencies */
  app.get('/api/currencies', async (request, reply) => {
    try {
      actorOf(request);
      return reply.send({ items: await listCurrencies(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/currencies', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'settings.manage');
      const input = parse(currencyCreateSchema, request.body);
      const item = await createCurrency(ctx.db(), actor, input);
      emit('currency.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/currencies/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'settings.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(currencyUpdateSchema, request.body);
      const item = await updateCurrency(ctx.db(), actor, id, input);
      emit('currency.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/currencies/:id/rates', async (request, reply) => {
    try {
      actorOf(request);
      const { id } = parse(idParams, request.params);
      return reply.send({ items: await listRates(ctx.db(), id) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/currencies/:id/rates', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'settings.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(rateCreateSchema, request.body);
      const item = await addRate(ctx.db(), actor, { ...input, currencyId: id });
      emit('rate.added', { currencyId: id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ---------------------------------------------------------------- taxes */
  app.get('/api/taxes', async (request, reply) => {
    try {
      actorOf(request);
      return reply.send({ items: await listTaxes(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/taxes', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'settings.manage');
      const input = parse(taxCreateSchema, request.body);
      const item = await createTax(ctx.db(), actor, input);
      emit('tax.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/taxes/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'settings.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(taxUpdateSchema, request.body);
      const item = await updateTax(ctx.db(), actor, id, input);
      emit('tax.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ------------------------------------------------------------- packages */
  app.get('/api/packages', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'pricing.view');
      return reply.send({ items: await listPackages(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/packages', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const input = parse(packageCreateSchema, request.body);
      const item = await createPackage(ctx.db(), actor, input as never);
      emit('package.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/packages/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(packageUpdateSchema, request.body);
      const item = await updatePackage(ctx.db(), actor, id, input as never);
      emit('package.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ------------------------------------------------------------- products */
  app.get('/api/products', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'pricing.view');
      return reply.send({ items: await listProducts(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/products', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const input = parse(productCreateSchema, request.body);
      const item = await createProduct(ctx.db(), actor, input);
      emit('product.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/products/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(productUpdateSchema, request.body);
      const item = await updateProduct(ctx.db(), actor, id, input);
      emit('product.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* -------------------------------------------------------- card products */
  app.get('/api/cards', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'pricing.view');
      return reply.send({ items: await listCardProducts(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/cards', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const input = parse(cardProductCreateSchema, request.body);
      const item = await createCardProduct(ctx.db(), actor, input);
      emit('cardProduct.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/cards/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(cardProductUpdateSchema, request.body);
      const item = await updateCardProduct(ctx.db(), actor, id, input);
      emit('cardProduct.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ------------------------------------------------------------- services */
  app.get('/api/services', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'pricing.view');
      return reply.send({ items: await listServiceItems(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/services', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const input = parse(serviceItemCreateSchema, request.body);
      const item = await createServiceItem(ctx.db(), actor, input);
      emit('serviceItem.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/services/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(serviceItemUpdateSchema, request.body);
      const item = await updateServiceItem(ctx.db(), actor, id, input);
      emit('serviceItem.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ---------------------------------------------------------------- users */
  app.get('/api/users', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'users.view');
      return reply.send({ items: await listUsers(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/users', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'users.manage');
      const input = parse(userCreateSchema, request.body);
      const item = await createUser(ctx.db(), actor, input);
      emit('user.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/users/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'users.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(userUpdateSchema, request.body);
      const item = await updateUser(ctx.db(), actor, id, input);
      emit('user.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/users/:id/reset-password', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'users.manage');
      const { id } = parse(idParams, request.params);
      const { newPassword } = parse(resetPasswordSchema, request.body);
      await resetUserPassword(ctx.db(), actor, id, newPassword);
      emit('user.passwordReset', { id });
      return reply.send({ ok: true });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/users/:id/unlock', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'users.manage');
      const { id } = parse(idParams, request.params);
      await unlockUser(ctx.db(), actor, id);
      emit('user.unlocked', { id });
      return reply.send({ ok: true });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ---------------------------------------------------------------- roles */
  app.get('/api/roles', async (request, reply) => {
    try {
      actorOf(request);
      return reply.send({ items: await listRoles(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/roles', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'roles.manage');
      const input = parse(roleCreateSchema, request.body);
      const item = await createRole(ctx.db(), actor, input);
      emit('role.created', { id: item.id });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/roles/:id', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'roles.manage');
      const { id } = parse(idParams, request.params);
      const input = parse(roleUpdateSchema, request.body);
      const item = await updateRole(ctx.db(), actor, id, input);
      emit('role.updated', { id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* -------------------------------------------------------------- company */
  app.get('/api/company', async (request, reply) => {
    try {
      actorOf(request);
      return reply.send({ item: await getCompany(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.patch('/api/company', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'settings.manage');
      const input = parse(companyUpdateSchema, request.body);
      const item = await saveCompany(ctx.db(), actor, input);
      emit('company.updated', { id: item.id });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ---------------------------------------------------------------- audit */
  app.get('/api/audit', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'audit.view');
      const q = parse(auditQuerySchema, request.query);
      return reply.send(
        await queryAudit(ctx.db(), {
          ...q,
          userId: q.userId ?? undefined,
        }),
      );
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/audit/actions', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'audit.view');
      return reply.send({ items: await auditActions(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /* ------------------------------------------------------------ dashboard */
  app.get('/api/dashboard', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'dashboard.view');
      return reply.send({ item: await dashboardSummary(ctx.db()) });
    } catch (err) {
      return sendError(reply, err);
    }
  });
}
