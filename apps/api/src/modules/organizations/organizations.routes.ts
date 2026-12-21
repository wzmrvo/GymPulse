import {
  claimBrandAffiliationSchema,
  updateGymProfileSchema,
  updateOrganizationSchema,
  type BrandAffiliationDto,
  type GymPublicProfileSettingsDto,
  type OrganizationBrandingDto,
  type OrganizationDto,
  type OwnershipType,
  type VerificationBadgeType,
  type VerificationStatus,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { slugify } from '../../lib/tokens.js';
import { writeAuditEvent } from '../administration/index.js';

export const organizationsRoutes = new Hono<AppEnv>();

organizationsRoutes.use('*', requireAuth, rejectClientTenantOverride);

function detectImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const;

const ORG_SELECT_COLUMNS = `
  id, name, slug, brand_id, ownership_type, public_profile_enabled, profile_json,
  verification_status, verification_badge_type, owner_display_name, contact_email, contact_phone,
  address_text, walk_in_rate_centavos, payment_methods_json, currency_code,
  default_timezone, branding_json, logo_file_id, gymrank_opt_in, gymrank_verified,
  gymrank_disqualified, policy_config_json, feature_flags_json, status, created_at, updated_at
`;

function mapOrgRow(r: {
  id: string;
  name: string;
  slug: string;
  brand_id: string | null;
  ownership_type: OwnershipType;
  public_profile_enabled: boolean;
  profile_json: GymPublicProfileSettingsDto | null;
  verification_status: VerificationStatus;
  verification_badge_type: VerificationBadgeType | null;
  owner_display_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  address_text: string | null;
  walk_in_rate_centavos: string | null;
  payment_methods_json: string[];
  currency_code: string;
  default_timezone: string;
  branding_json: OrganizationBrandingDto | null;
  logo_file_id: string | null;
  gymrank_opt_in: boolean;
  gymrank_verified: boolean;
  gymrank_disqualified: boolean;
  policy_config_json: Record<string, unknown>;
  feature_flags_json: Record<string, unknown>;
  status: OrganizationDto['status'];
  created_at: Date;
  updated_at: Date;
}): OrganizationDto {
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    brandId: r.brand_id,
    ownershipType: r.ownership_type ?? 'locally_owned',
    publicProfileEnabled: Boolean(r.public_profile_enabled),
    profile: r.profile_json ?? {},
    verificationStatus: r.verification_status ?? 'unverified',
    verificationBadgeType: r.verification_badge_type ?? null,
    ownerDisplayName: r.owner_display_name,
    contactEmail: r.contact_email,
    contactPhone: r.contact_phone,
    addressText: r.address_text,
    walkInRateCentavos: r.walk_in_rate_centavos !== null ? Number(r.walk_in_rate_centavos) : null,
    paymentMethods: r.payment_methods_json ?? [],
    currencyCode: r.currency_code.trim(),
    defaultTimezone: r.default_timezone,
    branding: r.branding_json ?? {},
    logoFileId: r.logo_file_id,
    gymrankOptIn: r.gymrank_opt_in,
    gymrankVerified: r.gymrank_verified,
    gymrankDisqualified: r.gymrank_disqualified,
    policyConfig: r.policy_config_json ?? {},
    featureFlags: r.feature_flags_json ?? {},
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

organizationsRoutes.get('/', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const org = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query(
      `SELECT ${ORG_SELECT_COLUMNS} FROM organizations WHERE id = $1 LIMIT 1`,
      [orgId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Organization not found');
    }
    return mapOrgRow(res.rows[0]);
  });

  return c.json({ data: org }, 200);
});

