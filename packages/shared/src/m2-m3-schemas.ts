import { z } from 'zod';

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD');
const isoDateTimeSchema = z.string().datetime({ offset: true });
const phoneE164Schema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{6,14}$/, 'Phone must be in E.164 format (e.g., +639171234567)');

export const memberQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'archived']).optional(),
  branchId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});

export const createMemberSchema = z
  .object({
    homeBranchId: z.string().uuid(),
    fullName: z.string().trim().min(2).max(120),
    phoneE164: phoneE164Schema.nullable().optional(),
    smsConsent: z.boolean().default(false),
    smsConsentSource: z.string().trim().max(64).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

// Strict: rejects attempts to mutate `id` or `gymId` / `gym_id` (R12).
export const updateMemberSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phoneE164: phoneE164Schema.nullable().optional(),
    homeBranchId: z.string().uuid().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    changeReason: z.string().trim().max(300).optional(),
  })
  .strict();

export const smsConsentSchema = z
  .object({
    consent: z.boolean(),
    source: z.string().trim().max(64).optional(),
    optOut: z.boolean().optional(),
  })
  .strict();

export const qrReasonSchema = z
  .object({
    reason: z.string().trim().min(3).max(200).default('reissue'),
  })
  .strict();

export const createPlanSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    durationType: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'annual', 'custom']),
    durationDays: z.number().int().min(1).max(3650).nullable().optional(),
    priceCentavos: z.number().int().min(0).max(500_000_000),
    currencyCode: z.string().trim().length(3).transform((v) => v.toUpperCase()).default('PHP'),
    graceDays: z.number().int().min(0).max(90).default(0),
    branchAccessScope: z.enum(['single', 'selected', 'all']).default('single'),
    branchIds: z.array(z.string().uuid()).default([]),
    freezeAllowed: z.boolean().default(false),
  })
  .strict()
  .refine((v) => v.durationType !== 'custom' || (v.durationDays ?? 0) > 0, {
    message: 'durationDays is required for custom duration plans',
    path: ['durationDays'],
  });

export const updatePlanSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    durationType: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'annual', 'custom']).optional(),
    durationDays: z.number().int().min(1).max(3650).nullable().optional(),
    priceCentavos: z.number().int().min(0).max(500_000_000).optional(),
    graceDays: z.number().int().min(0).max(90).optional(),
    branchAccessScope: z.enum(['single', 'selected', 'all']).optional(),
    branchIds: z.array(z.string().uuid()).optional(),
    freezeAllowed: z.boolean().optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .strict()
  .refine((v) => v.durationType !== 'custom' || (v.durationDays ?? 0) > 0, {
    message: 'durationDays is required for custom duration plans',
    path: ['durationDays'],
  });

export const assignMembershipSchema = z
  .object({
    branchId: z.string().uuid(),
    planId: z.string().uuid(),
    startDate: isoDateSchema.optional(),
    branchIds: z.array(z.string().uuid()).optional(),
    createPaymentRecord: z.boolean().optional(),
    paymentMethod: z.enum(['cash', 'gcash', 'bank_transfer', 'other_manual']).optional(),
    externalReference: z.string().trim().max(120).optional().nullable(),
    confirmPaymentNow: z.boolean().optional(),
    discountCentavos: z.number().int().min(0).max(10_000_000).optional(),
  })
  .strict();

export const createFreezeSchema = z
  .object({
    branchId: z.string().uuid(),
    startDate: isoDateSchema,
    plannedEndDate: isoDateSchema,
    reason: z.string().trim().min(3).max(400),
    isBackdated: z.boolean().default(false),
  })
  .strict();

export const unfreezeSchema = z
  .object({
    actualEndDate: isoDateSchema.optional(),
    reason: z.string().trim().max(400).optional(),
  })
  .strict();

export const checkInSchema = z
  .object({
    branchId: z.string().uuid(),
    qrToken: z.string().trim().min(8).max(256).optional(),
    gymId: z.string().trim().min(2).max(40).optional(),
    entryType: z.enum(['membership', 'walk_in']).default('membership'),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
    closeStaleSessionReason: z.string().trim().min(3).max(300).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.qrToken) || Boolean(v.gymId), {
    message: 'Either qrToken or gymId is required',
  });

