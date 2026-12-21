import {
  decideVerificationSchema,
  publicGymDirectoryQuerySchema,
  reviewBrandAffiliationSchema,
  submitVerificationSchema,
  upsertBrandSchema,
  type BrandAffiliationDto,
  type BrandDto,
  type PublicGymProfileDto,
  type PublicGymSummaryDto,
  type VerificationApplicationDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { slugify } from '../../lib/tokens.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { requireAdminPermission, writeAuditEvent } from '../administration/index.js';
import { assertStorageQuota } from '../subscriptions/index.js';

export const publicGymsRoutes = new Hono<AppEnv>();
export const verificationRoutes = new Hono<AppEnv>();
export const adminBrandsVerificationRoutes = new Hono<AppEnv>();

const BADGE_DISCLAIMER =
  'GYMPULSE verified the submitted business identity and/or brand affiliation details. Verification does not imply GYMPULSE ownership, endorsement, quality guarantee, or financial stability.';

function detectEvidenceMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'application/pdf';
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
} as const;

function mapBrandRow(r: {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  website_url: string | null;
  brand_scope: BrandDto['brandScope'];
  verified_owner_org_id: string | null;
  is_verified_brand: boolean;
  status: BrandDto['status'];
  created_at: Date;
  updated_at: Date;
}): BrandDto {
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    description: r.description,
    websiteUrl: r.website_url,
    brandScope: r.brand_scope,
    verifiedOwnerOrgId: r.verified_owner_org_id,
    isVerifiedBrand: r.is_verified_brand,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

function mapAppRow(r: {
  id: string;
  organization_id: string;
  organization_name?: string;
  claimed_ownership_type: VerificationApplicationDto['claimedOwnershipType'];
  claimed_brand_id: string | null;
  claimed_brand_name?: string | null;
  claimed_affiliation_type: VerificationApplicationDto['claimedAffiliationType'];
  requested_badge_type: VerificationApplicationDto['requestedBadgeType'];
  business_legal_name: string;
  business_address: string;
  evidence_summary: string;
  evidence_file_ids_json: string[] | null;
  status: VerificationApplicationDto['status'];
  reviewer_user_id: string | null;
  reviewer_notes: string | null;
  decision_reason: string | null;
  reviewed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}): VerificationApplicationDto {
  return {
    id: r.id,
    organizationId: r.organization_id,
    organizationName: r.organization_name,
    claimedOwnershipType: r.claimed_ownership_type,
    claimedBrandId: r.claimed_brand_id,
    claimedBrandName: r.claimed_brand_name ?? null,
    claimedAffiliationType: r.claimed_affiliation_type,
    requestedBadgeType: r.requested_badge_type,
    businessLegalName: r.business_legal_name,
    businessAddress: r.business_address,
    evidenceSummary: r.evidence_summary,
    evidenceFileIds: Array.isArray(r.evidence_file_ids_json) ? r.evidence_file_ids_json : [],
    status: r.status,
    reviewerUserId: r.reviewer_user_id,
    reviewerNotes: r.reviewer_notes,
    decisionReason: r.decision_reason,
    reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

// ============================================================================
// 1. Public Gym Directory & Profile (/api/v1/public/gyms) — ZERO PRIVATE DATA
// ============================================================================

publicGymsRoutes.get('/', rateLimit('read', 180), async (c) => {
  const query = publicGymDirectoryQuerySchema.parse(c.req.query());
  const db = c.get('db');

  const rows = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{
      organization_id: string;
      name: string;
      slug: string;
      ownership_type: PublicGymSummaryDto['ownershipType'];
      branding_json: PublicGymSummaryDto['branding'] | null;
      profile_json: Record<string, unknown> | null;
      logo_file_id: string | null;
      verification_status: PublicGymSummaryDto['verificationStatus'];
      verification_badge_type: PublicGymSummaryDto['verificationBadgeType'];
      brand_name: string | null;
      brand_affiliation_type: string | null;
      brand_verified: boolean;
      active_branch_count: string;
    }>(`SELECT * FROM public_gym_directory_list($1, $2, $3)`, [
      query.q ?? null,
      query.city ?? null,
      query.verifiedOnly,
    ]);
    return res.rows.map(
      (r): PublicGymSummaryDto => ({
        organizationId: r.organization_id,
        name: r.name,
        slug: r.slug,
        ownershipType: r.ownership_type,
        branding: r.branding_json ?? {},
        profile: r.profile_json ?? {},
        logoUrl: r.logo_file_id ? `/api/v1/gymrank/logo/${r.organization_id}` : null,
        verificationStatus: r.verification_status,
        verificationBadgeType: r.verification_badge_type,
        brandName: r.brand_name,
        brandAffiliationType: r.brand_affiliation_type,
        brandVerified: r.brand_verified,
        activeBranchCount: Number(r.active_branch_count),
      }),
    );
  });

  return c.json({ data: rows }, 200);
});

publicGymsRoutes.get('/:slug', rateLimit('read', 180), async (c) => {
  const slug = c.req.param('slug');
  const db = c.get('db');

  const profile = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{ payload: Omit<PublicGymProfileDto, 'verificationDisclaimer'> | null }>(
      `SELECT public_gym_profile_get($1) AS payload`,
      [slug],
    );
    return res.rows[0]?.payload ?? null;
  });

  if (!profile) {
    throw new AppError(404, 'NOT_FOUND', 'Public gym profile not found or currently private');
  }

  const out: PublicGymProfileDto = {
    ...profile,
    verificationDisclaimer: profile.verificationStatus === 'verified' ? BADGE_DISCLAIMER : null,
  };
  return c.json({ data: out }, 200);
});

