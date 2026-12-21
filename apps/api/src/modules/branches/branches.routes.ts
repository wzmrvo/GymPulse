import {
  branchManagerUpdateBranchSchema,
  branchQuerySchema,
  createBranchRequestSchema,
  createBranchSchema,
  decideBranchRequestSchema,
  transferBranchMembersSchema,
  updateBranchSchema,
  type BranchDto,
  type BranchRequestDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';
import { assertBranchQuota, assertFeatureEntitlement } from '../subscriptions/index.js';

export const branchesRoutes = new Hono<AppEnv>();
export const branchRequestsRoutes = new Hono<AppEnv>();

branchesRoutes.use('*', requireAuth, rejectClientTenantOverride);
branchRequestsRoutes.use('*', requireAuth, rejectClientTenantOverride);

function mapBranch(r: {
  id: string;
  organization_id: string;
  name: string;
  code: string;
  is_main: boolean;
  address_text: string | null;
  contact_phone: string | null;
  operating_hours: Record<string, unknown>;
  timezone: string;
  kiosk_token: string;
  status: BranchDto['status'];
  created_at: Date;
  updated_at: Date;
}): BranchDto {
  return {
    id: r.id,
    organizationId: r.organization_id,
    name: r.name,
    code: r.code,
    isMain: r.is_main,
    addressText: r.address_text,
    contactPhone: r.contact_phone,
    operatingHours: r.operating_hours ?? {},
    timezone: r.timezone,
    kioskToken: r.kiosk_token,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

function mapBranchRequest(r: {
  id: string;
  organization_id: string;
  requested_by_user_id: string;
  proposed_name: string;
  proposed_code: string;
  proposed_address: string | null;
  proposed_timezone: string;
  verification_note: string | null;
  status: BranchRequestDto['status'];
  reviewed_by_user_id: string | null;
  reviewed_at: Date | null;
  review_note: string | null;
  created_branch_id: string | null;
  created_at: Date;
}): BranchRequestDto {
  return {
    id: r.id,
    organizationId: r.organization_id,
    requestedByUserId: r.requested_by_user_id,
    proposedName: r.proposed_name,
    proposedCode: r.proposed_code,
    proposedAddress: r.proposed_address,
    proposedTimezone: r.proposed_timezone,
    verificationNote: r.verification_note,
    status: r.status,
    reviewedByUserId: r.reviewed_by_user_id,
    reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
    reviewNote: r.review_note,
    createdBranchId: r.created_branch_id,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

branchesRoutes.get('/', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = branchQuerySchema.parse(c.req.query());
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `
      SELECT id, organization_id, name, code, is_main, address_text, contact_phone,
             operating_hours, timezone, kiosk_token, status, created_at, updated_at
        FROM branches
       WHERE organization_id = $1`;

    if (query.status) {
      params.push(query.status);
      sql += ` AND status = $${params.length}`;
    }
    if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND id = ANY($${params.length}::uuid[])`;
    }
    sql += ' ORDER BY is_main DESC, name ASC';

    const res = await tx.query(sql, params);
    return res.rows.map(mapBranch);
  });

  return c.json({ data }, 200);
});

branchesRoutes.post('/', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = createBranchSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const branch = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertBranchQuota(tx, orgId);
    const res = await tx.query(
      `INSERT INTO branches (organization_id, name, code, is_main, address_text, contact_phone, operating_hours, timezone)
       VALUES ($1, $2, $3, false, $4, $5, $6::jsonb, $7)
       RETURNING id, organization_id, name, code, is_main, address_text, contact_phone,
                 operating_hours, timezone, kiosk_token, status, created_at, updated_at`,
      [
        orgId,
        input.name,
        input.code,
        input.addressText ?? null,
        input.contactPhone ?? null,
        JSON.stringify(input.operatingHours ?? {}),
        input.timezone,
      ],
    );
    const dto = mapBranch(res.rows[0]);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: dto.id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'branch.created',
      entityType: 'branch',
      entityId: dto.id,
      afterJson: { name: dto.name, code: dto.code, timezone: dto.timezone },
      requestId,
    });
    return dto;
  });

  return c.json({ data: branch }, 201);
});

branchesRoutes.patch('/:id', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const branchId = c.req.param('id');
  assertBranchScope(auth, branchId);

  const rawBody = await c.req.json();
  // Branch Managers may ONLY edit operating hours (`06-roles-permissions.md`).
  const input =
    auth.role === 'branch_manager'
      ? branchManagerUpdateBranchSchema.parse(rawBody)
      : updateBranchSchema.parse(rawBody);

  const db = c.get('db');
  const requestId = c.get('requestId');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const prevRes = await tx.query(
      `SELECT id, organization_id, name, code, is_main, address_text, contact_phone,
              operating_hours, timezone, kiosk_token, status, created_at, updated_at
         FROM branches WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
      [orgId, branchId],
    );
    const prev = prevRes.rows[0];
    if (!prev) {
      throw new AppError(404, 'NOT_FOUND', 'Branch not found');
    }

    if (auth.role === 'branch_manager') {
      const bmInput = input as { operatingHours: Record<string, unknown> };
      const res = await tx.query(
        `UPDATE branches SET operating_hours = $3::jsonb, updated_at = now()
          WHERE organization_id = $1 AND id = $2
          RETURNING id, organization_id, name, code, is_main, address_text, contact_phone,
                    operating_hours, timezone, kiosk_token, status, created_at, updated_at`,
        [orgId, branchId, JSON.stringify(bmInput.operatingHours)],
      );
      await writeAuditEvent(tx, {
        organizationId: orgId,
        branchId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'branch.hours_updated',
        entityType: 'branch',
        entityId: branchId,
        beforeJson: { operatingHours: prev.operating_hours },
        afterJson: { operatingHours: bmInput.operatingHours },
        requestId,
      });
      return mapBranch(res.rows[0]);
    }

    const ownerInput = input as ReturnType<typeof updateBranchSchema.parse>;

    // Guard sole Main Branch rule (R3).
    if (prev.is_main && (ownerInput.isMain === false || ownerInput.status === 'archived')) {
      throw new AppError(
        409,
        'MAIN_BRANCH_REQUIRED',
        'Designate another branch as Main before unsetting or archiving the current Main Branch',
      );
    }

    if (ownerInput.isMain === true && !prev.is_main) {
      await tx.query(
        'UPDATE branches SET is_main = false, updated_at = now() WHERE organization_id = $1 AND is_main = true',
        [orgId],
      );
    }

    const res = await tx.query(
      `UPDATE branches
          SET name = $3,
              code = $4,
              address_text = $5,
              contact_phone = $6,
              operating_hours = $7::jsonb,
              timezone = $8,
              is_main = $9,
              status = $10,
              updated_at = now()
        WHERE organization_id = $1 AND id = $2
        RETURNING id, organization_id, name, code, is_main, address_text, contact_phone,
                  operating_hours, timezone, kiosk_token, status, created_at, updated_at`,
      [
        orgId,
        branchId,
        ownerInput.name ?? prev.name,
        ownerInput.code ?? prev.code,
        ownerInput.addressText !== undefined ? ownerInput.addressText : prev.address_text,
        ownerInput.contactPhone !== undefined ? ownerInput.contactPhone : prev.contact_phone,
        JSON.stringify(ownerInput.operatingHours ?? prev.operating_hours),
        ownerInput.timezone ?? prev.timezone,
        ownerInput.isMain ?? prev.is_main,
        ownerInput.status ?? prev.status,
      ],
    );

    const dto = mapBranch(res.rows[0]);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'branch.updated',
      entityType: 'branch',
      entityId: branchId,
      beforeJson: { name: prev.name, code: prev.code, isMain: prev.is_main, status: prev.status },
      afterJson: { name: dto.name, code: dto.code, isMain: dto.isMain, status: dto.status },
      requestId,
    });
    return dto;
  });

  return c.json({ data: updated }, 200);
});

