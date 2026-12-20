import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createPool } from '../src/db/client.js';

const TENANT_TABLES = [
  'organizations',
  'branches',
  'branch_addition_requests',
  'organization_memberships',
  'staff_branch_assignments',
  'audit_logs',
  'stored_files',
  'members',
  'member_qr_tokens',
  'membership_plans',
  'membership_plan_branches',
  'member_memberships',
  'member_membership_branches',
  'membership_freezes',
  'attendance_sessions',
  'attendance_corrections',
  'member_payments',
  'member_refunds',
  'operating_expenses',
  'financial_adjustments',
  'notification_logs',
];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('Missing DATABASE_URL in .env');
    process.exit(1);
  }

  const backupDir = path.resolve(process.cwd(), '..', '..', 'backups');
  const manifests = (await fs.readdir(backupDir))
    .filter((f) => f.endsWith('.sha256.json'))
    .sort()
    .reverse();
  if (manifests.length === 0) {
    console.error('No backup manifest found in backups/. Run `pnpm ops:backup` first.');
    process.exit(1);
  }

  const manifest = JSON.parse(await fs.readFile(path.join(backupDir, manifests[0]!), 'utf8')) as {
    file: string;
    sha256: string;
  };
  const archive = await fs.readFile(path.join(backupDir, manifest.file));
  const actualSha = crypto.createHash('sha256').update(archive).digest('hex');
  if (actualSha !== manifest.sha256) {
    throw new Error('Backup SHA-256 checksum mismatch!');
  }

  const keyHex = process.env.BACKUP_ENCRYPTION_KEY?.trim();
  const key =
    keyHex && /^[a-f0-9]{64}$/i.test(keyHex)
      ? Buffer.from(keyHex, 'hex')
      : crypto.createHash('sha256').update(databaseUrl).digest();

  const iv = archive.subarray(0, 12);
  const tag = archive.subarray(12, 28);
  const encrypted = archive.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  const snapshot = JSON.parse(decrypted) as {
    counts: Record<string, number>;
    totals: { confirmedGrossCentavos: number; refundsCentavos: number };
  };

  const pool = createPool(databaseUrl, 2);
  try {
    // 1. Verify row counts match snapshot (T-M4-02)
    for (const [table, expected] of Object.entries(snapshot.counts)) {
      const r = await pool.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM ${table}`);
      const live = Number(r.rows[0]?.cnt ?? '0');
      if (live !== expected) {
        console.warn(`[drift] ${table}: backup=${expected}, live=${live}`);
      }
    }

    // 2. Verify FORCE ROW LEVEL SECURITY is enabled on EVERY tenant table (T-M4-03)
    const rlsRes = await pool.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
      [TENANT_TABLES],
    );
    const missingRls = TENANT_TABLES.filter((t) => {
      const row = rlsRes.rows.find((r) => r.relname === t);
      return !row || !row.relrowsecurity || !row.relforcerowsecurity;
    });
    if (missingRls.length > 0) {
      throw new Error(`Missing ENABLE/FORCE RLS on: ${missingRls.join(', ')}`);
    }

    console.log(`Backup verified: ${manifest.file} (checksum OK, decrypt OK)`);
    console.log(`Financial totals in backup: gross=${snapshot.totals.confirmedGrossCentavos}c, refunds=${snapshot.totals.refundsCentavos}c`);
    console.log(`FORCE RLS verified on all ${TENANT_TABLES.length} tenant tables.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Restore verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
