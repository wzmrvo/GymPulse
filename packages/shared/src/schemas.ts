import { z } from 'zod';

const strongPasswordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Password must contain at least one letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

const branchCodeSchema = z
  .string()
  .trim()
  .min(2)
  .max(24)
  .regex(/^[A-Za-z0-9_-]+$/, 'Code must contain only letters, numbers, dashes, or underscores')
  .transform((v) => v.toUpperCase());

const timezoneSchema = z.string().trim().min(1).max(64).refine((tz) => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Invalid IANA timezone');

const currencyCodeSchema = z
  .string()
  .trim()
  .length(3)
  .regex(/^[A-Za-z]{3}$/)
  .transform((v) => v.toUpperCase());

export const staffCapabilitiesSchema = z
  .object({
    can_register_member: z.boolean().optional(),
    can_scan: z.boolean().optional(),
    can_manage_membership: z.boolean().optional(),
    can_record_payment: z.boolean().optional(),
    can_generate_id: z.boolean().optional(),
    can_refund: z.boolean().optional(),
  })
  .strict();

export const registerGymSchema = z
  .object({
    email: z.string().trim().email().max(255),
    password: strongPasswordSchema,
    fullName: z.string().trim().min(2).max(120),
    orgName: z.string().trim().min(2).max(120),
    ownerDisplayName: z.string().trim().min(2).max(120).optional(),
    mainBranchName: z.string().trim().min(2).max(120).default('Main Branch'),
    mainBranchCode: branchCodeSchema.default('MAIN'),
    timezone: timezoneSchema.default('Asia/Manila'),
    currencyCode: currencyCodeSchema.default('PHP'),
    planCode: z.string().trim().min(2).max(32).optional(),
    billingPeriod: z.enum(['monthly', 'annual']).optional(),
    selectedBranchCount: z.number().int().min(1).max(1000).optional(),
    startInPreview: z.boolean().optional(),
    registrationKey: z.string().trim().min(8).max(120).optional(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().email().max(255),
    password: z.string().min(1).max(128),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: strongPasswordSchema,
  })
  .strict();

export const organizationBrandingSchema = z
  .object({
    tagline: z.string().trim().max(120).nullable().optional(),
    bio: z.string().trim().max(600).nullable().optional(),
    city: z.string().trim().max(80).nullable().optional(),
    accentColor: z
      .string()
      .trim()
      .regex(/^#[0-9A-Fa-f]{6}$/, 'Accent color must be a 6-digit hex color (e.g., #0F766E)')
      .nullable()
      .optional(),
    amenities: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
    instagramHandle: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

export const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    ownerDisplayName: z.string().trim().min(2).max(120).optional(),
    contactEmail: z.string().trim().email().max(255).nullable().optional(),
    contactPhone: z.string().trim().max(32).nullable().optional(),
    addressText: z.string().trim().max(500).nullable().optional(),
    walkInRateCentavos: z.number().int().min(0).max(100_000_000).nullable().optional(),
    paymentMethods: z.array(z.enum(['cash', 'gcash', 'bank_transfer', 'other_manual'])).min(1).max(4).optional(),
    currencyCode: currencyCodeSchema.optional(),
    defaultTimezone: timezoneSchema.optional(),
    branding: organizationBrandingSchema.optional(),
    gymrankOptIn: z.boolean().optional(),
    policyConfig: z.record(z.unknown()).optional(),
  })
  .strict();

export const createBranchSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    code: branchCodeSchema,
    addressText: z.string().trim().max(500).nullable().optional(),
    contactPhone: z.string().trim().max(32).nullable().optional(),
    operatingHours: z.record(z.unknown()).optional(),
    timezone: timezoneSchema.default('Asia/Manila'),
  })
  .strict();

export const updateBranchSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    code: branchCodeSchema.optional(),
    addressText: z.string().trim().max(500).nullable().optional(),
    contactPhone: z.string().trim().max(32).nullable().optional(),
    operatingHours: z.record(z.unknown()).optional(),
    timezone: timezoneSchema.optional(),
    isMain: z.boolean().optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .strict();

// Branch Managers may ONLY update operatingHours on their assigned branches (06-roles-permissions.md).
export const branchManagerUpdateBranchSchema = z
  .object({
    operatingHours: z.record(z.unknown()),
  })
  .strict();

export const createBranchRequestSchema = z
  .object({
    proposedName: z.string().trim().min(2).max(120),
    proposedCode: branchCodeSchema,
    proposedAddress: z.string().trim().max(500).nullable().optional(),
    proposedTimezone: timezoneSchema.default('Asia/Manila'),
    verificationNote: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const decideBranchRequestSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    reviewNote: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

// NEVER allow inviting `super_admin` via tenant staff endpoint.
export const inviteStaffSchema = z
  .object({
    email: z.string().trim().email().max(255),
    fullName: z.string().trim().min(2).max(120),
    temporaryPassword: strongPasswordSchema,
    role: z.enum(['owner', 'branch_manager', 'staff']),
    capabilities: staffCapabilitiesSchema.default({}),
    allBranches: z.boolean().default(false),
    branchIds: z.array(z.string().uuid()).default([]),
  })
  .strict();

export const updateStaffSchema = z
  .object({
    role: z.enum(['owner', 'branch_manager', 'staff']).optional(),
    capabilities: staffCapabilitiesSchema.optional(),
    allBranches: z.boolean().optional(),
    branchIds: z.array(z.string().uuid()).optional(),
    status: z.enum(['active', 'archived', 'suspended']).optional(),
  })
  .strict();

export const adminInspectSchema = z
  .object({
    organizationId: z.string().uuid(),
    reason: z
      .string()
      .trim()
      .min(15, 'Justification reason must be at least 15 characters (e.g., ticket or incident reference)')
      .max(500),
  })
  .strict();

export const branchQuerySchema = z.object({
  status: z.enum(['active', 'archived']).optional(),
});

export const staffQuerySchema = z.object({
  status: z.enum(['active', 'archived', 'suspended']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});

export const auditLogQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  entityType: z.string().trim().max(64).optional(),
  action: z.string().trim().max(96).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});