/**
 * Transfer members' home_branch_id between branches within the SAME organization.
 * Strictly preserves historical attendance_sessions.branch_id and member_payments.branch_id attribution.
 */
branchesRoutes.post('/:id/transfer-members', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const sourceBranchId = c.req.param('id');
  const input = transferBranchMembersSchema.parse(await c.req.json());
  if (sourceBranchId === input.targetBranchId) {
    throw new AppError(400, 'INVALID_TRANSFER', 'Source and target branches must be different');
  }
  const db = c.get('db');
  const requestId = c.get('requestId');

  const transferredCount = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertFeatureEntitlement(tx, orgId, 'branch_member_transfers');
    const checkRes = await tx.query<{ id: string }>(
      `SELECT id FROM branches WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
      [orgId, [sourceBranchId, input.targetBranchId]],
    );
    if (checkRes.rows.length !== 2) {
      throw new AppError(404, 'NOT_FOUND', 'Both source and target branches must belong to your organization');
    }

    const upd =
      input.memberIds && input.memberIds.length > 0
        ? await tx.query<{ id: string }>(
            `UPDATE members
                SET home_branch_id = $3, updated_by = $4, updated_at = now()
              WHERE organization_id = $1 AND home_branch_id = $2 AND id = ANY($5::uuid[])
              RETURNING id`,
            [orgId, sourceBranchId, input.targetBranchId, auth.userId, input.memberIds],
          )
        : await tx.query<{ id: string }>(
            `UPDATE members
                SET home_branch_id = $3, updated_by = $4, updated_at = now()
              WHERE organization_id = $1 AND home_branch_id = $2
              RETURNING id`,
            [orgId, sourceBranchId, input.targetBranchId, auth.userId],
          );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.targetBranchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'branch.members_transferred',
      entityType: 'branch',
      entityId: sourceBranchId,
      reason: input.reason,
      afterJson: {
        sourceBranchId,
        targetBranchId: input.targetBranchId,
        transferredCount: upd.rows.length,
      },
      requestId,
    });
    return upd.rows.length;
  });

  return c.json({ data: { sourceBranchId, targetBranchId: input.targetBranchId, transferredCount } }, 200);
});

branchesRoutes.post('/:id/kiosk-token/rotate', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const branchId = c.req.param('id');
  assertBranchScope(auth, branchId);
  const db = c.get('db');
  const requestId = c.get('requestId');

  const rotated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query(
      `UPDATE branches
          SET kiosk_token = encode(gen_random_bytes(16), 'hex'), updated_at = now()
        WHERE organization_id = $1 AND id = $2
        RETURNING id, organization_id, name, code, is_main, address_text, contact_phone,
                  operating_hours, timezone, kiosk_token, status, created_at, updated_at`,
      [orgId, branchId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Branch not found');
    }
    const dto = mapBranch(res.rows[0]);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'branch.kiosk_token_rotated',
      entityType: 'branch',
      entityId: branchId,
      requestId,
    });
    return dto;
  });

  return c.json({ data: rotated }, 200);
});

// Verified branch addition requests — NO public org-name search attach (`R10`).
branchRequestsRoutes.get('/', requireRoles('owner', 'branch_manager'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query(
      `SELECT id, organization_id, requested_by_user_id, proposed_name, proposed_code,
              proposed_address, proposed_timezone, verification_note, status,
              reviewed_by_user_id, reviewed_at, review_note, created_branch_id, created_at
         FROM branch_addition_requests
        WHERE organization_id = $1
        ORDER BY created_at DESC LIMIT 100`,
      [orgId],
    );
    return res.rows.map(mapBranchRequest);
  });

  return c.json({ data }, 200);
});

branchRequestsRoutes.post('/', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = createBranchRequestSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const created = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query(
      `INSERT INTO branch_addition_requests (
         organization_id, requested_by_user_id, proposed_name, proposed_code,
         proposed_address, proposed_timezone, verification_note
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, organization_id, requested_by_user_id, proposed_name, proposed_code,
                 proposed_address, proposed_timezone, verification_note, status,
                 reviewed_by_user_id, reviewed_at, review_note, created_branch_id, created_at`,
      [
        orgId,
        auth.userId,
        input.proposedName,
        input.proposedCode,
        input.proposedAddress ?? null,
        input.proposedTimezone,
        input.verificationNote ?? null,
      ],
    );
    const dto = mapBranchRequest(res.rows[0]);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'branch.request_submitted',
      entityType: 'branch_addition_request',
      entityId: dto.id,
      afterJson: { proposedName: dto.proposedName, proposedCode: dto.proposedCode },
      requestId,
    });
    return dto;
  });

  return c.json({ data: created }, 201);
});

branchRequestsRoutes.post('/:id/decision', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const reqId = c.req.param('id');
  const input = decideBranchRequestSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const decided = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const existingRes = await tx.query(
      `SELECT id, organization_id, requested_by_user_id, proposed_name, proposed_code,
              proposed_address, proposed_timezone, verification_note, status,
              reviewed_by_user_id, reviewed_at, review_note, created_branch_id, created_at
         FROM branch_addition_requests
        WHERE organization_id = $1 AND id = $2
        FOR UPDATE`,
      [orgId, reqId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Branch addition request not found');
    }
    if (existing.status !== 'pending') {
      // Idempotent if already decided with the same outcome.
      if (existing.status === input.decision) {
        return mapBranchRequest(existing);
      }
      throw new AppError(409, 'REQUEST_ALREADY_DECIDED', `Request is already ${existing.status}`);
    }

    let createdBranchId: string | null = null;
    if (input.decision === 'approved') {
      const bRes = await tx.query<{ id: string }>(
        `INSERT INTO branches (organization_id, name, code, is_main, address_text, timezone)
         VALUES ($1, $2, $3, false, $4, $5)
         RETURNING id`,
        [
          orgId,
          existing.proposed_name,
          existing.proposed_code,
          existing.proposed_address,
          existing.proposed_timezone,
        ],
      );
      createdBranchId = bRes.rows[0]!.id;
    }

    const updRes = await tx.query(
      `UPDATE branch_addition_requests
          SET status = $3, reviewed_by_user_id = $4, reviewed_at = now(),
              review_note = $5, created_branch_id = $6, updated_at = now()
        WHERE organization_id = $1 AND id = $2
        RETURNING id, organization_id, requested_by_user_id, proposed_name, proposed_code,
                  proposed_address, proposed_timezone, verification_note, status,
                  reviewed_by_user_id, reviewed_at, review_note, created_branch_id, created_at`,
      [orgId, reqId, input.decision, auth.userId, input.reviewNote ?? null, createdBranchId],
    );

    const dto = mapBranchRequest(updRes.rows[0]);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: createdBranchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'branch.request_decided',
      entityType: 'branch_addition_request',
      entityId: dto.id,
      reason: input.reviewNote ?? null,
      afterJson: { decision: input.decision, createdBranchId },
      requestId,
    });
    return dto;
  });

  return c.json({ data: decided }, 200);
});