organizationsRoutes.patch('/', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = updateOrganizationSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const prevRes = await tx.query(
      `SELECT ${ORG_SELECT_COLUMNS} FROM organizations WHERE id = $1 FOR UPDATE`,
      [orgId],
    );
    const prev = prevRes.rows[0];
    if (!prev) {
      throw new AppError(404, 'NOT_FOUND', 'Organization not found');
    }

    const nextBranding = input.branding
      ? { ...(prev.branding_json ?? {}), ...input.branding }
      : (prev.branding_json ?? {});

    const res = await tx.query(
      `UPDATE organizations
          SET name = $2,
              owner_display_name = $3,
              contact_email = $4,
              contact_phone = $5,
              address_text = $6,
              walk_in_rate_centavos = $7,
              payment_methods_json = $8::jsonb,
              currency_code = $9,
              default_timezone = $10,
              branding_json = $11::jsonb,
              gymrank_opt_in = $12,
              policy_config_json = $13::jsonb,
              updated_at = now()
        WHERE id = $1
        RETURNING ${ORG_SELECT_COLUMNS}`,
      [
        orgId,
        input.name ?? prev.name,
        input.ownerDisplayName ?? prev.owner_display_name,
        input.contactEmail !== undefined ? input.contactEmail : prev.contact_email,
        input.contactPhone !== undefined ? input.contactPhone : prev.contact_phone,
        input.addressText !== undefined ? input.addressText : prev.address_text,
        input.walkInRateCentavos !== undefined ? input.walkInRateCentavos : prev.walk_in_rate_centavos,
        JSON.stringify(input.paymentMethods ?? prev.payment_methods_json),
        input.currencyCode ?? prev.currency_code,
        input.defaultTimezone ?? prev.default_timezone,
        JSON.stringify(nextBranding),
        input.gymrankOptIn !== undefined ? input.gymrankOptIn : prev.gymrank_opt_in,
        JSON.stringify(input.policyConfig ?? prev.policy_config_json),
      ],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'organization.updated',
      entityType: 'organization',
      entityId: orgId,
      beforeJson: {
        name: prev.name,
        defaultTimezone: prev.default_timezone,
        currencyCode: prev.currency_code,
        gymrankOptIn: prev.gymrank_opt_in,
      },
      afterJson: input as Record<string, unknown>,
      requestId,
    });

    return mapOrgRow(res.rows[0]);
  });

  return c.json({ data: updated }, 200);
});

organizationsRoutes.post('/logo', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const storage = c.get('storage');
  const db = c.get('db');
  const requestId = c.get('requestId');

  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    throw new AppError(400, 'FILE_REQUIRED', 'Upload a PNG, JPEG, or WebP logo file');
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new AppError(400, 'FILE_TOO_LARGE', 'Gym logo must be 2 MB or smaller');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detectedMime = detectImageMime(bytes);
  if (!detectedMime) {
    throw new AppError(400, 'INVALID_FILE_TYPE', 'File content is not a valid PNG, JPEG, or WebP image');
  }

  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const fileId = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const objectKey = `tenants/${orgId}/org_logo/${crypto.randomUUID()}.${MIME_TO_EXT[detectedMime]}`;
    await storage.putObject({ organizationId: orgId, key: objectKey, bytes, contentType: detectedMime });

    const fRes = await tx.query<{ id: string }>(
      `INSERT INTO stored_files (
         organization_id, branch_id, object_key, entity_type, entity_id,
         mime_type, size_bytes, sha256_hex, retention_class, uploaded_by
       ) VALUES ($1, NULL, $2, 'org_logo', $1, $3, $4, $5, 'conditional', $6)
       RETURNING id`,
      [orgId, objectKey, detectedMime, bytes.byteLength, sha256, auth.userId],
    );
    const id = fRes.rows[0]!.id;

    await tx.query(
      `UPDATE organizations SET logo_file_id = $2, updated_at = now() WHERE id = $1`,
      [orgId, id],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'organization.logo_updated',
      entityType: 'organization',
      entityId: orgId,
      afterJson: { logoFileId: id, mimeType: detectedMime, sizeBytes: bytes.byteLength },
      requestId,
    });

    return id;
  });

  return c.json({ data: { fileId, logoUrl: `/api/v1/gymrank/logo/${orgId}` } }, 201);
});

/**
 * Update public GYMPULSE Profile settings & ownership declaration.
 * Never exposes private financial, member, staff, or attendance data.
 */
organizationsRoutes.patch('/profile', requireRoles('owner'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = updateGymProfileSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const prevRes = await tx.query(
      `SELECT ${ORG_SELECT_COLUMNS} FROM organizations WHERE id = $1 FOR UPDATE`,
      [orgId],
    );
    const prev = prevRes.rows[0];
    if (!prev) throw new AppError(404, 'NOT_FOUND', 'Organization not found');

    const nextProfile = input.profile
      ? { ...(prev.profile_json ?? {}), ...input.profile }
      : (prev.profile_json ?? {});

    const res = await tx.query(
      `UPDATE organizations
          SET ownership_type = $2,
              public_profile_enabled = $3,
              profile_json = $4::jsonb,
              updated_at = now()
        WHERE id = $1
        RETURNING ${ORG_SELECT_COLUMNS}`,
      [
        orgId,
        input.ownershipType ?? prev.ownership_type,
        input.publicProfileEnabled !== undefined ? input.publicProfileEnabled : prev.public_profile_enabled,
        JSON.stringify(nextProfile),
      ],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'organization.profile_updated',
      entityType: 'organization',
      entityId: orgId,
      beforeJson: {
        ownershipType: prev.ownership_type,
        publicProfileEnabled: prev.public_profile_enabled,
      },
      afterJson: {
        ownershipType: input.ownershipType ?? prev.ownership_type,
        publicProfileEnabled:
          input.publicProfileEnabled !== undefined ? input.publicProfileEnabled : prev.public_profile_enabled,
      },
      requestId,
    });

    return mapOrgRow(res.rows[0]);
  });

  return c.json({ data: updated }, 200);
});

