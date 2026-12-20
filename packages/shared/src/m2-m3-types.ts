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

export interface HelpGuideDto {
  id: string;
  kind: 'tutorial' | 'recommendation' | 'operational_alert';
  title: string;
  summary: string;
  steps?: string[];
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
  recentPlatformAudits: AuditLogDto[];
  runtime: {
    env: string;
    brandName: string;
    storageDriver: string;
    smsDriver: string;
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
export type GymRankCategory = 'visits' | 'unique_members' | 'engagement';

export interface GymRankEntryDto {
  rank: number;
  organizationId: string;
  name: string;
  slug: string;
  branding: OrganizationBrandingDto;
  logoUrl: string | null;
  verified: boolean;
  uniqueVisitors: number;
  validVisits: number;
  activeMemberships: number;
  engagementPct: number;
  isCurrentOrg: boolean;
}

export interface GymRankLeaderboardDto {
  period: GymRankPeriod;
  category: GymRankCategory;
  since: string;
  totalParticipatingGyms: number;
  currentOrgEntry: GymRankEntryDto | null;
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
