import type { AuditLogDto, OrganizationBrandingDto, RecordStatus } from './types.js';

export type QrTokenStatus = 'active' | 'revoked' | 'expired';
export type PlanDurationType = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annual' | 'custom';
export type BranchAccessScope = 'single' | 'selected' | 'all';
export type MembershipStatus = 'pending' | 'active' | 'frozen' | 'grace' | 'expired' | 'cancelled';
export type FreezeStatus = 'scheduled' | 'active' | 'ended' | 'cancelled';
export type AttendanceStatus = 'checked_in' | 'checked_out' | 'unfinished' | 'cancelled';
export type SyncStatus = 'accepted' | 'rejected' | 'needs_review';
export type PaymentMethod = 'cash' | 'gcash' | 'bank_transfer' | 'other_manual';
export type PaymentPurpose = 'membership' | 'walk_in' | 'freeze_fee' | 'other';
export type PaymentStatus = 'pending' | 'confirmed' | 'voided';
export type NotificationStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'retrying' | 'suppressed' | 'cancelled';

export interface MemberDto {
  id: string;
  organizationId: string;
  homeBranchId: string;
  gymId: string;
  fullName: string;
  phoneMasked: string | null;
  hasPhone: boolean;
  photoFileId: string | null;
  smsConsent: boolean;
  smsConsentAt: string | null;
  smsConsentSource: string | null;
  smsOptedOutAt: string | null;
  registeredAt: string;
  notes: string | null;
  status: RecordStatus;
  hasActiveQr: boolean;
  activeMembershipStatus: MembershipStatus | null;
  activeMembershipEndDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DuplicateMemberWarning {
  id: string;
  gymId: string;
  fullName: string;
  homeBranchId: string;
  status: RecordStatus;
}

export interface QrTokenIssuedDto {
  tokenId: string;
  memberId: string;
  rawToken: string; // Returned ONCE at issue/regenerate; stored hashed ONLY (R15).
  status: QrTokenStatus;
  issuedAt: string;
}

export interface MembershipPlanDto {
  id: string;
  organizationId: string;
  name: string;
  durationType: PlanDurationType;
  durationDays: number | null;
  priceCentavos: number;
  currencyCode: string;
  graceDays: number;
  branchAccessScope: BranchAccessScope;
  branchIds: string[];
  freezeAllowed: boolean;
  status: RecordStatus;
  createdAt: string;
}

export interface MemberMembershipDto {
  id: string;
  organizationId: string;
  branchId: string;
  memberId: string;
  planId: string;
  planName: string;
  branchAccessScope: BranchAccessScope;
  allowedBranchIds: string[];
  startDate: string;
  originalEndDate: string;
  currentEndDate: string;
  graceEndDate: string;
  totalFrozenDays: number;
  status: MembershipStatus;
  activeFreezeId: string | null;
  createdAt: string;
}

export interface MembershipFreezeDto {
  id: string;
  organizationId: string;
  branchId: string;
  memberMembershipId: string;
  startDate: string;
  plannedEndDate: string;
  actualEndDate: string | null;
  actualFrozenDays: number | null;
  oldExpiryDate: string;
  newExpiryDate: string | null;
  isBackdated: boolean;
  reason: string;
  status: FreezeStatus;
  approvedBy: string;
  endedBy: string | null;
  createdAt: string;
}

export interface AttendanceSessionDto {
  id: string;
  organizationId: string;
  branchId: string;
  memberId: string;
  memberName: string;
  memberGymId: string;
  memberMembershipId: string | null;
  entryMethod: 'qr' | 'manual_gym_id' | 'walk_in';
  status: AttendanceStatus;
  isTestRecord: boolean;
  checkInAt: string;
  checkOutAt: string | null;
  deviceCapturedAt: string | null;
  serverReceivedAt: string;
  isOffline: boolean;
  clockDriftSeconds: number | null;
  idempotencyKey: string;
  syncStatus: SyncStatus;
  syncReasonCode: string | null;
  durationMinutes: number | null;
  createdAt: string;
}

export interface OfflineSyncItemResult {
  idempotencyKey: string;
  disposition: SyncStatus;
  reasonCode: string | null;
  sessionId: string | null;
  replayed: boolean;
}

export interface MemberPaymentDto {
  id: string;
  organizationId: string;
  branchId: string;
  memberId: string | null;
  memberName: string | null;
  memberGymId: string | null;
  memberMembershipId: string | null;
  purpose: PaymentPurpose;
  paymentMethod: PaymentMethod;
  externalReference: string | null;
  amountCentavos: number;
  refundedCentavos: number;
  currencyCode: string;
  status: PaymentStatus;
  receiptNumber: string | null;
  notes: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface MemberRefundDto {
  id: string;
  organizationId: string;
  branchId: string;
  originalPaymentId: string;
  amountCentavos: number;
  currencyCode: string;
  reason: string;
  approvedByUserId: string;
  refundedAt: string;
}

export interface OperatingExpenseDto {
  id: string;
  organizationId: string;
  branchId: string;
  category: string;
  description: string;
  amountCentavos: number;
  currencyCode: string;
  expenseDate: string;
  createdAt: string;
}

export interface FinanceSummaryDto {
  currencyCode: string;
  grossRevenueCentavos: number;
  refundsCentavos: number;
  netRevenueCentavos: number;
  operatingExpensesCentavos: number;
  adjustmentsCentavos: number;
  operatingProfitCentavos: number;
  paymentCount: number;
  refundCount: number;
  expenseCount: number;
}

export interface PaymentReceiptDto {
  disclaimer: string;
  receiptNumber: string;
  organizationName: string;
  organizationAddress: string | null;
  branchName: string;
  memberName: string | null;
  memberGymId: string | null;
  purpose: PaymentPurpose;
  paymentMethod: PaymentMethod;
  externalReference: string | null;
  amountCentavos: number;
  currencyCode: string;
  paidAt: string;
  notes: string | null;
}

export interface NotificationLogDto {
  id: string;
  organizationId: string;
  branchId: string | null;
  memberId: string;
  memberMembershipId: string | null;
  channel: 'sms';
  templateKey: string;
  scheduleStepKey: string;
  phoneMasked: string;
  providerName: string;
  providerMsgId: string | null;
  status: NotificationStatus;
  attempts: number;
  errorCode: string | null;
  suppressedReason: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface DashboardSummaryDto {
  currencyCode: string;
  activeMembers: number;
  expiringIn7Days: number;
  todayUniqueVisitors: number;
  todayTotalSessions: number;
  pendingOfflineReviews: number;
  unfinishedSessions: number;
  todayFinance: FinanceSummaryDto;
  onboarding: {
    profileComplete: boolean;
    hasPlan: boolean;
    hasPaymentMethod: boolean;
    hasFirstMember: boolean;
    hasFirstQr: boolean;
    hasFirstCheckIn: boolean;
    hasFirstPayment: boolean;
  };
}

export type HelpGuideKind =
  | 'tutorial'
  | 'recommendation'
  | 'operational_alert'
  | 'faq'
  | 'troubleshooting';

export interface HelpGuideDto {
  id: string;
  slug?: string;
  kind: HelpGuideKind;
  moduleKey?: string;
  title: string;
  summary: string;
  steps?: string[];
  videoPlaceholderLabel?: string | null;
  sortOrder?: number;
  isPublished?: boolean;
  appVersion: string;
}

export interface AdminOverviewDto {
  orgCounts: {
    total: number;
    active: number;
    suspended: number;
    archived: number;
  };
  branchCount: number;
  staffCount: number;
  totalMembersAggregate: number;
  todayPlatformSessions: number;
  totalFilesCount: number;
  totalStorageBytes: number;
  subscriptionCounts: {
    active: number;
    trialing: number;
    graceOrPastDue: number;
    expiredOrCancelled: number;
  };
  openSupportTickets: number;
  pendingDeletionRequests: number;
  recentPlatformAudits: AuditLogDto[];
  runtime: {
    env: string;
    brandName: string;
    storageDriver: string;
    smsDriver: string;
    emailDriver: string;
    paymentDriver: string;
    jobRunner: string;
  };
}

export interface AdminOrganizationRowDto {
  id: string;
  name: string;
  slug: string;
  ownerDisplayName: string;
  status: RecordStatus;
  defaultTimezone: string;
  currencyCode: string;
  branchCount: number;
  staffCount: number;
  featureFlags: Record<string, boolean>;
  gymrankOptIn: boolean;
  gymrankVerified: boolean;
  gymrankDisqualified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminStorageOrgRowDto {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  fileCount: number;
  totalBytes: number;
}

export interface AdminSystemStatusDto {
  dbConnected: boolean;
  checkedAt: string;
  rlsTablesChecked: number;
  rlsCompliantCount: number;
  rlsTables: Array<{
    tableName: string;
    rlsEnabled: boolean;
    forceRls: boolean;
    policyCount: number;
  }>;
  storageDriver: string;
  smsDriver: string;
  latestBackup: {
    filename: string;
    createdAt: string;
    sizeBytes: number | null;
    tableCount: number | null;
  } | null;
}

export interface MemberProfileDto {
  member: MemberDto;
  memberships: MemberMembershipDto[];
  recentAttendance: AttendanceSessionDto[];
  recentPayments: MemberPaymentDto[];
  changeHistory: AuditLogDto[];
}

export type GymRankPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type GymRankCategory = 'visits' | 'unique_members' | 'engagement' | 'consistency';

export interface GymRankConfigDto {
  configKey: string;
  weights: {
    visits: number;
    unique_members: number;
    engagement: number;
    consistency: number;
  };
  minValidVisits: number;
  minActiveMembers: number;
  tieBreakerOrder: string[];
  requireVerifiedOnly: boolean;
  isProposedDefault: boolean;
  updatedAt: string;
}

export interface GymRankEntryDto {
  rank: number;
  organizationId: string;
  name: string;
  slug: string;
  branding: OrganizationBrandingDto;
  logoUrl: string | null;
  verified: boolean;
  planCode?: string | null;
  planName?: string | null;
  badgeColor?: string | null;
  uniqueVisitors: number;
  validVisits: number;
  activeMemberships: number;
  engagementPct: number;
  consistencyPct: number;
  compositeScore: number;
  isCurrentOrg: boolean;
}

export interface GymRankLeaderboardDto {
  period: GymRankPeriod;
  category: GymRankCategory;
  since: string;
  totalParticipatingGyms: number;
  currentOrgEntry: GymRankEntryDto | null;
  config?: GymRankConfigDto;
  entries: GymRankEntryDto[];
}

export interface KioskPlanOptionDto {
  id: string;
  name: string;
  durationType: PlanDurationType;
  durationDays: number | null;
  priceCentavos: number;
  currencyCode: string;
  graceDays: number;
  branchAccessScope: BranchAccessScope;
}

export interface KioskBranchInfoDto {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  currencyCode: string;
  walkInRateCentavos: number | null;
  paymentMethods: PaymentMethod[];
  branding: OrganizationBrandingDto;
  logoUrl: string | null;
  plans: KioskPlanOptionDto[];
}

export interface KioskCheckInResultDto {
  gymId: string;
  firstName: string;
  branchName: string;
  planLabel: string;
  checkInAt: string;
  paymentPending: boolean;
  paymentDueCentavos: number | null;
  currencyCode: string;
}

export interface KioskCheckOutResultDto {
  gymId: string;
  firstName: string;
  branchName: string;
  checkInAt: string;
  checkOutAt: string;
  durationMinutes: number | null;
}

// ============================================================================
// M5 — Relationships, Analytics, Subscriptions, Storage/Deletion, Support
// ============================================================================

export type RelationshipType =
  | 'brand_affiliation'
  | 'franchise'
  | 'company_owned'
  | 'independent_franchise'
  | 'management'
  | 'reporting';

export type ReportingScope =
  | 'attendance_aggregate'
  | 'member_counts'
  | 'finance_summary'
  | 'kpis';

export interface OrganizationRelationshipDto {
  id: string;
  parentOrgId: string;
  parentOrgName: string;
  parentOrgSlug: string;
  childOrgId: string;
  childOrgName: string;
  childOrgSlug: string;
  relationshipType: RelationshipType;
  status: 'pending' | 'active' | 'revoked';
  direction: 'parent' | 'child';
  notes: string | null;
  permissionStatus: 'active' | 'revoked' | null;
  allowedScopes: ReportingScope[];
  approvedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ParentChildAggregateReportDto {
  relationshipId: string;
  childOrgId: string;
  childOrgName: string;
  fromDate: string;
  toDate: string;
  currencyCode: string;
  allowedScopes: ReportingScope[];
  activeMembers: number | null;
  uniqueVisitors: number | null;
  validVisits: number | null;
  grossRevenueCentavos: number | null;
  refundsCentavos: number | null;
  netRevenueCentavos: number | null;
  operatingExpensesCentavos: number | null;
  operatingProfitCentavos: number | null;
}

export type AnalyticsPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface BusinessAnalyticsDto {
  period: AnalyticsPeriod;
  fromDate: string;
  toDate: string;
  currencyCode: string;
  members: {
    totalRegistered: number;
    newInPeriod: number;
    active: number;
    expired: number;
    inactive: number;
    renewalsInPeriod: number;
    retentionPct: number;
  };
  attendance: {
    uniqueVisitors: number;
    totalSessions: number;
    avgDailyVisitors: number;
    peakDayOfWeek: string | null;
    peakHour: number | null;
    consistencyPct: number;
    byBranch: Array<{
      branchId: string;
      branchName: string;
      uniqueVisitors: number;
      totalSessions: number;
    }>;
  };
  finance: FinanceSummaryDto & {
    outstandingPendingCentavos: number;
    outstandingPendingCount: number;
    revenuePerActiveMemberCentavos: number;
    byBranch: Array<{
      branchId: string;
      branchName: string;
      grossRevenueCentavos: number;
      refundsCentavos: number;
      netRevenueCentavos: number;
      operatingExpensesCentavos: number;
      operatingProfitCentavos: number;
    }>;
  };
  packagePopularity: Array<{
    planId: string;
    planName: string;
    durationType: PlanDurationType;
    activeCount: number;
    totalAssigned: number;
  }>;
  alerts: OperationalAlertDto[];
  insightsLevel?: 'solo_value' | 'basic' | 'advanced';
  valueReport?: {
    renewalsRecoveredThisMonth: number;
    recoveredRevenueCentavos: number;
  };
}

export interface FinancePeriodReportDto {
  period: 'daily' | 'monthly' | 'yearly';
  fromDate: string;
  toDate: string;
  currencyCode: string;
  summary: FinanceSummaryDto;
  outstandingPendingCentavos: number;
  outstandingPendingCount: number;
  byBranch: Array<{
    branchId: string;
    branchName: string;
    grossRevenueCentavos: number;
    refundsCentavos: number;
    netRevenueCentavos: number;
    operatingExpensesCentavos: number;
    operatingProfitCentavos: number;
  }>;
}

export type SubscriptionStatus =
  | 'preview'
  | 'pending_payment'
  | 'trialing'
  | 'active'
  | 'grace'
  | 'past_due'
  | 'read_only'
  | 'suspended'
  | 'expired'
  | 'cancelled';

export interface SubscriptionPlanDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPriceCentavos: number | null;
  annualPriceCentavos: number | null;
  currencyCode: string;
  includedBranches: number;
  maxBranches: number | null;
  maxStaff: number | null;
  maxStorageMb: number | null;
  maxMembers: number | null;
  additionalBranchPriceCentavos: number | null;
  additionalBranchAnnualCentavos: number | null;
  analyticsTier: string;
  supportLevel: string;
  supportSlaLabel: string | null;
  smsMonthlyAllowance: number | null;
  maxCustomRoles: number | null;
  maxActivePromoCodes: number | null;
  maxWinbackAutomations: number | null;
  auditLogRetentionDays: number | null;
  extraBranchTiers?: Array<{ fromBranch: number; toBranch: number | null; monthlyCentavos: number }>;
  perExtraBranch?: { seats: number; storageBytes: number; smsCredits: number };
  includedStorageBytes?: number | null;
  reportHistoryMonths?: number | null;
  profileLimit?: number | null;
  annualMonthsFree?: number;
  priceVersion?: number;
  badgeLabel: string | null;
  badgeColor: string | null;
  badgePublicVisible: boolean;
  displayOrder: number;
  isPrimaryTier: boolean;
  pricingStatus: 'provisional' | 'approved';
  grandfatherExisting: boolean;
  entitlements: Record<string, boolean>;
  trialDays: number;
  isProposedDefault: boolean;
  status: RecordStatus;
  updatedAt: string;
}

export interface SubscriptionBillingRecordDto {
  id: string;
  organizationId: string;
  subscriptionId: string;
  recordType: 'invoice' | 'payment' | 'credit' | 'failed_payment' | 'adjustment';
  amountCentavos: number;
  currencyCode: string;
  status: 'pending' | 'paid' | 'failed' | 'voided';
  providerName: string;
  externalRef: string | null;
  notes: string | null;
  recordedAt: string;
}

export interface QuotaUsageDto {
  branches: { used: number; limit: number | null };
  staff: { used: number; limit: number | null };
  members: { used: number; limit: number | null; softCapPct?: number };
  storageMb: { used: number; limit: number | null };
  storageBytes?: { used: number; limit: number | null; graceLimitBytes: number | null; usedGb: number; limitGb: number | null };
  smsCredits?: { balance: number; monthlyAllowance: number; trialCap: number | null };
  storageAlertLevel: 'ok' | 'warning' | 'critical';
  memberAlertLevel?: 'ok' | 'warning' | 'grace' | 'over';
}

export interface BillingNudgeDto {
  id?: string;
  nudgeKey: string;
  triggerType: string;
  savingsCentavos: number;
  paidSoFarCentavos: number;
  message: string;
}

export interface StaffAccessProfileDto {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  description: string | null;
  isLocked: boolean;
  isSystem: boolean;
  permissions: Record<string, { view?: boolean; create?: boolean; edit?: boolean; delete?: boolean; export?: boolean }>;
  hiddenFields: string[];
  branchScope: 'all' | 'assigned';
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionHistoryDto {
  id: string;
  eventType: string;
  fromPlanCode: string | null;
  toPlanCode: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  billingPeriod: string | null;
  branchCount: number | null;
  pricingSnapshot: Record<string, unknown>;
  reason: string | null;
  createdAt: string;
}

export interface OrganizationSubscriptionDto {
  id: string;
  organizationId: string;
  organizationName?: string;
  plan: SubscriptionPlanDto;
  status: SubscriptionStatus;
  billingPeriod: 'monthly' | 'annual';
  selectedBranchCount: number;
  pricingSnapshot: Record<string, unknown>;
  priceLockedUntil: string | null;
  activatedAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  autoRenew: boolean;
  overrideQuotas: Record<string, number | null>;
  overrideEntitlements: Record<string, boolean>;
  effectiveEntitlements: Record<string, boolean>;
  usage: QuotaUsageDto;
  billingRecords: SubscriptionBillingRecordDto[];
  history?: SubscriptionHistoryDto[];
  priceVersion?: number;
  reverseTrialActive?: boolean;
  annualSavedCentavos?: number;
  updatedAt: string;
}

export interface StorageBreakdownRowDto {
  organizationId: string;
  organizationName: string;
  branchId: string | null;
  branchName: string | null;
  entityType: string;
  fileCount: number;
  totalBytes: number;
  reclaimableSafeTempBytes: number;
}

export type DeletionTargetType =
  | 'safe_temp_files'
  | 'orphaned_files'
  | 'expired_exports'
  | 'protected_ledger_blocked';

export interface DeletionRequestDto {
  id: string;
  organizationId: string | null;
  organizationName: string | null;
  targetType: DeletionTargetType;
  dataCategory: string;
  status: 'identified' | 'analyzed' | 'approved' | 'executed' | 'rejected' | 'blocked_retention';
  candidateCount: number;
  reclaimableBytes: number;
  retentionCheck: Record<string, unknown>;
  impactAssessment: Record<string, unknown>;
  verification: Record<string, unknown> | null;
  jobId: string | null;
  reason: string;
  requestedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  executedBy: string | null;
  executedAt: string | null;
  createdAt: string;
}

export interface SupportTicketDto {
  id: string;
  organizationId: string;
  organizationName?: string;
  branchId: string | null;
  createdByUserId: string;
  subject: string;
  category: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  description: string;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// M6 — Super Admin Control Plane DTOs
// ============================================================================

export interface PlatformConfigDto {
  configKey: string;
  category: string;
  description: string | null;
  value: Record<string, unknown>;
  version: number;
  effectiveFrom: string;
  isProposedDefault: boolean;
  updatedBy: string | null;
  updatedAt: string;
}

export interface PlatformConfigVersionDto {
  id: string;
  configKey: string;
  version: number;
  value: Record<string, unknown>;
  effectiveFrom: string;
  reason: string;
  changedBy: string | null;
  createdAt: string;
}

export interface AdminRoleDto {
  code: string;
  name: string;
  description: string | null;
  permissions: string[];
  isSystem: boolean;
}

export interface AdminUserRoleDto {
  userId: string;
  email: string;
  fullName: string;
  roles: string[];
  effectivePermissions: string[];
}

export interface SubscriptionAddonDto {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  addonType: 'extra_branch' | 'extra_storage_mb' | 'extra_staff' | 'sms_credits' | 'integration' | 'support';
  unitQuantity: number;
  monthlyPriceCentavos: number | null;
  currencyCode: string;
  billingFrequency?: 'monthly' | 'one_time' | 'usage';
  eligiblePlanCodes?: string[];
  annualDiscountEligible?: boolean;
  isProposedDefault: boolean;
  status: RecordStatus;
}

export interface SubscriptionDiscountDto {
  id: string;
  code: string;
  name: string;
  discountType: 'percent' | 'fixed_centavos';
  valueAmount: number;
  maxRedemptions: number | null;
  redemptionCount: number;
  validFrom: string | null;
  validUntil: string | null;
  status: RecordStatus;
}

export interface LegalHoldDto {
  id: string;
  organizationId: string;
  organizationName?: string;
  scope: string;
  reason: string;
  status: 'active' | 'released';
  placedBy: string | null;
  releasedBy: string | null;
  releasedAt: string | null;
  createdAt: string;
}

export interface StorageHealthDto {
  databaseSizeBytes: number;
  objectStorageBytes: number;
  backupStorageBytes: number;
  reclaimableSafeTempBytes: number;
  thresholds: {
    warningPct: number;
    criticalPct: number;
    blockUploadsOnCritical: boolean;
    tempFileRetentionDays: number;
  };
  orgUsage: Array<{
    organizationId: string;
    organizationName: string;
    usedBytes: number;
    limitMb: number | null;
    usagePct: number | null;
    alertLevel: 'ok' | 'warning' | 'critical';
  }>;
}

export interface BackupRecordDto {
  id: string;
  backupType: 'database' | 'object_storage_policy';
  status: 'pending' | 'completed' | 'verified' | 'failed';
  artifactRef: string;
  sizeBytes: number;
  checksumSha256: string;
  tableCount: number;
  protectedFromCleanup: boolean;
  metadata: Record<string, unknown>;
  createdBy: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface RestoreOperationDto {
  id: string;
  backupId: string;
  targetScope: string;
  mode: 'dry_run_test' | 'planned_restore';
  status: 'requested' | 'approved' | 'completed' | 'rejected';
  recoveryPlan: string;
  verification: Record<string, unknown> | null;
  requestedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  executedAt: string | null;
  createdAt: string;
}

export interface IntegrationConfigDto {
  providerKey: string;
  category: 'database' | 'storage' | 'email' | 'sms' | 'payment' | 'monitoring' | 'jobs';
  displayName: string;
  driverName: string;
  status: 'configured' | 'connected' | 'operational' | 'degraded' | 'disconnected' | 'not_implemented';
  isMockAdapter: boolean;
  settings: Record<string, unknown>;
  lastCheckedAt: string | null;
  updatedAt: string;
}

export interface PlatformJobDto {
  id: string;
  jobName: string;
  idempotencyKey: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed';
  attempts: number;
  maxAttempts: number;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  lastError: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface PlatformAnalyticsDto {
  saas: {
    mrrCentavos: number;
    arrCentavos: number;
    activeOrganizations: number;
    totalOrganizations: number;
    activeSubscriptions: number;
    trialingSubscriptions: number;
    churnedSubscriptions: number;
    failedBillingRecords: number;
    tierAdoption: Array<{ planCode: string; planName: string; orgCount: number }>;
  };
  operations: {
    databaseSizeBytes: number;
    objectStorageBytes: number;
    backupStorageBytes: number;
    totalJobs: number;
    completedJobs: number;
    failedJobs: number;
  };
  usage: {
    activeOrgs30d: number;
    totalBranches: number;
    totalMembersAggregate: number;
    attendanceSessions30d: number;
  };
}

export interface GymRankDisputeDto {
  id: string;
  organizationId: string;
  organizationName?: string;
  period: string;
  reason: string;
  status: 'open' | 'under_review' | 'resolved' | 'dismissed';
  resolutionNote: string | null;
  createdBy: string | null;
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// M7 — Unified Brands, Public Gym Profiles, Verification & Insights Alerts
// ============================================================================

export interface BrandDto {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  websiteUrl: string | null;
  brandScope: 'independent' | 'local' | 'national' | 'international';
  verifiedOwnerOrgId: string | null;
  isVerifiedBrand: boolean;
  status: RecordStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BrandAffiliationDto {
  id: string;
  organizationId: string;
  organizationName?: string;
  brandId: string;
  brandName: string;
  brandScope: 'independent' | 'local' | 'national' | 'international';
  isVerifiedBrand: boolean;
  affiliationType: 'independent' | 'local_brand' | 'franchise' | 'licensed' | 'corporate_owned';
  status: 'claimed' | 'pending_review' | 'verified' | 'rejected' | 'revoked';
  evidenceNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationApplicationDto {
  id: string;
  organizationId: string;
  organizationName?: string;
  claimedOwnershipType: 'locally_owned' | 'company_owned';
  claimedBrandId: string | null;
  claimedBrandName?: string | null;
  claimedAffiliationType: 'independent' | 'local_brand' | 'franchise' | 'licensed' | 'corporate_owned';
  requestedBadgeType:
    | 'verified_independent_gym'
    | 'verified_branded_gym'
    | 'verified_franchise_location'
    | 'verified_corporate_location';
  businessLegalName: string;
  businessAddress: string;
  evidenceSummary: string;
  evidenceFileIds: string[];
  status: 'pending_review' | 'info_required' | 'verified' | 'rejected' | 'suspended' | 'revoked';
  reviewerUserId: string | null;
  reviewerNotes: string | null;
  decisionReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicGymSummaryDto {
  organizationId: string;
  name: string;
  slug: string;
  ownershipType: 'locally_owned' | 'company_owned';
  branding: OrganizationBrandingDto;
  profile: Record<string, unknown>;
  logoUrl: string | null;
  verificationStatus:
    | 'unverified'
    | 'pending_review'
    | 'info_required'
    | 'verified'
    | 'rejected'
    | 'suspended'
    | 'revoked';
  verificationBadgeType:
    | 'verified_independent_gym'
    | 'verified_branded_gym'
    | 'verified_franchise_location'
    | 'verified_corporate_location'
    | null;
  brandName: string | null;
  brandAffiliationType: string | null;
  brandVerified: boolean;
  activeBranchCount: number;
}

export interface PublicGymProfileDto {
  organizationId: string;
  name: string;
  slug: string;
  ownershipType: 'locally_owned' | 'company_owned';
  currencyCode: string;
  addressText: string | null;
  branding: OrganizationBrandingDto;
  profile: Record<string, unknown>;
  logoUrl: string | null;
  verificationStatus:
    | 'unverified'
    | 'pending_review'
    | 'info_required'
    | 'verified'
    | 'rejected'
    | 'suspended'
    | 'revoked';
  verificationBadgeType:
    | 'verified_independent_gym'
    | 'verified_branded_gym'
    | 'verified_franchise_location'
    | 'verified_corporate_location'
    | null;
  verificationDisclaimer: string | null;
  brand: {
    name: string;
    scope: string;
    websiteUrl: string | null;
    affiliationType: string;
    status: string;
    isVerifiedBrand: boolean;
  } | null;
  branches: Array<{
    id: string;
    name: string;
    code: string;
    addressText: string | null;
    contactPhone: string | null;
    operatingHours: Record<string, unknown>;
    isMain: boolean;
  }>;
  publicPlans: Array<{
    name: string;
    durationType: PlanDurationType;
    durationDays: number | null;
    priceCentavos: number;
    currencyCode: string;
    branchAccessScope: BranchAccessScope;
  }> | null;
}

export interface OperationalAlertDto {
  id: string;
  severity: 'info' | 'warning' | 'alert';
  title: string;
  description: string;
  actionPath: string;
  actionLabel: string;
}
