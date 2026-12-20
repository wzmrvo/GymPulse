import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppConfig, AppEnv } from './context.js';
import type { DatabaseClient } from './db/client.js';
import { formatErrorEnvelope, mapUnknownError } from './lib/errors.js';
import { logEvent } from './lib/logger.js';
import { MemoryRateLimiter, type RateLimiter } from './lib/rate-limit.js';
import { securityHeaders } from './middleware/security-headers.js';
import {
  adminRoutes,
  auditRoutes,
  authRoutes,
  staffRoutes,
} from './modules/administration/index.js';
import { dashboardRoutes, helpRoutes } from './modules/analytics/index.js';
import { attendanceRoutes, kioskRoutes } from './modules/attendance/index.js';
import { branchesRoutes, branchRequestsRoutes } from './modules/branches/index.js';
import { financeRoutes } from './modules/finance/index.js';
import { gymrankRoutes } from './modules/gymrank/index.js';
import { filesRoutes, membersRoutes } from './modules/members/index.js';
import { freezesRoutes, membershipsRoutes, plansRoutes } from './modules/memberships/index.js';
import { notificationsRoutes } from './modules/notifications/index.js';
import { organizationsRoutes } from './modules/organizations/index.js';
import { MockSmsProvider, type SmsProvider } from './providers/sms.js';
import { LocalFilesystemStorageProvider, type StorageProvider } from './providers/storage.js';

export interface CreateAppOptions {
  db: DatabaseClient;
  config: AppConfig;
  rateLimiter?: RateLimiter;
  storage?: StorageProvider;
  sms?: SmsProvider;
}

export function createApp(opts: CreateAppOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const rateLimiter = opts.rateLimiter ?? new MemoryRateLimiter();
  const storage = opts.storage ?? new LocalFilesystemStorageProvider('.local-storage');
  const sms = opts.sms ?? new MockSmsProvider();

  app.use('*', securityHeaders);
  app.use('*', async (c, next) => {
    c.set('db', opts.db);
    c.set('config', opts.config);
    c.set('rateLimiter', rateLimiter);
    c.set('storage', storage);
    c.set('sms', sms);
    await next();
  });

  app.use(
    '/api/*',
    cors({
      origin: opts.config.webOrigin,
      credentials: true,
      allowHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id', 'Idempotency-Key'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  app.onError((err, c) => {
    const requestId = c.var.requestId ?? `req_${crypto.randomUUID()}`;
    const mapped = mapUnknownError(err);
    if (mapped.status >= 500) {
      logEvent('error', 'api.unhandled_error', {
        requestId,
        code: mapped.code,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return c.json(
      formatErrorEnvelope(requestId, mapped.code, mapped.message, mapped.details),
      mapped.status,
    );
  });

  app.notFound((c) => {
    const requestId = c.var.requestId ?? `req_${crypto.randomUUID()}`;
    return c.json(formatErrorEnvelope(requestId, 'NOT_FOUND', 'Route not found'), 404);
  });

  const v1 = new Hono<AppEnv>();

  v1.get('/health', async (c) => {
    const db = c.get('db');
    let dbOk = false;
    try {
      await db.ping();
      dbOk = true;
    } catch {
      dbOk = false;
    }
    return c.json(
      {
        status: dbOk ? 'ok' : 'degraded',
        brand: opts.config.brandName,
        env: opts.config.appEnv,
        db: dbOk ? 'connected' : 'unreachable',
        ts: new Date().toISOString(),
      },
      dbOk ? 200 : 503,
    );
  });

  // M1 Foundation
  v1.route('/auth', authRoutes);
  v1.route('/organization', organizationsRoutes);
  v1.route('/branches', branchesRoutes);
  v1.route('/branch-requests', branchRequestsRoutes);
  v1.route('/staff', staffRoutes);
  v1.route('/audit-logs', auditRoutes);
  v1.route('/admin', adminRoutes);

  // M2 Daily Operations
  v1.route('/members', membersRoutes);
  v1.route('/files', filesRoutes);
  v1.route('/plans', plansRoutes);
  v1.route('/memberships', membershipsRoutes);
  v1.route('/freezes', freezesRoutes);
  v1.route('/attendance', attendanceRoutes);

  // M3 Money, Reminders & Minimal Owner Dashboard
  v1.route('/finance', financeRoutes);
  v1.route('/notifications', notificationsRoutes);
  v1.route('/dashboard', dashboardRoutes);
  v1.route('/help', helpRoutes);

  // M4 GymRank & Public Self-Service Branch Entrance QR Kiosk
  v1.route('/gymrank', gymrankRoutes);
  v1.route('/kiosk', kioskRoutes);

  app.route('/api/v1', v1);
  return app;
}
