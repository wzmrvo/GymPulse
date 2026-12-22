import type { StaffAccessProfileDto } from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { getOrgSubscriptionAndEntitlements } from '../subscriptions/index.js';
import { writeAuditEvent } from './audit.service.js';

export const accessProfilesRoutes = new Hono<AppEnv>();
accessProfilesRoutes.use('*', requireAuth, rejectClientTenantOverride);

const permSchema = z.record(
  z.string().min(1).max(40),
  z.object({
    view: z.boolean().optional(),
    create: z.boolean().optional(),
    edit: z.boolean().optional(),
    delete: z.boolean().optional(),
    export: z.boolean().optional(),
  }),
);

const createProfileSchema = z
  .object({
    code: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/),
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).nullable().optional(),
    permissions: permSchema,
    hiddenFields: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    branchScope: z.enum(['all', 'assigned']).default('assigned'),
  })
  .strict();

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    permissions: permSchema.optional(),
    hiddenFields: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    branchScope: z.enum(['all', 'assigned']).optional(),
  })
  .strict();

const DEFAULT_SYSTEM_PROFILES = [
  {
    code: 'owner',
    name: 'Owner',
    description: 'Full organization authority including billing, ownership, exports, and deletion requests.',
    isLocked: true,
    isSystem: true,
    branchScope: 'all' as const,
    permissions: {
      members: { view: true, create: true, edit: true, delete: true, export: true },
      attendance: { view: true, create: true, edit: true, delete: true, export: true },
      memberships: { view: true, create: true, edit: true, delete: true, export: true },
      finance: { view: true, create: true, edit: true, delete: false, export: true },
      reports: { view: true, export: true },
      staff: { view: true, create: true, edit: true, delete: true },
      billing: { view: true, edit: true },
    },
    hiddenFields: [],
  },
  {
    code: 'manager',
    name: 'Manager',
    description: 'Day-to-day operations across assigned branches.',
    isLocked: false,
    isSystem: true,
    branchScope: 'assigned' as const,
    permissions: {
      members: { view: true, create: true, edit: true, delete: false, export: true },
      attendance: { view: true, create: true, edit: true, delete: false, export: false },
      memberships: { view: true, create: true, edit: true, delete: false, export: false },
      finance: { view: true, create: true, edit: false, delete: false, export: false },
      reports: { view: true, export: false },
    },
    hiddenFields: [],
  },
  {
    code: 'front_desk',
    name: 'Front Desk',
    description: 'Least-access check-in & payment recording. Phone, address, and revenue hidden by default.',
    isLocked: false,
    isSystem: true,
    branchScope: 'assigned' as const,
    permissions: {
      members: { view: true, create: true, edit: false, delete: false, export: false },
      attendance: { view: true, create: true, edit: false, delete: false, export: false },
      memberships: { view: true, create: false, edit: false, delete: false, export: false },
      finance: { view: false, create: true, edit: false, delete: false, export: false },
    },
    hiddenFields: ['phone_e164', 'address_text', 'revenue'],
  },
  {
    code: 'coach',
    name: 'Coach',
    description: 'Attendance and member visibility only.',
    isLocked: false,
    isSystem: true,
    branchScope: 'assigned' as const,
    permissions: {
      members: { view: true, create: false, edit: false, delete: false, export: false },
      attendance: { view: true, create: true, edit: false, delete: false, export: false },
    },
    hiddenFields: ['phone_e164', 'address_text', 'revenue'],
  },
];