// ============================================================================
// 2. Tenant Verification & Brands (/api/v1/verification)
// ============================================================================

verificationRoutes.use('*', requireAuth, rejectClientTenantOverride);

verificationRoutes.get('/brands', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const db = c.get('db');
  const rows = await db.withPlatformTx(async (tx) => {
    const res = await tx.query(
      `SELECT * FROM brands WHERE status = 'active' ORDER BY is_verified_brand DESC, name ASC LIMIT 100`,
    );
    return res.rows.map(mapBrandRow);
  });
  return c.json({ data: rows }, 200);
});

verificationRoutes.get('/status', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const orgRes = await tx.query<{
      verification_status: string;
      verification_badge_type: string | null;
      ownership_type: string;
    }>(
      `SELECT verification_status, verification_badge_type, ownership_type
         FROM organizations WHERE id = $1 LIMIT 1`,
      [orgId],
    );
    const appsRes = await tx.query(
      `SELECT va.*, b.name AS claimed_brand_name
         FROM verification_applications va
         LEFT JOIN brands b ON b.id = va.claimed_brand_id
        WHERE va.organization_id = $1
        ORDER BY va.created_at DESC
        LIMIT 20`,
      [orgId],
    );
    return {
      verificationStatus: orgRes.rows[0]?.verification_status ?? 'unverified',
      verificationBadgeType: orgRes.rows[0]?.verification_badge_type ?? null,
      ownershipType: orgRes.rows[0]?.ownership_type ?? 'locally_owned',
      applications: appsRes.rows.map(mapAppRow),
    };
  });

  return c.json({ data }, 200);
});

verificationRoutes.post('/evidence', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const storage = c.get('storage');
  const db = c.get('db');
  const requestId = c.get('requestId');

  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    throw new AppError(400, 'FILE_REQUIRED', 'Upload a PNG, JPEG, WebP, or PDF verification document');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new AppError(400, 'FILE_TOO_LARGE', 'Verification evidence must be 5 MB or smaller');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = detectEvidenceMime(bytes);
  if (!mime) {
    throw new AppError(400, 'INVALID_FILE_TYPE', 'File content must be PNG, JPEG, WebP, or PDF');
  }
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const fileId = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertStorageQuota(tx, orgId, bytes.byteLength);
    const objectKey = `tenants/${orgId}/verification_evidence/${crypto.randomUUID()}.${MIME_EXT[mime]}`;
    await storage.putObject({ organizationId: orgId, key: objectKey, bytes, contentType: mime });

    const ins = await tx.query<{ id: string }>(
      `INSERT INTO stored_files (
         organization_id, branch_id, object_key, entity_type, entity_id,
         mime_type, size_bytes, sha256_hex, retention_class, uploaded_by
       ) VALUES ($1, NULL, $2, 'verification_evidence', $1, $3, $4, $5, 'protected_business', $6)
       RETURNING id`,
      [orgId, objectKey, mime, bytes.byteLength, sha256, auth.userId],
    );
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'verification.evidence_uploaded',
      entityType: 'stored_file',
      entityId: ins.rows[0]!.id,
      afterJson: { mimeType: mime, sizeBytes: bytes.byteLength },
      requestId,
    });
    return ins.rows[0]!.id;
  });

  return c.json({ data: { fileId, mimeType: mime, sizeBytes: bytes.byteLength } }, 201);
});

