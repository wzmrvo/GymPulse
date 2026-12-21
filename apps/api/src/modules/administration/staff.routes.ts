import {
  inviteStaffSchema,
  staffQuerySchema,
  updateStaffSchema,
  type CursorPage,
  type StaffDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from './audit.service.js';
import { assertStaffQuota } from '../subscriptions/index.js';

export const staffRoutes = new Hono<AppEnv>();

staffRoutes.use('*', requireAuth, rejectClientTenantOverride);

staffRoutes.get('/', requireRoles('owner', 'branch_manager'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = staffQuerySchema.parse(c.req.query());
  const db = c.get('db');

  const page = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `
      SELECT m.id AS membership_id, m.user_id, u.email, u.full_name, m.role,
             m.capabilities_json, m.all_branches, m.status, m.created_at
        FROM organization_memberships m
        JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = $1`;

    if (query.status) {
      params.push(query.status);
      sql += ` AND m.status = $${params.length}`;
    }

    // Branch Managers only see staff assigned to their branch(es).
    if (auth.role === 'branch_manager' && !auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND (
        m.id IN (
          SELECT sba.org_membership_id FROM staff_branch_assignments sba
           WHERE sba.organization_id = $1 AND sba.branch_id = ANY($${params.length}::uuid[])
        )
      )`;
    }

    if (query.cursor) {
      params.push(query.cursor);
      sql += ` AND m.created_at < $${params.length}::timestamptz`;
    }

    params.push(query.limit + 1);
    sql += ` ORDER BY m.created_at DESC LIMIT $${params.length}`;

    const res = await tx.query<{
      membership_id: string;
      user_id: string;
      email: string;
      full_name: string;
      role: StaffDto['role'];
      capabilities_json: StaffDto['capabilities'];
      all_branches: boolean;
      status: StaffDto['status'];
      created_at: Date;
    }>(sql, params);

    const hasMore = res.rows.length > query.limit;
    const sliced = res.rows.slice(0, query.limit);

    const memIds = sliced.map((r) => r.membership_id);
    const branchMap = new Map<string, string[]>();
    if (memIds.length > 0) {
      const baRes = await tx.query<{ org_membership_id: string; branch_id: string }>(
        `SELECT org_membership_id, branch_id FROM staff_branch_assignments
          WHERE organization_id = $1 AND org_membership_id = ANY($2::uuid[])`,
        [orgId, memIds],
      );
      for (const row of baRes.rows) {
        const list = branchMap.get(row.org_membership_id) ?? [];
        list.push(row.branch_id);
        branchMap.set(row.org_membership_id, list);
      }
    }

    const data: StaffDto[] = sliced.map((r) => ({
      membershipId: r.membership_id,
      userId: r.user_id,
      email: r.email,
      fullName: r.full_name,
      role: r.role,
      capabilities: r.capabilities_json ?? {},
      allBranches: r.all_branches,
      branchIds: branchMap.get(r.membership_id) ?? [],
      status: r.status,
      createdAt: new Date(r.created_at).toISOString(),
    }));

    const out: CursorPage<StaffDto> = {
      data,
      page: {
        has_more: hasMore,
        next_cursor: hasMore && data.length > 0 ? data[data.length - 1]!.createdAt : null,
      },
    };
    return out;
  });

  return c.json(page, 200);
});

staffRoutes.post('/', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = inviteStaffSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const passwordHash = await hashPassword(input.temporaryPassword);

  const created = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertStaffQuota(tx, orgId);
    // Verify all requested branches belong to THIS organization.
    if (input.branchIds.length > 0) {
      const bRes = await tx.query<{ id: string }>(
        'SELECT id FROM branches WHERE organization_id = $1 AND id = ANY($2::uuid[])',
        [orgId, input.branchIds],
      );
      if (bRes.rowCount !== new Set(input.branchIds).size) {
        throw new AppError(400, 'INVALID_BRANCH', 'One or more branches do not belong to this organization');
      }
    }

    const existingUser = await tx.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [input.email],
    );
    let userId: string;
    if (existingUser.rowCount && existingUser.rowCount > 0) {
      userId = existingUser.rows[0]!.id;
    } else {
      userId = crypto.randomUUID();
      await tx.query(
        'INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, $3, $4)',
        [userId, input.email, passwordHash, input.fullName],
      );
    }

    const allBranches = input.role === 'owner' ? true : input.allBranches;
    const memRes = await tx.query<{ id: string; created_at: Date }>(
      `INSERT INTO organization_memberships (organization_id, user_id, role, capabilities_json, all_branches, invited_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       RETURNING id, created_at`,
      [orgId, userId, input.role, JSON.stringify(input.capabilities), allBranches, auth.userId],
    );
    const membershipId = memRes.rows[0]!.id;

    for (const branchId of new Set(input.branchIds)) {
      await tx.query(
        `INSERT INTO staff_branch_assignments (organization_id, org_membership_id, branch_id, assigned_by)
         VALUES ($1, $2, $3, $4)`,
        [orgId, membershipId, branchId, auth.userId],
      );
    }

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'staff.invited',
      entityType: 'organization_membership',
      entityId: membershipId,
      afterJson: {
        email: input.email,
        role: input.role,
        capabilities: input.capabilities,
        allBranches,
        branchIds: input.branchIds,
      },
      requestId,
    });

    const dto: StaffDto = {
      membershipId,
      userId,
      email: input.email,
      fullName: input.fullName,
      role: input.role,
      capabilities: input.capabilities,
      allBranches,
      branchIds: [...new Set(input.branchIds)],
      status: 'active',
      createdAt: new Date(memRes.rows[0]!.created_at).toISOString(),
    };
    return dto;
  });

  return c.json({ data: created }, 201);
});

staffRoutes.patch('/:membershipId', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const membershipId = c.req.param('membershipId');
  const input = updateStaffSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const existingRes = await tx.query<{
      id: string;
      user_id: string;
      role: StaffDto['role'];
      capabilities_json: StaffDto['capabilities'];
      all_branches: boolean;
      status: StaffDto['status'];
    }>(
      `SELECT id, user_id, role, capabilities_json, all_branches, status
         FROM organization_memberships
        WHERE organization_id = $1 AND id = $2
        FOR UPDATE`,
      [orgId, membershipId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Staff member not found');
    }

    const nextRole = input.role ?? existing.role;
    const nextStatus = input.status ?? existing.status;

    // Prevent leaving an organization without any active owner.
    if (existing.role === 'owner' && (nextRole !== 'owner' || nextStatus !== 'active')) {
      const ownersRes = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM organization_memberships
          WHERE organization_id = $1 AND role = 'owner' AND status = 'active'`,
        [orgId],
      );
      if (Number(ownersRes.rows[0]?.cnt ?? '0') <= 1) {
        throw new AppError(
          409,
          'LAST_OWNER_REQUIRED',
          'Cannot demote or deactivate the last active owner of the organization',
        );
      }
    }

    if (input.branchIds !== undefined && input.branchIds.length > 0) {
      const bRes = await tx.query<{ id: string }>(
        'SELECT id FROM branches WHERE organization_id = $1 AND id = ANY($2::uuid[])',
        [orgId, input.branchIds],
      );
      if (bRes.rowCount !== new Set(input.branchIds).size) {
        throw new AppError(400, 'INVALID_BRANCH', 'One or more branches do not belong to this organization');
      }
    }

    const nextCaps = input.capabilities ?? existing.capabilities_json ?? {};
    const nextAllBranches = nextRole === 'owner' ? true : (input.allBranches ?? existing.all_branches);

    await tx.query(
      `UPDATE organization_memberships
          SET role = $3, capabilities_json = $4::jsonb, all_branches = $5, status = $6, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, membershipId, nextRole, JSON.stringify(nextCaps), nextAllBranches, nextStatus],
    );

    if (input.branchIds !== undefined) {
      await tx.query(
        'DELETE FROM staff_branch_assignments WHERE organization_id = $1 AND org_membership_id = $2',
        [orgId, membershipId],
      );
      for (const branchId of new Set(input.branchIds)) {
        await tx.query(
          `INSERT INTO staff_branch_assignments (organization_id, org_membership_id, branch_id, assigned_by)
           VALUES ($1, $2, $3, $4)`,
          [orgId, membershipId, branchId, auth.userId],
        );
      }
    }

    // Revoke active sessions immediately when role is demoted or account deactivated.
    if (nextStatus !== 'active' || nextRole !== existing.role) {
      await tx.query(
        'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND organization_id = $2 AND revoked_at IS NULL',
        [existing.user_id, orgId],
      );
    }

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'auth.role_changed',
      entityType: 'organization_membership',
      entityId: membershipId,
      beforeJson: {
        role: existing.role,
        capabilities: existing.capabilities_json,
        allBranches: existing.all_branches,
        status: existing.status,
      },
      afterJson: {
        role: nextRole,
        capabilities: nextCaps,
        allBranches: nextAllBranches,
        status: nextStatus,
        branchIds: input.branchIds,
      },
      requestId,
    });

    return { membershipId, role: nextRole, capabilities: nextCaps, allBranches: nextAllBranches, status: nextStatus };
  });

  return c.json({ data: updated }, 200);
});
