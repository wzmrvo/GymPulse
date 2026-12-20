import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createPool } from '../src/db/client.js';

const TABLES = [
  'brands',
  'organizations',
  'users',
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

  const keyHex = process.env.BACKUP_ENCRYPTION_KEY?.trim();
  const key =
    keyHex && /^[a-f0-9]{64}$/i.test(keyHex)
      ? Buffer.from(keyHex, 'hex')
      : crypto.createHash('sha256').update(databaseUrl).digest();

  if (!keyHex) {
    console.log('Note: BACKUP_ENCRYPTION_KEY not set; using derived local key for dev backup test. Set a 32-byte hex key stored offline before S1 pilot.');
  }

  const pool = createPool(databaseUrl, 2);
  try {
    const tablesData: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};

    for (const table of TABLES) {
      const res = await pool.query(`SELECT * FROM ${table}`);
      tablesData[table] = res.rows;
      counts[table] = res.rowCount ?? res.rows.length;
    }

    const finRes = await pool.query<{ gross: string; refunds: string }>(
      `SELECT
         COALESCE((SELECT sum(amount_centavos) FROM member_payments WHERE status = 'confirmed'), 0)::text AS gross,
         COALESCE((SELECT sum(amount_centavos) FROM member_refunds), 0)::text AS refunds`,
    );

    const payload = JSON.stringify({
      createdAt: new Date().toISOString(),
      schemaVersion: 'm1-m3-0006',
      counts,
      totals: {
        confirmedGrossCentavos: Number(finRes.rows[0]?.gross ?? '0'),
        refundsCentavos: Number(finRes.rows[0]?.refunds ?? '0'),
      },
      tables: tablesData,
    });

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const archive = Buffer.concat([iv, tag, encrypted]);
    const sha256 = crypto.createHash('sha256').update(archive).digest('hex');

    const backupDir = path.resolve(process.cwd(), '..', '..', 'backups');
    await fs.mkdir(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const encPath = path.join(backupDir, `gympulse-backup-${stamp}.enc`);
    const manifestPath = path.join(backupDir, `gympulse-backup-${stamp}.sha256.json`);

    await fs.writeFile(encPath, archive);
    await fs.writeFile(
      manifestPath,
      JSON.stringify({ file: path.basename(encPath), sha256, bytes: archive.byteLength, counts, createdAt: new Date().toISOString() }, null, 2),
    );

    console.log(`Encrypted backup created: ${path.basename(encPath)} (${archive.byteLength} bytes)`);
    console.log(`SHA-256: ${sha256}`);
    console.log(`Tables captured: ${Object.keys(counts).length}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Backup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
