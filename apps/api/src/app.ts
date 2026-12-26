import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppConfig, AppEnv } from './context.js';
import type { DatabaseClient } from './db/client.js';
import { formatErrorEnvelope, mapUnknownError } from './lib/errors.js';
import { logEvent } from './lib/logger.js';
import { MemoryRateLimiter, type RateLimiter } from './lib/rate-limit.js';
import { securityHeaders } from './middleware/security-headers.js';
import {
  accessProfilesRoutes,
  adminCostRoutes,
  adminPlatformMonitorRoutes,
  adminRoutes,
  auditRoutes,
  authRoutes,
  controlPlaneRoutes,
  dataGovernanceRoutes,
  maintenanceGuard,
  staffRoutes,
  supportRoutes,
} from './modules/administration/index.js';
import {
  adminLearningRoutes,
  analyticsRoutes,
  dashboardRoutes,
  helpRoutes,
  onboardingRoutes,
  v5BiRoutes,
  v5RetentionRoutes,
} from './modules/analytics/index.js';
import { accessDecisionRoutes, attendanceRoutes, kioskRoutes } from './modules/attendance/index.js';
import { branchesRoutes, branchRequestsRoutes } from './modules/branches/index.js';
import { financeRoutes, paymentWebhookRoutes, v5FinanceRoutes } from './modules/finance/index.js';
import { adminGymRankRoutes, gymrankRoutes } from './modules/gymrank/index.js';
import { filesRoutes, memberImportRoutes, membersRoutes } from './modules/members/index.js';
import { freezesRoutes, membershipsRoutes, plansRoutes } from './modules/memberships/index.js';
import { notificationsRoutes, smsWebhookRoutes, v5NotificationRoutes } from './modules/notifications/index.js';
import { portalRoutes, portalStaffRoutes } from './modules/portal/index.js';
import {
  adminBrandsVerificationRoutes,
  organizationsRoutes,
  publicGymsRoutes,
  relationshipsRoutes,
  verificationRoutes,
} from './modules/organizations/index.js';
import {
  adminSubscriptionsRoutes,
  publicPlansRoutes,
  subscriptionRoutes,
} from './modules/subscriptions/index.js';
import { MockEmailProvider, type EmailProvider } from './providers/email.js';
import { InProcessJobRunner, type BackgroundJobRunner } from './providers/job-runner.js';
import { MockPaymentGatewayProvider, type PaymentGatewayProvider } from './providers/payment-gateway.js';
import { MockSmsProvider, type SmsProvider } from './providers/sms.js';
import { LocalFilesystemStorageProvider, type StorageProvider } from './providers/storage.js';

export interface CreateAppOptions {
  db: DatabaseClient;
  config: AppConfig;
  rateLimiter?: RateLimiter;
  storage?: StorageProvider;
  sms?: SmsProvider;
  email?: EmailProvider;
  paymentGateway?: PaymentGatewayProvider;
  jobs?: BackgroundJobRunner;
}

