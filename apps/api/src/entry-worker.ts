import { createApp } from './app.js';
import { createPool, DatabaseClient } from './db/client.js';

export interface WorkerEnv {
  DATABASE_APP_URL: string;
  APP_ENV?: string;
  WEB_ORIGIN: string;
  SESSION_TTL_HOURS?: string;
  COOKIE_SECURE?: string;
  BRAND_NAME?: string;
}

/**
 * Cloudflare Workers adapter proving runtime portability (`D-001`, `ASM-01`).
 * Connects via Hyperdrive or Neon connection string in `DATABASE_APP_URL`.
 */
export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const pool = createPool(env.DATABASE_APP_URL, 1);
    const db = new DatabaseClient(pool);
    try {
      const app = createApp({
        db,
        config: {
          appEnv: env.APP_ENV ?? 'production',
          webOrigin: env.WEB_ORIGIN,
          sessionTtlHours: Number(env.SESSION_TTL_HOURS ?? '168'),
          cookieSecure: env.COOKIE_SECURE !== 'false',
          brandName: env.BRAND_NAME ?? 'GYMPULSE',
        },
      });
      return await app.fetch(request);
    } finally {
      await db.close();
    }
  },
};
