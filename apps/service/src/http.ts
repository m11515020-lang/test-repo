import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError, type ZodType } from 'zod';
import { AppError } from '@isp/core';
import type { Actor } from '@isp/core';

declare module 'fastify' {
  interface FastifyRequest {
    actor?: Actor;
    sessionId?: string;
  }
}

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  try {
    return schema.parse(data);
  } catch (err) {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      throw new AppError(
        'VALIDATION_ERROR',
        first ? `${first.path.join('.') || 'الحقل'}: ${first.message}` : 'بيانات غير صالحة',
        422,
        err.issues,
      );
    }
    throw err;
  }
}

export function sendError(reply: FastifyReply, err: unknown): void {
  if (err instanceof AppError) {
    reply.status(err.status).send({
      error: { code: err.code, message: err.message, details: err.details ?? null },
    });
    return;
  }
  const e = err as Error;
  // Unexpected: log server-side, return a generic message (no stack to the UI).
  // eslint-disable-next-line no-console
  console.error('[service] unhandled error:', e?.stack ?? e);
  reply.status(500).send({
    error: { code: 'INTERNAL_ERROR', message: 'حدث خطأ غير متوقع في الخدمة المحلية. راجع سجل الخدمة.' },
  });
}

export function actorOf(request: FastifyRequest): Actor {
  if (!request.actor) throw new AppError('UNAUTHORIZED', 'يجب تسجيل الدخول', 401);
  return request.actor;
}
