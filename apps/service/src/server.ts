import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { authenticate } from '@isp/core';
import type { Db } from '@isp/db';
import { sendError } from './http';
import { onBroadcast } from './events';
import type { ServiceContext } from './context';
import { registerAuthRoutes } from './routes/auth';
import { registerCatalogRoutes } from './routes/catalog';
import { registerPricingRoutes } from './routes/pricing';
import { registerInvoiceRoutes } from './routes/invoices';

// /ws authenticates itself from the ?token= query string inside the socket handler
// (browsers cannot set an Authorization header on a WebSocket handshake).
const PUBLIC_PATHS = new Set([
  '/api/health',
  '/api/auth/login',
  '/ws',
  '/api/setup/status',
  '/api/setup/first-admin',
]);

export interface ServerOptions {
  db: () => Db;
  /** Extra origins allowed to call the service (Vite dev server in dev mode). */
  allowedOrigins?: string[];
  logger?: boolean;
}

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 4 * 1024 * 1024 });
  await app.register(websocket);

  // Some clients send Content-Type: application/json with no body (e.g. logout).
  // Treat that as an empty object instead of a server error.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body.trim() : '';
    if (text === '') return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(Object.assign(new Error('JSON غير صالح في جسم الطلب'), { statusCode: 400 }), undefined);
    }
  });

  const ctx: ServiceContext = { db: opts.db };

  /**
   * The service listens on loopback only, but a browser page opened on this machine
   * could still try to reach it. Restrict CORS to the desktop shell origins
   * (file://, the packaged app) and the dev server, and require the session token.
   */
  const allowed = new Set([
    'null',
    'file://',
    'http://127.0.0.1:5173',
    'http://localhost:5173',
    ...(opts.allowedOrigins ?? []),
  ]);

  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (origin && (allowed.has(origin) || origin.endsWith('.e2b.app'))) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }
    if (request.method === 'OPTIONS') {
      return reply.status(204).send();
    }

    const path = request.url.split('?')[0];
    if (PUBLIC_PATHS.has(path)) return;

    // Loopback-only: reject anything that is not from this machine's loopback.
    const ip = request.ip;
    if (!(ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1')) {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'الخدمة المحلية تقبل الاتصالات من هذا الجهاز فقط' },
      });
    }

    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    try {
      const principal = await authenticate(opts.db(), token, ip);
      request.actor = principal.actor;
      request.sessionId = principal.sessionId;
    } catch (err) {
      return sendError(reply, err);
    }
  });

  registerAuthRoutes(app, ctx);
  registerCatalogRoutes(app, ctx);
  registerPricingRoutes(app, ctx);
  registerInvoiceRoutes(app, ctx);

  /* ------------------------------------------------------------ websocket */
  app.register(async (instance) => {
    instance.get('/ws', { websocket: true }, (socket, request) => {
      const url = new URL(request.url, 'http://127.0.0.1');
      const token = url.searchParams.get('token') ?? '';
      let userId: string | null = null;

      // The service is loopback-only; enforce it here too since this route skips
      // the shared auth hook.
      const ip = request.ip;
      if (!(ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1')) {
        socket.send(
          JSON.stringify({
            type: 'error',
            data: { message: 'الخدمة المحلية تقبل الاتصالات من هذا الجهاز فقط' },
            at: new Date().toISOString(),
          }),
        );
        socket.close();
        return;
      }

      const ready = authenticate(opts.db(), token, '127.0.0.1')
        .then((p) => {
          userId = p.actor.userId;
          socket.send(
            JSON.stringify({
              type: 'connected',
              data: { userId: p.actor.userId },
              at: new Date().toISOString(),
            }),
          );
        })
        .catch((err: Error) => {
          socket.send(
            JSON.stringify({ type: 'error', data: { message: err.message }, at: new Date().toISOString() }),
          );
          socket.close();
        });

      const unsubscribe = onBroadcast((event) => {
        if (!userId) return;
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(event));
        }
      });

      socket.on('close', () => {
        unsubscribe();
        void ready.catch(() => undefined);
      });
      socket.on('error', () => {
        unsubscribe();
      });
    });
  });

  app.setErrorHandler((err, _request, reply) => sendError(reply, err));

  return app;
}
