import type { FastifyInstance } from 'fastify';
import {
  createInvoice,
  getInvoice,
  listInvoices,
  requirePermission,
  setInvoiceStatus,
} from '@isp/core';
import { INVOICE_STATUSES, invoiceCreateSchema, uuidSchema } from '@isp/shared';
import { z } from 'zod';
import { actorOf, parse, sendError } from '../http';
import { emit } from '../events';
import type { ServiceContext } from '../context';

const idParams = z.object({ id: uuidSchema });
const listQuery = z.object({
  branchId: uuidSchema.optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
const statusSchema = z.object({ status: z.enum(INVOICE_STATUSES) });

export function registerInvoiceRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  app.get('/api/invoices', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'invoices.view');
      const q = parse(listQuery, request.query);
      return reply.send(await listInvoices(ctx.db(), q));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/invoices/:id', async (request, reply) => {
    try {
      requirePermission(actorOf(request), 'invoices.view');
      const { id } = parse(idParams, request.params);
      return reply.send({ item: await getInvoice(ctx.db(), id) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/invoices', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'invoices.create');
      const input = parse(invoiceCreateSchema, request.body);
      const item = await createInvoice(ctx.db(), actor, input as never);
      emit('invoice.created', { id: item.id, number: item.number, totalMinor: item.totalMinor });
      return reply.status(201).send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/invoices/:id/status', async (request, reply) => {
    try {
      const actor = actorOf(request);
      requirePermission(actor, 'invoices.create');
      const { id } = parse(idParams, request.params);
      const { status } = parse(statusSchema, request.body);
      const item = await setInvoiceStatus(ctx.db(), actor, id, status);
      emit('invoice.statusChanged', { id, status });
      return reply.send({ item });
    } catch (err) {
      return sendError(reply, err);
    }
  });
}