export const checkOutSchema = z
  .object({
    branchId: z.string().uuid(),
    qrToken: z.string().trim().min(8).max(256).optional(),
    gymId: z.string().trim().min(2).max(40).optional(),
    memberId: z.string().uuid().optional(),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.qrToken) || Boolean(v.gymId) || Boolean(v.memberId), {
    message: 'One of qrToken, gymId, or memberId is required',
  });

export const offlineSyncItemSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(120),
    action: z.enum(['check_in', 'check_out']),
    branchId: z.string().uuid(),
    qrToken: z.string().trim().min(8).max(256).optional(),
    gymId: z.string().trim().min(2).max(40).optional(),
    deviceCapturedAt: isoDateTimeSchema,
  })
  .strict()
  .refine((v) => Boolean(v.qrToken) || Boolean(v.gymId), {
    message: 'Either qrToken or gymId is required on offline event',
  });

export const offlineSyncBatchSchema = z
  .object({
    items: z.array(offlineSyncItemSchema).min(1).max(50),
  })
  .strict();

export const correctAttendanceSchema = z
  .object({
    checkInAt: isoDateTimeSchema.optional(),
    checkOutAt: isoDateTimeSchema.nullable().optional(),
    status: z.enum(['checked_in', 'checked_out', 'unfinished', 'cancelled']).optional(),
    isTestRecord: z.boolean().optional(),
    reason: z.string().trim().min(5).max(400),
  })
  .strict();

export const reviewAttendanceSchema = z
  .object({
    decision: z.enum(['accepted', 'rejected']),
    reason: z.string().trim().min(3).max(400),
  })
  .strict();

export const attendanceQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  syncStatus: z.enum(['accepted', 'rejected', 'needs_review']).optional(),
  status: z.enum(['checked_in', 'checked_out', 'unfinished', 'cancelled']).optional(),
  date: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});

// Strict schema: NEVER accepts card numbers, CVV, PAN, or expiry fields (R24).
export const createPaymentSchema = z
  .object({
    branchId: z.string().uuid(),
    memberId: z.string().uuid().nullable().optional(),
    memberMembershipId: z.string().uuid().nullable().optional(),
    purpose: z.enum(['membership', 'walk_in', 'freeze_fee', 'other']),
    paymentMethod: z.enum(['cash', 'gcash', 'bank_transfer', 'other_manual']),
    externalReference: z.string().trim().max(120).nullable().optional(),
    amountCentavos: z.number().int().min(1).max(500_000_000),
    currencyCode: z.string().trim().length(3).transform((v) => v.toUpperCase()).default('PHP'),
    notes: z.string().trim().max(400).nullable().optional(),
    confirmNow: z.boolean().default(false),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
  })
  .strict();

export const createRefundSchema = z
  .object({
    amountCentavos: z.number().int().min(1).max(500_000_000),
    reason: z.string().trim().min(5).max(400),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
  })
  .strict();

export const createExpenseSchema = z
  .object({
    branchId: z.string().uuid(),
    category: z.string().trim().min(2).max(64),
    description: z.string().trim().min(2).max(300),
    amountCentavos: z.number().int().min(1).max(500_000_000),
    currencyCode: z.string().trim().length(3).transform((v) => v.toUpperCase()).default('PHP'),
    expenseDate: isoDateSchema,
  })
  .strict();

export const createAdjustmentSchema = z
  .object({
    branchId: z.string().uuid(),
    relatedEntityType: z.enum(['payment', 'refund', 'expense', 'cash_drawer']),
    relatedEntityId: z.string().uuid().nullable().optional(),
    deltaCentavos: z.number().int().refine((n) => n !== 0, 'Adjustment delta cannot be zero'),
    reason: z.string().trim().min(5).max(400),
  })
  .strict();

export const financeQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  status: z.enum(['pending', 'confirmed', 'voided']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});

