import { normalizeMemberName } from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';
import { getOrgSubscriptionAndEntitlements } from '../subscriptions/index.js';

export const memberImportRoutes = new Hono<AppEnv>();
memberImportRoutes.use('*', requireAuth, rejectClientTenantOverride);

const mappingSchema = z.object({
  fullName: z.string().trim().min(1).default('full_name'),
  phone: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  smsConsent: z.string().trim().optional(),
});

const importPayloadSchema = z
  .object({
    branchId: z.string().uuid(),
    csvText: z.string().min(1).max(2_000_000),
    mapping: mappingSchema.default({ fullName: 'full_name' }),
    idempotencyKey: z.string().trim().min(4).max(120).optional(),
    allowSoftGrace: z.boolean().default(false),
  })
  .strict();

interface ParsedRow {
  rowNumber: number;
  fullName: string;
  normalizedName: string;
  phone: string | null;
  notes: string | null;
  smsConsent: boolean;
}

interface RowIssue {
  rowNumber: number;
  kind: 'invalid' | 'duplicate_in_file' | 'duplicate_existing' | 'quota_blocked';
  message: string;
  raw?: Record<string, string>;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsv(text: string): { headers: string[]; rows: Array<{ rowNumber: number; record: Record<string, string> }> } {
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = parseCsvLine(lines[0]!).map((h) => h.trim());
  const rows: Array<{ rowNumber: number; record: Record<string, string> }> = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]!);
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      record[h] = vals[idx] ?? '';
    });
    rows.push({ rowNumber: i + 1, record });
  }
  return { headers, rows };
}

function validateAndClassify(
  parsed: ReturnType<typeof parseCsv>,
  mapping: z.infer<typeof mappingSchema>,
  existingNames: Set<string>,
  existingPhones: Set<string>,
): { valid: ParsedRow[]; issues: RowIssue[] } {
  const valid: ParsedRow[] = [];
  const issues: RowIssue[] = [];
  const seenNames = new Set<string>();
  const seenPhones = new Set<string>();

  for (const { rowNumber, record } of parsed.rows) {
    const fullName = (record[mapping.fullName] ?? '').trim();
    const rawPhone = mapping.phone ? (record[mapping.phone] ?? '').trim() : '';
    const notes = mapping.notes ? (record[mapping.notes] ?? '').trim() || null : null;
    const rawConsent = mapping.smsConsent ? (record[mapping.smsConsent] ?? '').trim().toLowerCase() : '';
    const smsConsent = ['true', '1', 'yes', 'y'].includes(rawConsent);

    if (fullName.length < 2) {
      issues.push({
        rowNumber,
        kind: 'invalid',
        message: 'Full name is required (at least 2 characters).',
        raw: record,
      });
      continue;
    }

    const phone = rawPhone ? rawPhone.replace(/[^\d+]/g, '') : null;
    if (phone && !/^\+?[0-9]{7,15}$/.test(phone)) {
      issues.push({
        rowNumber,
        kind: 'invalid',
        message: `Invalid phone format: "${rawPhone}".`,
        raw: record,
      });
      continue;
    }

    const normalizedName = normalizeMemberName(fullName);
    if (seenNames.has(normalizedName) || (phone && seenPhones.has(phone))) {
      issues.push({
        rowNumber,
        kind: 'duplicate_in_file',
        message: `Duplicate member "${fullName}" inside CSV file.`,
        raw: record,
      });
      continue;
    }
    if (existingNames.has(normalizedName) || (phone && existingPhones.has(phone))) {
      issues.push({
        rowNumber,
        kind: 'duplicate_existing',
        message: `Member "${fullName}" already exists in this organization.`,
        raw: record,
      });
      continue;
    }

    seenNames.add(normalizedName);
    if (phone) seenPhones.add(phone);
    valid.push({ rowNumber, fullName, normalizedName, phone, notes, smsConsent });
  }

  return { valid, issues };
}

memberImportRoutes.get('/template', requireRoles('owner', 'branch_manager'), (c) => {
  const csv = [
    'full_name,phone_e164,notes,sms_consent',
    'Juan Dela Cruz,+639171234567,Morning regular,true',
    'Maria Santos,+639189876543,Prefers email,false',
  ].join('\n');
  c.header('Content-Type', 'text/csv; charset=utf-8');
  c.header('Content-Disposition', 'attachment; filename="gympulse-member-import-template.csv"');
  return c.body(csv, 200);
});

