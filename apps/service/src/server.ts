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

const PUBLIC_PATHS = new Set(['/api/health', '/api/auth/login']);

export interface ServerOptions {
  db: () => Db;
  /** Extra origins allowed to call the service (Vite dev server in dev mode). */
  allowedOrigins?: string[];
  logger?: boolean;
}

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 4 * 1024 * 1024 });
  await app.register(websocket);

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