verificationRoutes.post('/applications', requireRoles('owner'), requireCsrf, rateLimit('write', 15), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = submitVerificationSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const appDto = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const ins = await tx.query(
      `INSERT INTO verification_applications (
         organization_id, claimed_ownership_type, claimed_brand_id, claimed_affiliation_type,
         requested_badge_type, business_legal_name, business_address, evidence_summary,
         evidence_file_ids_json, status, submitted_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'pending_review', $10)
       RETURNING *, (SELECT name FROM brands WHERE id = $3) AS claimed_brand_name`,
      [
        orgId,
        input.claimedOwnershipType,
        input.claimedBrandId ?? null,
        input.claimedAffiliationType,
        input.requestedBadgeType,
        input.businessLegalName,
        input.businessAddress,
        input.evidenceSummary,
        JSON.stringify(input.evidenceFileIds),
        auth.userId,
      ],
    );
    await tx.query(
      `UPDATE organizations
          SET ownership_type = $2,
              verification_status = 'pending_review',
              updated_at = now()
        WHERE id = $1`,
      [orgId, input.claimedOwnershipType],
    );
    const dto = mapAppRow(ins.rows[0]);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'verification.application_submitted',
      entityType: 'verification_application',
      entityId: dto.id,
      afterJson: {
        claimedOwnershipType: dto.claimedOwnershipType,
        claimedAffiliationType: dto.claimedAffiliationType,
        requestedBadgeType: dto.requestedBadgeType,
      },
      requestId,
    });
    return dto;
  });

  return c.json({ data: appDto }, 201);
});

// ============================================================================
// 3. Super Admin Brands, Affiliations & Verification Queue (/api/v1/admin/*)
// ============================================================================

adminBrandsVerificationRoutes.use('*', requireAuth);

adminBrandsVerificationRoutes.get('/brands', requireAdminPermission('orgs.read'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const res = await tx.query(`SELECT * FROM brands ORDER BY is_verified_brand DESC, name ASC LIMIT 200`);
    return res.rows.map(mapBrandRow);
  });
  return c.json({ data: rows }, 200);
});

adminBrandsVerificationRoutes.post('/brands', requireAdminPermission('orgs.write'), requireCsrf, rateLimit('admin_write', 40), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const requestId = c.get('requestId');
  const input = upsertBrandSchema.parse(await c.req.json());

  const brand = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const slug = `${slugify(input.name) || 'brand'}-${crypto.randomUUID().slice(0, 4)}`;
    const ins = await tx.query(
      `INSERT INTO brands (name, slug, description, website_url, brand_scope, verified_owner_org_id, is_verified_brand, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        input.name,
        slug,
        input.description ?? null,
        input.websiteUrl ?? null,
        input.brandScope,
        input.verifiedOwnerOrgId ?? null,
        input.isVerifiedBrand,
        input.status,
      ],
    );
    const dto = mapBrandRow(ins.rows[0]);
    await writeAuditEvent(tx, {
      organizationId: null,
      isPlatformEvent: true,
      actorUserId: auth.userId,
      actorRole: 'super_admin',
      action: 'super_admin.brand_created',
      entityType: 'brand',
      entityId: dto.id,
      afterJson: { name: dto.name, brandScope: dto.brandScope, isVerifiedBrand: dto.isVerifiedBrand },
      requestId,
    });
    return dto;
  });

  return c.json({ data: brand }, 201);
});

adminBrandsVerificationRoutes.get('/brand-affiliations', requireAdminPermission('orgs.read'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const res = await tx.query<{
      id: string;
      organization_id: string;
      organization_name: string;
      brand_id: string;
      brand_name: string;
      brand_scope: BrandAffiliationDto['brandScope'];
      is_verified_brand: boolean;
      affiliation_type: BrandAffiliationDto['affiliationType'];
      status: BrandAffiliationDto['status'];
      evidence_note: string | null;
      reviewed_by: string | null;
      reviewed_at: Date | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT oba.*, o.name AS organization_name, b.name AS brand_name, b.brand_scope, b.is_verified_brand
         FROM organization_brand_affiliations oba
         JOIN organizations o ON o.id = oba.organization_id
         JOIN brands b ON b.id = oba.brand_id
        ORDER BY (oba.status = 'pending_review') DESC, oba.updated_at DESC
        LIMIT 200`,
    );
    return res.rows.map(
      (r): BrandAffiliationDto => ({
        id: r.id,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        brandId: r.brand_id,
        brandName: r.brand_name,
        brandScope: r.brand_scope,
        isVerifiedBrand: r.is_verified_brand,
        affiliationType: r.affiliation_type,
        status: r.status,
        evidenceNote: r.evidence_note,
        reviewedBy: r.reviewed_by,
        reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      }),
    );
  });
  return c.json({ data: rows }, 200);
});