organizationsRoutes.get('/brand-affiliation', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{
      id: string;
      organization_id: string;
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
      `SELECT oba.*, b.name AS brand_name, b.brand_scope, b.is_verified_brand
         FROM organization_brand_affiliations oba
         JOIN brands b ON b.id = oba.brand_id
        WHERE oba.organization_id = $1
        LIMIT 1`,
      [orgId],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      organizationId: r.organization_id,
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
    } satisfies BrandAffiliationDto;
  });

  return c.json({ data }, 200);
});

/**
 * Claims or updates the organization's brand affiliation.
 * Anti-impersonation rule: claiming an existing verified brand or franchise/licensed/corporate
 * affiliation ALWAYS enters `pending_review` and NEVER grants cross-organization access.
 */
organizationsRoutes.post('/brand-affiliation', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = claimBrandAffiliationSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const affiliation = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    let brandId = input.brandId ?? '';
    let isVerifiedBrand = false;

    if (brandId) {
      const bRes = await tx.query<{ id: string; is_verified_brand: boolean }>(
        `SELECT id, is_verified_brand FROM brands WHERE id = $1 LIMIT 1`,
        [brandId],
      );
      if (!bRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Selected brand not found');
      isVerifiedBrand = bRes.rows[0].is_verified_brand;
    } else {
      const baseSlug = slugify(input.newBrandName ?? 'gym-brand') || `brand-${crypto.randomUUID().slice(0, 6)}`;
      const uniqueSlug = `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`;
      const bIns = await tx.query<{ id: string }>(
        `INSERT INTO brands (name, slug, brand_scope, is_verified_brand, status)
         VALUES ($1, $2, 'independent', false, 'active')
         RETURNING id`,
        [input.newBrandName!, uniqueSlug],
      );
      brandId = bIns.rows[0]!.id;
    }

    const requiresReview =
      isVerifiedBrand ||
      input.affiliationType === 'franchise' ||
      input.affiliationType === 'licensed' ||
      input.affiliationType === 'corporate_owned';
    const nextStatus: BrandAffiliationDto['status'] = requiresReview ? 'pending_review' : 'claimed';

    await tx.query(
      `INSERT INTO organization_brand_affiliations (
         organization_id, brand_id, affiliation_type, status, evidence_note, reviewed_by, reviewed_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, NULL, NULL, now())
       ON CONFLICT (organization_id) DO UPDATE SET
         brand_id = EXCLUDED.brand_id,
         affiliation_type = EXCLUDED.affiliation_type,
         status = EXCLUDED.status,
         evidence_note = EXCLUDED.evidence_note,
         reviewed_by = NULL,
         reviewed_at = NULL,
         updated_at = now()`,
      [orgId, brandId, input.affiliationType, nextStatus, input.evidenceNote ?? null],
    );

    // Clear verified brand link until Super Admin verifies if review is required
    if (requiresReview) {
      await tx.query(`UPDATE organizations SET brand_id = NULL, updated_at = now() WHERE id = $1`, [orgId]);
    } else {
      await tx.query(`UPDATE organizations SET brand_id = $2, updated_at = now() WHERE id = $1`, [orgId, brandId]);
    }

    const outRes = await tx.query<{
      id: string;
      organization_id: string;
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
      `SELECT oba.*, b.name AS brand_name, b.brand_scope, b.is_verified_brand
         FROM organization_brand_affiliations oba
         JOIN brands b ON b.id = oba.brand_id
        WHERE oba.organization_id = $1 LIMIT 1`,
      [orgId],
    );
    const r = outRes.rows[0]!;

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'organization.brand_affiliation_claimed',
      entityType: 'brand_affiliation',
      entityId: r.id,
      afterJson: {
        brandId: r.brand_id,
        brandName: r.brand_name,
        affiliationType: r.affiliation_type,
        status: r.status,
      },
      requestId,
    });

    return {
      id: r.id,
      organizationId: r.organization_id,
      brandId: r.brand_id,
      brandName: r.brand_name,
      brandScope: r.brand_scope,
      isVerifiedBrand: r.is_verified_brand,
      affiliationType: r.affiliation_type,
      status: r.status,
      evidenceNote: r.evidence_note,
      reviewedBy: r.reviewed_by,
      reviewedAt: null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    } satisfies BrandAffiliationDto;
  });

  return c.json({ data: affiliation }, 200);
});
