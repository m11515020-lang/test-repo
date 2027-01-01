import type { FastifyInstance } from 'fastify';
import { authenticate, bootstrapFirstAdmin, changePassword, login, logout, requirePermission, setupStatus, toAuthUser } from '@isp/core';
import { bootstrapSchema, changePasswordSchema, loginSchema } from '@isp/shared';
import { actorOf, parse, sendError } from '../http';
import { emit } from '../events';
import type { ServiceContext } from '../context';

export function registerAuthRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  app.post('/api/auth/login', async (request, reply) => {
    try {
      const input = parse(loginSchema, request.body);
      const result = await login(ctx.db(), input, {
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
      });
      // Sessions live in the database (hashed token); the raw token is returned once.
      emit('auth.login', { userId: result.user.id });
      return reply.send(result);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/auth/logout', async (request, reply) => {
    try {
      const actor = actorOf(request);
      if (request.sessionId) await logout(ctx.db(), request.sessionId, actor);
      emit('auth.logout', { userId: actor.userId });
      return reply.send({ ok: true });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/auth/me', async (request, reply) => {
    try {
      const actor = actorOf(request);
      const user = await ctx.db().user.findUnique({
        where: { id: actor.userId },
        include: { role: true },
      });
      if (!user) return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'المستخدم غير موجود' } });
      return reply.send({ user: await toAuthUser(ctx.db(), user) });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/auth/change-password', async (request, reply) => {
    try {
      const actor = actorOf(request);
      const input = parse(changePasswordSchema, request.body);
      await changePassword(ctx.db(), actor, input);
      // Force re-login with the new password.
      if (request.sessionId) {
        await logout(ctx.db(), request.sessionId, actor).catch(() => undefined);
      }
      emit('auth.passwordChanged', { userId: actor.userId });
      return reply.send({ ok: true });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/auth/permissions', async (request, reply) => {
    try {
      const actor = actorOf(request);
      return reply.send({ permissions: actor.permissions });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /** Public: drives the first-run screen of a freshly installed app. */
  app.get('/api/setup/status', async (_request, reply) => {
    try {
      return reply.send(await setupStatus(ctx.db()));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /** Public, but self-locking: refuses to run once any user exists. */
  app.post('/api/setup/first-admin', async (request, reply) => {
    try {
      const input = parse(bootstrapSchema, request.body);
      const result = await bootstrapFirstAdmin(ctx.db(), input);
      emit('setup.completed', { userId: result.userId });
      return reply.status(201).send({ ok: true, ...result });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/health', async (_request, reply) =>
    reply.send({ ok: true, service: 'isp-in-a-box', at: new Date().toISOString() }),
  );
}

export { requirePermission, authenticate };