memberImportRoutes.post('/dry-run', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = importPayloadSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const db = c.get('db');

  const parsed = parseCsv(input.csvText);
  if (parsed.headers.length === 0 || parsed.rows.length === 0) {
    throw new AppError(400, 'EMPTY_CSV', 'CSV must contain a header row and at least one data row.');
  }

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const existingRes = await tx.query<{ normalized_name: string; phone_e164: string | null }>(
      `SELECT normalized_name, phone_e164 FROM members WHERE organization_id = $1 AND deleted_at IS NULL`,
      [orgId],
    );
    const existingNames = new Set(existingRes.rows.map((r) => r.normalized_name));
    const existingPhones = new Set(existingRes.rows.map((r) => r.phone_e164).filter((v): v is string => Boolean(v)));

    const { valid, issues } = validateAndClassify(parsed, input.mapping, existingNames, existingPhones);
    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    const softCap = sub.usage.members.limit;
    const currentUsed = sub.usage.members.used;
    const willExceedSoftCap = softCap !== null && currentUsed + valid.length > softCap;

    const dupCount = issues.filter((i) => i.kind === 'duplicate_in_file' || i.kind === 'duplicate_existing').length;
    const errCount = issues.filter((i) => i.kind === 'invalid').length;

    const jobRes = await tx.query<{ id: string }>(
      `INSERT INTO member_import_jobs (
         organization_id, branch_id, mode, status, total_rows, valid_rows,
         imported_rows, duplicate_rows, error_rows, column_mapping_json, errors_json, created_by_user_id
       ) VALUES ($1, $2, 'dry_run', 'completed', $3, $4, 0, $5, $6, $7::jsonb, $8::jsonb, $9)
       RETURNING id`,
      [
        orgId,
        input.branchId,
        parsed.rows.length,
        valid.length,
        dupCount,
        errCount,
        JSON.stringify(input.mapping),
        JSON.stringify(issues),
        auth.userId,
      ],
    );

    return {
      jobId: jobRes.rows[0]!.id,
      headers: parsed.headers,
      totalRows: parsed.rows.length,
      validRows: valid.length,
      duplicateRows: dupCount,
      errorRows: errCount,
      issues,
      quotaCheck: {
        currentUsed,
        softCap,
        projectedUsed: currentUsed + valid.length,
        willExceedSoftCap,
        message: willExceedSoftCap
          ? `Importing ${valid.length} member(s) exceeds your soft cap of ${softCap}. Review quota or enable soft grace.`
          : 'Within plan member soft cap.',
      },
      previewSample: valid.slice(0, 10),
    };
  });

  return c.json({ data: result }, 200);
});