export const notificationQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  status: z
    .enum(['queued', 'sending', 'sent', 'failed', 'retrying', 'suppressed', 'cancelled'])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const runRemindersSchema = z
  .object({
    referenceDate: isoDateSchema.optional(),
  })
  .strict();

export const dashboardQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
});

export const adminOrgStatusSchema = z
  .object({
    status: z.enum(['active', 'suspended', 'archived']),
    reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500),
  })
  .strict();

export const adminFeatureFlagsSchema = z
  .object({
    featureFlags: z.record(z.string().trim().min(1).max(64), z.boolean()),
    reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500),
  })
  .strict();

export const adminOrgQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'suspended', 'archived']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});

export const adminAuditQuerySchema = z.object({
  organizationId: z.string().uuid().optional(),
  action: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});

export const gymrankQuerySchema = z.object({
  period: z.enum(['daily', 'weekly', 'monthly', 'yearly']).default('monthly'),
  category: z.enum(['visits', 'unique_members', 'engagement', 'consistency']).default('visits'),
});

export const adminGymRankUpdateSchema = z
  .object({
    gymrankVerified: z.boolean().optional(),
    gymrankDisqualified: z.boolean().optional(),
    reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500),
  })
  .strict()
  .refine(
    (v) => v.gymrankVerified !== undefined || v.gymrankDisqualified !== undefined,
    'Provide gymrankVerified and/or gymrankDisqualified',
  );

export const kioskCheckInSchema = z
  .object({
    mode: z.enum(['new_walk_in', 'existing_member']),
    fullName: z.string().trim().min(2).max(120).optional(),
    phoneE164: phoneE164Schema.nullable().optional(),
    gymId: z.string().trim().min(2).max(40).optional(),
    selectionType: z.enum(['active_membership', 'walk_in_day', 'plan']),
    planId: z.string().uuid().optional(),
    paymentMethod: z.enum(['cash', 'gcash', 'bank_transfer', 'other_manual']).default('cash'),
  })
  .strict()
  .refine(
    (v) => (v.mode === 'new_walk_in' ? Boolean(v.fullName) : Boolean(v.gymId)),
    { message: 'Full name is required for new walk-ins; Gym ID is required for returning members' },
  )
  .refine(
    (v) => v.selectionType !== 'plan' || Boolean(v.planId),
    { message: 'planId is required when selecting a membership plan' },
  );

export const kioskCheckOutSchema = z
  .object({
    gymId: z.string().trim().min(2).max(40),
  })
  .strict();

// ============================================================================
// M5 Schemas — Relationships, Analytics, GymRank Config, CMS, Billing, Support
// ============================================================================

export const reportingScopeSchema = z.enum([
  'attendance_aggregate',
  'member_counts',
  'finance_summary',
  'kpis',
]);

export const createRelationshipSchema = z
  .object({
    childOrgSlug: z.string().trim().min(2).max(120),
    relationshipType: z.enum([
      'brand_affiliation',
      'franchise',
      'company_owned',
      'independent_franchise',
      'management',
      'reporting',
    ]),
    notes: z.string().trim().max(400).nullable().optional(),
  })
  .strict();

export const updateReportingPermissionSchema = z
  .object({
    allowedScopes: z.array(reportingScopeSchema).max(4),
    status: z.enum(['active', 'revoked']).default('active'),
  })
  .strict();

export const analyticsQuerySchema = z.object({
  period: z.enum(['daily', 'weekly', 'monthly', 'yearly']).default('monthly'),
  branchId: z.string().uuid().optional(),
  branchIds: z.string().trim().max(500).optional(),
});

export const updateGymRankConfigSchema = z
  .object({
    weights: z
      .object({
        visits: z.number().min(0).max(1),
        unique_members: z.number().min(0).max(1),
        engagement: z.number().min(0).max(1),
        consistency: z.number().min(0).max(1),
      })
      .strict()
      .optional(),
    minValidVisits: z.number().int().min(0).max(100_000).optional(),
    minActiveMembers: z.number().int().min(0).max(100_000).optional(),
    tieBreakerOrder: z
      .array(z.enum(['valid_visits', 'unique_visitors', 'consistency_pct', 'name']))
      .min(1)
      .max(4)
      .optional(),
    requireVerifiedOnly: z.boolean().optional(),
    reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500),
  })
  .strict();

