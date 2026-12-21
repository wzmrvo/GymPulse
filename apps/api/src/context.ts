import type { AdminSystemStatusDto, StaffCapabilities, UserRole } from '@gympulse/shared';
import type { DatabaseClient } from './db/client.js';
import type { RateLimiter } from './lib/rate-limit.js';
import type { EmailProvider } from './providers/email.js';
import type { BackgroundJobRunner } from './providers/job-runner.js';
import type { PaymentGatewayProvider } from './providers/payment-gateway.js';
import type { SmsProvider } from './providers/sms.js';
import type { StorageProvider } from './providers/storage.js';

export interface AppConfig {
  appEnv: string;
  webOrigin: string;
  sessionTtlHours: number;
  cookieSecure: boolean;
  brandName: string;
  storageDriver?: string;
  smsDriver?: string;
  getLatestBackup?: () => Promise<AdminSystemStatusDto['latestBackup']>;
}

export interface AuthContext {
  sessionId: string;
  userId: string;
  email: string;
  fullName: string;
  isPlatformAdmin: boolean;
  organizationId: string | null;
  organizationName: string | null;
  organizationSlug: string | null;
  defaultTimezone: string | null;
  currencyCode: string | null;
  role: UserRole;
  capabilities: StaffCapabilities;
  allBranches: boolean;
  allowedBranchIds: string[];
  branchCount: number;
  csrfTokenHash: string;
}

export type AppVariables = {
  requestId: string;
  auth: AuthContext;
  db: DatabaseClient;
  config: AppConfig;
  rateLimiter: RateLimiter;
  storage: StorageProvider;
  sms: SmsProvider;
  email: EmailProvider;
  paymentGateway: PaymentGatewayProvider;
  jobs: BackgroundJobRunner;
};

export type AppEnv = {
  Variables: AppVariables;
};
