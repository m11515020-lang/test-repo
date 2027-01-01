import type { FastifyInstance } from 'fastify';
import {
  bulkApply,
  bulkPreview,
  getPriceHistory,
  listCardProducts,
  listPackages,
  listProducts,
  listServiceItems,
  requirePermission,
  resolveEffectivePrice,
  setPrice,
} from '@isp/core';
import { ITEM_KINDS, bulkEditSchema, setPriceSchema, uuidSchema } from '@isp/shared';
import { z } from 'zod';
import { actorOf, parse, sendError } from '../http';
import { emit } from '../events';
import type { ServiceContext } from '../context';

const historyQuery = z.object({
  itemKind: z.enum(ITEM_KINDS),
  itemId: uuidSchema,
});

const resolveQuery = z.object({
  itemKind: z.enum(ITEM_KINDS),
  itemId: uuidSchema,
  branchId: uuidSchema.optional(),
  agentId: uuidSchema.optional(),
});

const bulkApplySchema = bulkEditSchema.extend({ stateHash: z.string().length(64) });

export function registerPricingRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  /** Every sellable item with its effective GLOBAL price — the pricing screen's grid. */
  app.get('/api/pricing/overview', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'pricing.view');
      const db = ctx.db();
      const [packages, products, cards, services] = await Promise.all([
        listPackages(db),
        listProducts(db),
        listCardProducts(db),
        listServiceItems(db),
      ]);
      const all = [
        ...packages.map((p) => ({ itemKind: 'PACKAGE' as const, id: p.id, name: p.name, isActive: p.isActive })),
        ...products.map((p) => ({ itemKind: 'PRODUCT' as const, id: p.id, name: p.name, isActive: p.isActive })),
        ...cards.map((p) => ({ itemKind: 'CARD_PRODUCT' as const, id: p.id, name: p.name, isActive: p.isActive })),
        ...services.map((p) => ({ itemKind: 'SERVICE' as const, id: p.id, name: p.name, isActive: p.isActive })),
      ];

      const prices = await Promise.all(
        all.map(async (item) => {
          const effective = await resolveEffectivePrice(db, {
            itemKind: item.itemKind,
            itemId: item.id,
          });
          return { ...item, price: effective };
        }),
      );
      return reply.send({ items: prices });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/pricing/history', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'pricing.view');
      const q = parse(historyQuery, request.query);
      return reply.send({ items: await getPriceHistory(ctx.db(), q.itemKind, q.itemId) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/pricing/resolve', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'pricing.view');
      const q = parse(resolveQuery, request.query);
      const price = await resolveEffectivePrice(ctx.db(), q);
      return reply.send({ item: price });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/pricing/set', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const input = parse(setPriceSchema, request.body);
      const item = await setPrice(ctx.db(), actor, input as never);
      emit('price.changed', { itemId: input.itemId, itemKind: input.itemKind });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/pricing/bulk/preview', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'pricing.manage');
      const input = parse(bulkEditSchema, request.body);
      const result = await bulkPreview(ctx.db(), input as never);
      return reply.send(result);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/pricing/bulk/apply', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'pricing.manage');
      const input = parse(bulkApplySchema, request.body);
      const result = await bulkApply(ctx.db(), actor, input as never);
      emit('price.bulkApplied', { applied: result.applied });
      return reply.send(result);
    } catch (err) {
      return sendError(reply, err);
    }
  });
}
