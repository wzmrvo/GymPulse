import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AdminSystemStatusDto } from '@gympulse/shared';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createPool, DatabaseClient } from './db/client.js';
import { logEvent } from './lib/logger.js';

const port = Number(process.env.API_PORT ?? '8787');
const runtimeUrl = process.env.DATABASE_APP_URL || process.env.DATABASE_URL;

if (!runtimeUrl) {
  console.error('Missing DATABASE_APP_URL (or DATABASE_URL) in .env. Refusing to start.');
  process.exit(1);
}

if (!process.env.DATABASE_APP_URL) {
  logEvent('warn', 'startup.using_admin_db_url', {
    message:
      'DATABASE_APP_URL is not set; falling back to DATABASE_URL. Run `pnpm db:bootstrap-role` and set DATABASE_APP_URL for strict NOBYPASSRLS enforcement.',
  });
}

const pool = createPool(runtimeUrl, 10);
const db = new DatabaseClient(pool);

async function readLatestBackupMeta(): Promise<AdminSystemStatusDto['latestBackup']> {
  const backupDirs = [
    path.resolve(process.cwd(), 'backups'),
    path.resolve(process.cwd(), '..', '..', 'backups'),
  ];
  for (const dir of backupDirs) {
    try {
      const entries = await fs.readdir(dir);
      const manifests = entries.filter((name) => name.endsWith('.sha256.json')).sort().reverse();
      const latest = manifests[0];
      if (!latest) continue;
      const fullPath = path.join(dir, latest);
      const stat = await fs.stat(fullPath);
      const raw = await fs.readFile(fullPath, 'utf8');
      const parsed = JSON.parse(raw) as {
        createdAt?: string;
        sizeBytes?: number;
        tableCount?: number;
        tables?: Record<string, unknown>;
        backupFile?: string;
      };
      return {
        filename: typeof parsed.backupFile === 'string' ? parsed.backupFile : latest.replace('.sha256.json', ''),
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : stat.mtime.toISOString(),
        sizeBytes: typeof parsed.sizeBytes === 'number' ? parsed.sizeBytes : null,
        tableCount:
          typeof parsed.tableCount === 'number'
            ? parsed.tableCount
            : parsed.tables && typeof parsed.tables === 'object'
              ? Object.keys(parsed.tables).length
              : null,
      };
    } catch {
      continue;
    }
  }
  return null;
}

const app = createApp({
  db,
  config: {
    appEnv: process.env.APP_ENV ?? 'development',
    webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
    sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? '168'),
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    brandName: process.env.BRAND_NAME ?? 'GYMPULSE',
    storageDriver: process.env.STORAGE_DRIVER ?? 'local',
    smsDriver: process.env.SMS_DRIVER ?? 'mock',
    getLatestBackup: readLatestBackupMeta,
  },
});

const server = serve({ fetch: app.fetch, port }, (info) => {
  logEvent('info', 'server.started', {
    port: info.port,
    env: process.env.APP_ENV ?? 'development',
    storageDriver: process.env.STORAGE_DRIVER ?? 'local',
    smsDriver: process.env.SMS_DRIVER ?? 'mock',
  });
});

process.on('SIGINT', () => {
  server.close();
  void db.close().finally(() => process.exit(0));
});