memberImportRoutes.post('/commit', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 10), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = importPayloadSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const idempotencyKey = c.req.header('idempotency-key') ?? input.idempotencyKey ?? `imp_${crypto.randomUUID()}`;
  const db = c.get('db');
  const requestId = c.get('requestId');

  const parsed = parseCsv(input.csvText);
  if (parsed.headers.length === 0 || parsed.rows.length === 0) {
    throw new AppError(400, 'EMPTY_CSV', 'CSV must contain a header row and at least one data row.');
  }

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const replay = await tx.query<{
      id: string;
      total_rows: number;
      valid_rows: number;
      imported_rows: number;
      duplicate_rows: number;
      error_rows: number;
      errors_json: RowIssue[];
    }>(
      `SELECT id, total_rows, valid_rows, imported_rows, duplicate_rows, error_rows, errors_json
         FROM member_import_jobs
        WHERE organization_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [orgId, idempotencyKey],
    );
    if (replay.rows[0]) {
      const r = replay.rows[0];
      return {
        jobId: r.id,
        replayed: true,
        totalRows: r.total_rows,
        validRows: r.valid_rows,
        importedRows: r.imported_rows,
        duplicateRows: r.duplicate_rows,
        errorRows: r.error_rows,
        issues: r.errors_json ?? [],
      };
    }

    const existingRes = await tx.query<{ normalized_name: string; phone_e164: string | null }>(
      `SELECT normalized_name, phone_e164 FROM members WHERE organization_id = $1 AND deleted_at IS NULL`,
      [orgId],
    );
    const existingNames = new Set(existingRes.rows.map((r) => r.normalized_name));
    const existingPhones = new Set(existingRes.rows.map((r) => r.phone_e164).filter((v): v is string => Boolean(v)));
    const { valid, issues } = validateAndClassify(parsed, input.mapping, existingNames, existingPhones);

    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    const softCap = sub.usage.members.limit;
    const currentUsed = sub.usage.members.used;
    if (softCap !== null && currentUsed + valid.length > softCap && !input.allowSoftGrace) {
      throw new AppError(
        409,
        'IMPORT_EXCEEDS_SOFT_CAP',
        `Importing ${valid.length} member(s) would exceed your soft cap (${currentUsed}/${softCap}). Reduce batch size, upgrade, or explicitly pass allowSoftGrace: true.`,
      );
    }

    let importedCount = 0;
    for (const row of valid) {
      const seqRes = await tx.query<{ gym_id_prefix: string; next_seq: string }>(
        `UPDATE organizations
            SET gym_id_next_seq = gym_id_next_seq + 1, updated_at = now()
          WHERE id = $1
          RETURNING gym_id_prefix, (gym_id_next_seq - 1)::text AS next_seq`,
        [orgId],
      );
      const prefix = (seqRes.rows[0]?.gym_id_prefix || 'GYM').toUpperCase();
      const gymId = `${prefix}-${String(seqRes.rows[0]?.next_seq ?? '1').padStart(6, '0')}`;
      await tx.query(
        `INSERT INTO members (
           organization_id, home_branch_id, gym_id, full_name, normalized_name,
           phone_e164, notes, sms_consent, status, created_by, updated_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9, $9)`,
        [orgId, input.branchId, gymId, row.fullName, row.normalizedName, row.phone, row.notes, row.smsConsent, auth.userId],
      );
      importedCount += 1;
    }

    const dupCount = issues.filter((i) => i.kind === 'duplicate_in_file' || i.kind === 'duplicate_existing').length;
    const errCount = issues.filter((i) => i.kind === 'invalid').length;

    const jobRes = await tx.query<{ id: string }>(
      `INSERT INTO member_import_jobs (
         organization_id, branch_id, mode, status, idempotency_key,
         total_rows, valid_rows, imported_rows, duplicate_rows, error_rows,
         column_mapping_json, errors_json, created_by_user_id
       ) VALUES ($1, $2, 'commit', 'completed', $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)
       RETURNING id`,
      [
        orgId,
        input.branchId,
        idempotencyKey,
        parsed.rows.length,
        valid.length,
        importedCount,
        dupCount,
        errCount,
        JSON.stringify(input.mapping),
        JSON.stringify(issues),
        auth.userId,
      ],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'members.csv_imported',
      entityType: 'member_import_job',
      entityId: jobRes.rows[0]!.id,
      afterJson: { totalRows: parsed.rows.length, importedCount, dupCount, errCount },
      requestId,
    });

    return {
      jobId: jobRes.rows[0]!.id,
      replayed: false,
      totalRows: parsed.rows.length,
      validRows: valid.length,
      importedRows: importedCount,
      duplicateRows: dupCount,
      errorRows: errCount,
      issues,
    };
  });

  if (result.replayed) c.header('Idempotent-Replay', 'true');
  return c.json({ data: result }, result.replayed ? 200 : 201);
});

memberImportRoutes.get('/jobs', requireRoles('owner', 'branch_manager'), rateLimit('read', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const rows = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query(
      `SELECT id, branch_id, mode, status, total_rows, valid_rows, imported_rows,
              duplicate_rows, error_rows, created_at
         FROM member_import_jobs
        WHERE organization_id = $1
        ORDER BY created_at DESC
        LIMIT 25`,
      [orgId],
    );
    return res.rows;
  });
  return c.json({ data: rows }, 200);
});

memberImportRoutes.get('/jobs/:id/errors', requireRoles('owner', 'branch_manager'), rateLimit('read', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const db = c.get('db');
  const job = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{ errors_json: RowIssue[] }>(
      `SELECT errors_json FROM member_import_jobs WHERE organization_id = $1 AND id = $2 LIMIT 1`,
      [orgId, id],
    );
    if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Import job not found');
    return res.rows[0].errors_json ?? [];
  });

  const format = c.req.query('format');
  if (format === 'csv') {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = ['row_number,kind,message', ...job.map((i) => [i.rowNumber, i.kind, i.message].map(esc).join(','))].join('\n');
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="import-errors-${id.slice(0, 8)}.csv"`);
    return c.body(csv, 200);
  }
  return c.json({ data: job }, 200);
});
