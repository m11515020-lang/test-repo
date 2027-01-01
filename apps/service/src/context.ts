import type { Db } from '@isp/db';

export interface ServiceContext {
  /** Current Prisma client (used by every route). */
  db: () => Db;
}