export const upsertGuideSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .min(3)
      .max(80)
      .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase letters, numbers, or dashes'),
    kind: z.enum(['tutorial', 'recommendation', 'operational_alert', 'faq', 'troubleshooting']),
    moduleKey: z.string().trim().min(2).max(40).default('general'),
    title: z.string().trim().min(3).max(160),
    summary: z.string().trim().min(5).max(800),
    steps: z.array(z.string().trim().min(2).max(400)).max(20).default([]),
    videoPlaceholderLabel: z.string().trim().max(240).nullable().optional(),
    sortOrder: z.number().int().min(0).max(1000).default(100),
    isPublished: z.boolean().default(true),
  })
  .strict();

export const upsertSubscriptionPlanSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(32)
      .regex(/^[a-z0-9_-]+$/),
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(400).nullable().optional(),
    monthlyPriceCentavos: z.number().int().min(0).max(500_000_000).nullable().optional(),
    annualPriceCentavos: z.number().int().min(0).max(5_000_000_000).nullable().optional(),
    additionalBranchPriceCentavos: z.number().int().min(0).max(500_000_000).nullable().optional(),
    additionalBranchAnnualCentavos: z.number().int().min(0).max(5_000_000_000).nullable().optional(),
    currencyCode: z.string().trim().length(3).transform((v) => v.toUpperCase()).default('PHP'),
    includedBranches: z.number().int().min(1).max(1000).default(1),
    maxBranches: z.number().int().min(1).max(10_000).nullable().optional(),
    maxStaff: z.number().int().min(1).max(100_000).nullable().optional(),
    maxStorageMb: z.number().int().min(10).max(10_000_000).nullable().optional(),
    maxMembers: z.number().int().min(1).max(10_000_000).nullable().optional(),
    analyticsTier: z.enum(['basic', 'standard', 'advanced', 'enterprise']).default('standard'),
    supportLevel: z.enum(['community', 'standard', 'priority', 'dedicated']).default('standard'),
    supportSlaLabel: z.string().trim().max(120).nullable().optional(),
    smsMonthlyAllowance: z.number().int().min(0).max(1_000_000).nullable().optional(),
    maxCustomRoles: z.number().int().min(0).max(1000).nullable().optional(),
    maxActivePromoCodes: z.number().int().min(0).max(1000).nullable().optional(),
    maxWinbackAutomations: z.number().int().min(0).max(1000).nullable().optional(),
    auditLogRetentionDays: z.number().int().min(0).max(3650).nullable().optional(),
    extraBranchTiers: z
      .array(
        z.object({
          fromBranch: z.number().int().min(2).max(1000),
          toBranch: z.number().int().min(2).max(1000).nullable(),
          monthlyCentavos: z.number().int().min(0).max(500_000_000),
        }),
      )
      .optional(),
    perExtraBranch: z
      .object({
        seats: z.number().int().min(0).max(1000).default(0),
        storageBytes: z.number().int().min(0).max(10_000_000_000_000).default(0),
        smsCredits: z.number().int().min(0).max(100_000).default(0),
      })
      .optional(),
    includedStorageBytes: z.number().int().min(0).max(100_000_000_000_000).nullable().optional(),
    reportHistoryMonths: z.number().int().min(0).max(240).nullable().optional(),
    profileLimit: z.number().int().min(1).max(100).nullable().optional(),
    annualMonthsFree: z.number().int().min(0).max(6).optional(),
    badgeLabel: z.string().trim().max(60).nullable().optional(),
    badgeColor: z.string().trim().max(32).nullable().optional(),
    badgePublicVisible: z.boolean().default(false),
    displayOrder: z.number().int().min(1).max(1000).default(10),
    isPrimaryTier: z.boolean().default(false),
    pricingStatus: z.enum(['provisional', 'approved']).default('provisional'),
    grandfatherExisting: z.boolean().default(true),
    entitlements: z.record(z.string().trim().min(1).max(64), z.boolean()).default({}),
    trialDays: z.number().int().min(0).max(365).default(30),
    status: z.enum(['active', 'archived']).default('active'),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const assignOrgSubscriptionSchema = z
  .object({
    planId: z.string().uuid(),
    status: z.enum([
      'preview',
      'pending_payment',
      'trialing',
      'active',
      'grace',
      'past_due',
      'read_only',
      'suspended',
      'expired',
      'cancelled',
    ]),
    billingPeriod: z.enum(['monthly', 'annual']).default('monthly'),
    selectedBranchCount: z.number().int().min(1).max(1000).optional(),
    autoRenew: z.boolean().default(false),
    periodDays: z.number().int().min(1).max(3650).optional(),
    graceDays: z.number().int().min(0).max(90).optional(),
    overrideQuotas: z
      .record(
        z.enum(['maxBranches', 'maxStaff', 'maxStorageMb', 'maxMembers']),
        z.number().int().min(1).nullable(),
      )
      .optional(),
    overrideEntitlements: z.record(z.string().trim().min(1).max(64), z.boolean()).optional(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const updateSubscriptionSelectionSchema = z
  .object({
    planCode: z.string().trim().min(2).max(32),
    billingPeriod: z.enum(['monthly', 'annual']).default('monthly'),
    selectedBranchCount: z.number().int().min(1).max(1000).default(1),
  })
  .strict();

export const submitManualPaymentRequestSchema = z
  .object({
    paymentReference: z.string().trim().min(2).max(120),
    paymentMethod: z.string().trim().min(2).max(60).default('bank_transfer'),
    notes: z.string().trim().max(400).optional(),
  })
  .strict();

export const activateOrgSubscriptionSchema = z
  .object({
    paymentReference: z.string().trim().min(2).max(120),
    amountCentavos: z.number().int().min(0).max(5_000_000_000),
    billingPeriod: z.enum(['monthly', 'annual']).optional(),
    selectedBranchCount: z.number().int().min(1).max(1000).optional(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const deleteSubscriptionPlanSchema = z
  .object({
    reassignToPlanId: z.string().uuid().optional(),
    reason: z.string().trim().min(10, 'Deletion reason must be at least 10 characters').max(500),
  })
  .strict();

export const recordSubscriptionBillingSchema = z
  .object({
    recordType: z.enum(['invoice', 'payment', 'credit', 'failed_payment', 'adjustment']),
    amountCentavos: z.number().int(),
    currencyCode: z.string().trim().length(3).transform((v) => v.toUpperCase()).default('PHP'),
    status: z.enum(['pending', 'paid', 'failed', 'voided']).default('pending'),
    externalRef: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(400).nullable().optional(),
  })
  .strict();

export const createDeletionRequestSchema = z
  .object({
    organizationId: z.string().uuid().nullable().optional(),
    targetType: z.enum([
      'safe_temp_files',
      'orphaned_files',
      'expired_exports',
      'protected_ledger_blocked',
    ]),
    reason: z.string().trim().min(10, 'Deletion reason must be at least 10 characters').max(500),
  })
  .strict();

export const decideDeletionRequestSchema = z
  .object({
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const createSupportTicketSchema = z
  .object({
    branchId: z.string().uuid().nullable().optional(),
    subject: z.string().trim().min(4).max(160),
    category: z.string().trim().min(2).max(40).default('general'),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
    description: z.string().trim().min(10).max(2000),
  })
  .strict();

export const updateSupportTicketSchema = z
  .object({
    status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    resolutionNote: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

// ============================================================================
// M6 Schemas — Super Admin Control Plane
// ============================================================================

export const updatePlatformConfigSchema = z
  .object({
    value: z.record(z.string(), z.unknown()),
    effectiveFrom: z.string().datetime().optional(),
    expectedVersion: z.number().int().min(1).optional(),
    reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500),
  })
  .strict();

export const rollbackPlatformConfigSchema = z
  .object({
    targetVersion: z.number().int().min(1),
    reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500),
    reauthPassword: z.string().min(8, 'Password confirmation is required').max(200),
  })
  .strict();

export const assignAdminRoleSchema = z
  .object({
    userId: z.string().uuid(),
    roleCode: z.enum(['platform_owner', 'ops_admin', 'billing_admin', 'support_admin', 'security_auditor']),
    reason: z.string().trim().min(10).max(500),
    reauthPassword: z.string().min(8).max(200),
  })
  .strict();

export const revokeAdminRoleSchema = z
  .object({
    reason: z.string().trim().min(10).max(500),
    reauthPassword: z.string().min(8).max(200),
  })
  .strict();

export const upsertSubscriptionAddonSchema = z
  .object({
    code: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/),
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(400).nullable().optional(),
    addonType: z.enum(['extra_branch', 'extra_storage_mb', 'extra_staff', 'sms_credits', 'integration', 'support']),
    unitQuantity: z.number().int().min(1).max(100_000).default(1),
    monthlyPriceCentavos: z.number().int().min(0).max(500_000_000).nullable().optional(),
    currencyCode: z.string().trim().length(3).transform((v) => v.toUpperCase()).default('PHP'),
    billingFrequency: z.enum(['monthly', 'one_time', 'usage']).default('monthly'),
    eligiblePlanCodes: z.array(z.string().trim().min(2).max(32)).default(['solo_gym', 'multi_branch', 'enterprise']),
    annualDiscountEligible: z.boolean().default(false),
    status: z.enum(['active', 'archived']).default('active'),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const upsertSubscriptionDiscountSchema = z
  .object({
    code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_-]+$/),
    name: z.string().trim().min(2).max(80),
    discountType: z.enum(['percent', 'fixed_centavos']),
    valueAmount: z.number().int().min(0).max(500_000_000),
    maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
    validFrom: z.string().datetime().nullable().optional(),
    validUntil: z.string().datetime().nullable().optional(),
    status: z.enum(['active', 'archived']).default('active'),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const grantOrgAddonSchema = z
  .object({
    addonId: z.string().uuid(),
    quantity: z.number().int().min(1).max(1000).default(1),
    expiresAt: z.string().datetime().nullable().optional(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const createLegalHoldSchema = z
  .object({
    organizationId: z.string().uuid(),
    scope: z.string().trim().min(2).max(60).default('all_records'),
    reason: z.string().trim().min(10, 'Legal hold reason must be at least 10 characters').max(500),
  })
  .strict();

export const releaseLegalHoldSchema = z
  .object({
    reason: z.string().trim().min(10).max(500),
    reauthPassword: z.string().min(8).max(200),
  })
  .strict();

export const executeDeletionSchema = z
  .object({
    reason: z.string().trim().min(10).max(500),
    typedConfirmation: z.literal('PERMANENTLY DELETE'),
    reauthPassword: z.string().min(8, 'Password confirmation is required').max(200),
  })
  .strict();

export const createBackupRecordSchema = z
  .object({
    backupType: z.enum(['database', 'object_storage_policy']).default('database'),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export const createRestoreOperationSchema = z
  .object({
    targetScope: z.string().trim().min(2).max(80).default('isolated_verification_check'),
    mode: z.enum(['dry_run_test', 'planned_restore']).default('dry_run_test'),
    recoveryPlan: z.string().trim().min(10, 'Recovery plan must be at least 10 characters').max(800),
    reauthPassword: z.string().min(8).max(200),
  })
  .strict();

export const updateIntegrationConfigSchema = z
  .object({
    status: z.enum(['configured', 'connected', 'operational', 'degraded', 'disconnected', 'not_implemented']),
    settings: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export const createGymRankDisputeSchema = z
  .object({
    period: z.enum(['daily', 'weekly', 'monthly', 'yearly']).default('monthly'),
    reason: z.string().trim().min(10, 'Please explain the dispute in at least 10 characters').max(800),
  })
  .strict();

export const resolveGymRankDisputeSchema = z
  .object({
    status: z.enum(['under_review', 'resolved', 'dismissed']),
    resolutionNote: z.string().trim().min(5).max(800),
  })
  .strict();

// ============================================================================
// M7 Schemas — Ownership, Brands, Public Profiles, Verification & Transfers
// ============================================================================

export const updateGymProfileSchema = z
  .object({
    ownershipType: z.enum(['locally_owned', 'company_owned']).optional(),
    publicProfileEnabled: z.boolean().optional(),
    profile: z
      .object({
        description: z.string().trim().max(1500).nullable().optional(),
        category: z.string().trim().max(80).nullable().optional(),
        operatingHours: z.string().trim().max(300).nullable().optional(),
        facilities: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
        services: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
        publicContact: z.string().trim().max(160).nullable().optional(),
        showPublicPlans: z.boolean().optional(),
        publicAnnouncements: z.string().trim().max(800).nullable().optional(),
        coverUrl: z.string().trim().max(400).nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const upsertBrandSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(800).nullable().optional(),
    websiteUrl: z.string().trim().max(300).nullable().optional(),
    brandScope: z.enum(['independent', 'local', 'national', 'international']).default('independent'),
    verifiedOwnerOrgId: z.string().uuid().nullable().optional(),
    isVerifiedBrand: z.boolean().default(false),
    status: z.enum(['active', 'archived']).default('active'),
  })
  .strict();

export const claimBrandAffiliationSchema = z
  .object({
    brandId: z.string().uuid().optional(),
    newBrandName: z.string().trim().min(2).max(120).optional(),
    affiliationType: z.enum(['independent', 'local_brand', 'franchise', 'licensed', 'corporate_owned']),
    evidenceNote: z.string().trim().max(500).nullable().optional(),
  })
  .strict()
  .refine((v) => Boolean(v.brandId) || Boolean(v.newBrandName), {
    message: 'Select an existing brand or provide a new brand name',
  });

export const reviewBrandAffiliationSchema = z
  .object({
    status: z.enum(['verified', 'rejected', 'revoked']),
    reason: z.string().trim().min(10, 'Reason must be at least 10 characters').max(500),
  })
  .strict();

export const submitVerificationSchema = z
  .object({
    claimedOwnershipType: z.enum(['locally_owned', 'company_owned']),
    claimedBrandId: z.string().uuid().nullable().optional(),
    claimedAffiliationType: z.enum(['independent', 'local_brand', 'franchise', 'licensed', 'corporate_owned']),
    requestedBadgeType: z.enum([
      'verified_independent_gym',
      'verified_branded_gym',
      'verified_franchise_location',
      'verified_corporate_location',
    ]),
    businessLegalName: z.string().trim().min(2).max(160),
    businessAddress: z.string().trim().min(5).max(400),
    evidenceSummary: z.string().trim().min(10).max(1000),
    evidenceFileIds: z.array(z.string().uuid()).max(10).default([]),
  })
  .strict();

export const decideVerificationSchema = z
  .object({
    status: z.enum(['info_required', 'verified', 'rejected', 'suspended', 'revoked']),
    badgeType: z
      .enum([
        'verified_independent_gym',
        'verified_branded_gym',
        'verified_franchise_location',
        'verified_corporate_location',
      ])
      .optional(),
    verifyAffiliation: z.boolean().default(true),
    reviewerNotes: z.string().trim().max(1000).nullable().optional(),
    reason: z.string().trim().min(10, 'Decision reason must be at least 10 characters').max(500),
  })
  .strict();

export const transferBranchMembersSchema = z
  .object({
    targetBranchId: z.string().uuid(),
    memberIds: z.array(z.string().uuid()).max(200).optional(),
    reason: z.string().trim().min(10, 'Transfer reason must be at least 10 characters').max(500),
  })
  .strict();

export const publicGymDirectoryQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  city: z.string().trim().max(80).optional(),
  verifiedOnly: z.coerce.boolean().default(false),
});