async function ensureDefaultProfiles(tx: DbQueryClient, orgId: string, planCode: string): Promise<void> {
  const existing = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM staff_access_profiles WHERE organization_id = $1`,
    [orgId],
  );
  if (Number(existing.rows[0]?.cnt ?? '0') > 0) return;

  const seeds =
    planCode === 'solo_gym'
      ? [
          DEFAULT_SYSTEM_PROFILES[0]!,
          {
            ...DEFAULT_SYSTEM_PROFILES[2]!,
            code: 'staff',
            name: 'Staff',
            description: 'Fixed Solo Gym front-desk access.',
            isLocked: true,
          },
        ]
      : DEFAULT_SYSTEM_PROFILES;

  for (const s of seeds) {
    await tx.query(
      `INSERT INTO staff_access_profiles (
         organization_id, code, name, description, is_locked, is_system,
         permissions_json, hidden_fields_json, branch_scope
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
       ON CONFLICT (organization_id, code) DO NOTHING`,
      [
        orgId,
        s.code,
        s.name,
        s.description,
        s.isLocked,
        s.isSystem,
        JSON.stringify(s.permissions),
        JSON.stringify(s.hiddenFields),
        s.branchScope,
      ],
    );
  }
}

function mapProfile(r: {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  description: string | null;
  is_locked: boolean;
  is_system: boolean;
  permissions_json: StaffAccessProfileDto['permissions'];
  hidden_fields_json: string[];
  branch_scope: 'all' | 'assigned';
  created_at: Date;
  updated_at: Date;
}): StaffAccessProfileDto {
  return {
    id: r.id,
    organizationId: r.organization_id,
    code: r.code,
    name: r.name,
    description: r.description,
    isLocked: r.is_locked,
    isSystem: r.is_system,
    permissions: r.permissions_json ?? {},
    hiddenFields: Array.isArray(r.hidden_fields_json) ? r.hidden_fields_json : [],
    branchScope: r.branch_scope,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

/**
 * Prevents privilege escalation: a non-owner can NEVER grant a permission they do not possess.
 * Also blocks granting owner-only actions (`billing`, `org_delete`, `change_owner`).
 */
function assertNoEscalation(
  actorRole: string,
  requested: StaffAccessProfileDto['permissions'],
): void {
  if (actorRole !== 'owner') {
    throw new AppError(403, 'PRIVILEGE_ESCALATION', 'Only the organization owner can create or edit access profiles.');
  }
  const forbiddenOwnerOnly = ['org_delete', 'change_owner'];
  for (const key of forbiddenOwnerOnly) {
    if (requested[key] && Object.values(requested[key]).some(Boolean)) {
      throw new AppError(
        403,
        'PRIVILEGE_ESCALATION',
        `Permission "${key}" is strictly owner-only and cannot be delegated to a staff profile.`,
      );
    }
  }
}

accessProfilesRoutes.get('/', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    await ensureDefaultProfiles(tx, orgId, sub.plan.code);
    const res = await tx.query(`SELECT * FROM staff_access_profiles WHERE organization_id = $1 ORDER BY is_locked DESC, name ASC`, [orgId]);
    return {
      profileLimit: sub.plan.profileLimit ?? 2,
      editable: Boolean(sub.effectiveEntitlements.per_module_permissions),
      profiles: res.rows.map(mapProfile),
    };
  });

  return c.json({ data }, 200);
});

accessProfilesRoutes.post('/', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = createProfileSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  assertNoEscalation(auth.role, input.permissions);

  const created = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    if (!sub.effectiveEntitlements.per_module_permissions) {
      throw new AppError(
        403,
        'FEATURE_NOT_ENTITLED',
        `Custom access profiles require Multi-Branch or Enterprise (your plan: ${sub.plan.name}).`,
      );
    }
    await ensureDefaultProfiles(tx, orgId, sub.plan.code);
    const cntRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM staff_access_profiles WHERE organization_id = $1`,
      [orgId],
    );
    const limit = sub.plan.profileLimit ?? 4;
    if (Number(cntRes.rows[0]?.cnt ?? '0') >= limit) {
      throw new AppError(
        403,
        'QUOTA_EXCEEDED',
        `Access profile limit reached (${limit}) for your ${sub.plan.name} plan.`,
      );
    }
    const ins = await tx.query(
      `INSERT INTO staff_access_profiles (
         organization_id, code, name, description, is_locked, is_system,
         permissions_json, hidden_fields_json, branch_scope, created_by, updated_by
       ) VALUES ($1, $2, $3, $4, false, false, $5::jsonb, $6::jsonb, $7, $8, $8)
       RETURNING *`,
      [
        orgId,
        input.code,
        input.name,
        input.description ?? null,
        JSON.stringify(input.permissions),
        JSON.stringify(input.hiddenFields),
        input.branchScope,
        auth.userId,
      ],
    );
    const dto = mapProfile(ins.rows[0]!);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'security.access_profile_created',
      entityType: 'staff_access_profile',
      entityId: dto.id,
      afterJson: { code: dto.code, name: dto.name, permissions: dto.permissions },
      requestId,
    });
    return dto;
  });

  return c.json({ data: created }, 201);
});

accessProfilesRoutes.patch('/:id', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const input = updateProfileSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  assertNoEscalation(auth.role, input.permissions ?? {});

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    if (!sub.effectiveEntitlements.per_module_permissions) {
      throw new AppError(403, 'FEATURE_NOT_ENTITLED', `Editing access profiles requires Multi-Branch or Enterprise.`);
    }
    const existing = await tx.query(`SELECT * FROM staff_access_profiles WHERE organization_id = $1 AND id = $2 LIMIT 1`, [orgId, id]);
    if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Access profile not found');
    if (existing.rows[0].is_locked) {
      throw new AppError(403, 'PROFILE_LOCKED', 'The locked Owner profile cannot be modified.');
    }
    const nextHidden =
      sub.effectiveEntitlements.field_hiding && input.hiddenFields
        ? input.hiddenFields
        : existing.rows[0].hidden_fields_json;

    const upd = await tx.query(
      `UPDATE staff_access_profiles
          SET name = COALESCE($3, name),
              description = COALESCE($4, description),
              permissions_json = COALESCE($5::jsonb, permissions_json),
              hidden_fields_json = $6::jsonb,
              branch_scope = COALESCE($7, branch_scope),
              updated_by = $8,
              updated_at = now()
        WHERE organization_id = $1 AND id = $2
        RETURNING *`,
      [
        orgId,
        id,
        input.name ?? null,
        input.description ?? null,
        input.permissions ? JSON.stringify(input.permissions) : null,
        JSON.stringify(nextHidden),
        input.branchScope ?? null,
        auth.userId,
      ],
    );
    const dto = mapProfile(upd.rows[0]!);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'security.access_profile_updated',
      entityType: 'staff_access_profile',
      entityId: dto.id,
      beforeJson: { name: existing.rows[0].name, permissions: existing.rows[0].permissions_json },
      afterJson: { name: dto.name, permissions: dto.permissions, hiddenFields: dto.hiddenFields },
      requestId,
    });
    return dto;
  });

  return c.json({ data: updated }, 200);
});

accessProfilesRoutes.delete('/:id', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const existing = await tx.query<{ is_locked: boolean; is_system: boolean; code: string }>(
      `SELECT is_locked, is_system, code FROM staff_access_profiles WHERE organization_id = $1 AND id = $2 LIMIT 1`,
      [orgId, id],
    );
    if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Access profile not found');
    if (existing.rows[0].is_locked || existing.rows[0].is_system) {
      throw new AppError(403, 'PROFILE_LOCKED', 'System/locked access profiles cannot be deleted.');
    }
    await tx.query(`DELETE FROM staff_access_profiles WHERE organization_id = $1 AND id = $2`, [orgId, id]);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'security.access_profile_deleted',
      entityType: 'staff_access_profile',
      entityId: id,
      beforeJson: { code: existing.rows[0].code },
      requestId,
    });
  });

  return c.json({ data: { deleted: true } }, 200);
});