export function createApp(opts: CreateAppOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const rateLimiter = opts.rateLimiter ?? new MemoryRateLimiter();
  const storage = opts.storage ?? new LocalFilesystemStorageProvider('.local-storage');
  const sms = opts.sms ?? new MockSmsProvider();
  const email = opts.email ?? new MockEmailProvider();
  const paymentGateway = opts.paymentGateway ?? new MockPaymentGatewayProvider();
  const jobs = opts.jobs ?? new InProcessJobRunner();

  app.use('*', securityHeaders);
  app.use('*', async (c, next) => {
    c.set('db', opts.db);
    c.set('config', opts.config);
    c.set('rateLimiter', rateLimiter);
    c.set('storage', storage);
    c.set('sms', sms);
    c.set('email', email);
    c.set('paymentGateway', paymentGateway);
    c.set('jobs', jobs);
    await next();
  });

  const allowedOrigins = opts.config.webOrigin
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        if (!origin) return allowedOrigins[0] ?? '';
        const norm = origin.replace(/\/+$/, '');
        if (allowedOrigins.includes(norm)) return norm;
        if (opts.config.appEnv === 'development') {
          try {
            const parsed = new URL(norm);
            if (
              parsed.protocol === 'http:' &&
              (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
              (parsed.port === '5173' || parsed.port === '5174')
            ) {
              return norm;
            }
          } catch {
            // reject malformed origin
          }
        }
        return allowedOrigins[0] ?? '';
      },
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
  v1.use('*', maintenanceGuard);

  const EXPECTED_LATEST_MIGRATION = '0023_v5_member_portal.sql';

  v1.get('/ready', async (c) => {
    const db = c.get('db');
    let dbOk = false;
    let latestMigration: string | null = null;
    let migrationsCurrent = false;
    try {
      await db.ping();
      dbOk = true;
    } catch {
      dbOk = false;
    }
    if (dbOk) {
      try {
        const mig = await db.withPlatformTx((tx) =>
          tx.query<{ filename: string }>('SELECT filename FROM schema_migrations ORDER BY filename DESC LIMIT 1'),
        );
        latestMigration = mig.rows[0]?.filename ?? null;
        migrationsCurrent = latestMigration !== null && latestMigration >= EXPECTED_LATEST_MIGRATION;
      } catch {
        // Least-privilege gympulse_app may lack SELECT on schema_migrations; probe expected table.
        try {
          const probe = await db.withPlatformTx((tx) =>
            tx.query<{ present: boolean }>(`SELECT to_regclass('public.member_portal_sessions') IS NOT NULL AS present`),
          );
          migrationsCurrent = Boolean(probe.rows[0]?.present);
          latestMigration = migrationsCurrent ? `${EXPECTED_LATEST_MIGRATION} (schema-verified)` : null;
        } catch {
          migrationsCurrent = false;
        }
      }
    }
    const ready = dbOk && migrationsCurrent;
    return c.json(
      {
        status: ready ? 'ready' : 'not_ready',
        db: dbOk ? 'connected' : 'unreachable',
        latestMigration,
        expectedMigration: EXPECTED_LATEST_MIGRATION,
        migrationsCurrent,
        ts: new Date().toISOString(),
      },
      ready ? 200 : 503,
    );
  });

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
  v1.route('/members/import', memberImportRoutes);
  v1.route('/members', membersRoutes);
  v1.route('/members', portalStaffRoutes);
  v1.route('/portal', portalRoutes);
  v1.route('/files', filesRoutes);
  v1.route('/plans', plansRoutes);
  v1.route('/memberships', membershipsRoutes);
  v1.route('/freezes', freezesRoutes);
  v1.route('/attendance', attendanceRoutes);
  v1.route('/access', accessDecisionRoutes);
  v1.route('/onboarding', onboardingRoutes);

  // M3 Money, Reminders & Minimal Owner Dashboard
  v1.route('/finance', financeRoutes);
  v1.route('/finance', v5FinanceRoutes);
  v1.route('/webhooks/payments', paymentWebhookRoutes);
  v1.route('/notifications', notificationsRoutes);
  v1.route('/notifications', v5NotificationRoutes);
  v1.route('/webhooks/sms', smsWebhookRoutes);
  v1.route('/retention', v5RetentionRoutes);
  v1.route('/dashboard', dashboardRoutes);
  v1.route('/help', helpRoutes);

  // M4 GymRank & Public Self-Service Branch Entrance QR Kiosk
  v1.route('/gymrank', gymrankRoutes);
  v1.route('/kiosk', kioskRoutes);

  // M5 Relationships, Analytics, Subscriptions, Support & Admin Config
  v1.route('/relationships', relationshipsRoutes);
  v1.route('/analytics', analyticsRoutes);
  v1.route('/analytics', v5BiRoutes);
  v1.route('/subscription', subscriptionRoutes);
  v1.route('/support', supportRoutes);
  v1.route('/admin/subscriptions', adminSubscriptionsRoutes);
  v1.route('/admin/gymrank', adminGymRankRoutes);
  v1.route('/admin/learning-guides', adminLearningRoutes);
  v1.route('/admin/cost-to-serve', adminCostRoutes);
  v1.route('/admin/platform-monitor', adminPlatformMonitorRoutes);
  v1.route('/access-profiles', accessProfilesRoutes);
  v1.route('/data-governance', dataGovernanceRoutes);
  v1.route('/admin', controlPlaneRoutes);

  // M7 Unified Brands, Public Gym Profiles & Verification
  v1.route('/public/gyms', publicGymsRoutes);
  v1.route('/public/plans', publicPlansRoutes);
  v1.route('/verification', verificationRoutes);
  v1.route('/admin', adminBrandsVerificationRoutes);

  app.route('/api/v1', v1);
  return app;
}