adminBrandsVerificationRoutes.patch('/brand-affiliations/:id', requireAdminPermission('orgs.write'), requireCsrf, rateLimit('admin_write', 40), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const id = c.req.param('id');
  const requestId = c.get('requestId');
  const input = reviewBrandAffiliationSchema.parse(await c.req.json());

  const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const upd = await tx.query<{
      id: string;
      organization_id: string;
      brand_id: string;
      status: BrandAffiliationDto['status'];
    }>(
      `UPDATE organization_brand_affiliations
          SET status = $2, reviewed_by = $3, reviewed_at = now(), updated_at = now()
        WHERE id = $1
        RETURNING id, organization_id, brand_id, status`,
      [id, input.status, auth.userId],
    );
    const row = upd.rows[0];
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Brand affiliation not found');

    await tx.query(
      `UPDATE organizations SET brand_id = $2, updated_at = now() WHERE id = $1`,
      [row.organization_id, input.status === 'verified' ? row.brand_id : null],
    );

    await writeAuditEvent(tx, {
      organizationId: row.organization_id,
      isPlatformEvent: true,
      actorUserId: auth.userId,
      actorRole: 'super_admin',
      action: 'super_admin.brand_affiliation_reviewed',
      entityType: 'brand_affiliation',
      entityId: row.id,
      reason: input.reason,
      afterJson: { status: row.status, brandId: row.brand_id },
      requestId,
    });
    return row;
  });

  return c.json({ data: dto }, 200);
});

adminBrandsVerificationRoutes.get('/verifications', requireAdminPermission('orgs.read'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const res = await tx.query(
      `SELECT va.*, o.name AS organization_name, b.name AS claimed_brand_name
         FROM verification_applications va
         JOIN organizations o ON o.id = va.organization_id
         LEFT JOIN brands b ON b.id = va.claimed_brand_id
        ORDER BY (va.status = 'pending_review') DESC, va.created_at DESC
        LIMIT 200`,
    );
    return res.rows.map(mapAppRow);
  });
  return c.json({ data: rows }, 200);
});

adminBrandsVerificationRoutes.post('/verifications/:id/decide', requireAdminPermission('orgs.write'), requireCsrf, rateLimit('admin_write', 40), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const id = c.req.param('id');
  const requestId = c.get('requestId');
  const input = decideVerificationSchema.parse(await c.req.json());

  const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const curRes = await tx.query<{
      id: string;
      organization_id: string;
      claimed_brand_id: string | null;
      requested_badge_type: VerificationApplicationDto['requestedBadgeType'];
      status: string;
    }>(
      `SELECT id, organization_id, claimed_brand_id, requested_badge_type, status
         FROM verification_applications WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const cur = curRes.rows[0];
    if (!cur) throw new AppError(404, 'NOT_FOUND', 'Verification application not found');

    const finalBadge =
      input.status === 'verified' ? (input.badgeType ?? cur.requested_badge_type) : null;

    const upd = await tx.query(
      `UPDATE verification_applications
          SET status = $2,
              reviewer_user_id = $3,
              reviewer_notes = $4,
              decision_reason = $5,
              reviewed_at = now(),
              updated_at = now()
        WHERE id = $1
        RETURNING *, (SELECT name FROM organizations WHERE id = organization_id) AS organization_name,
                  (SELECT name FROM brands WHERE id = claimed_brand_id) AS claimed_brand_name`,
      [id, input.status, auth.userId, input.reviewerNotes ?? null, input.reason],
    );

    await tx.query(
      `UPDATE organizations
          SET verification_status = $2,
              verification_badge_type = $3,
              gymrank_verified = ($2 = 'verified'),
              updated_at = now()
        WHERE id = $1`,
      [cur.organization_id, input.status, finalBadge],
    );

    if (input.status === 'verified' && input.verifyAffiliation && cur.claimed_brand_id) {
      await tx.query(
        `UPDATE organization_brand_affiliations
            SET status = 'verified', reviewed_by = $2, reviewed_at = now(), updated_at = now()
          WHERE organization_id = $1 AND brand_id = $3`,
        [cur.organization_id, auth.userId, cur.claimed_brand_id],
      );
      await tx.query(
        `UPDATE organizations SET brand_id = $2, updated_at = now() WHERE id = $1`,
        [cur.organization_id, cur.claimed_brand_id],
      );
    } else if (input.status === 'revoked' || input.status === 'suspended') {
      await tx.query(
        `UPDATE organizations SET verification_badge_type = NULL, gymrank_verified = false, updated_at = now() WHERE id = $1`,
        [cur.organization_id],
      );
    }

    const mapped = mapAppRow(upd.rows[0]);
    await writeAuditEvent(tx, {
      organizationId: cur.organization_id,
      isPlatformEvent: true,
      actorUserId: auth.userId,
      actorRole: 'super_admin',
      action: 'super_admin.verification_decided',
      entityType: 'verification_application',
      entityId: mapped.id,
      reason: input.reason,
      beforeJson: { status: cur.status },
      afterJson: { status: mapped.status, badgeType: finalBadge },
      requestId,
    });
    return mapped;
  });

  return c.json({ data: dto }, 200);
});
