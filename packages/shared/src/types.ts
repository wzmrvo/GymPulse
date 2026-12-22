export type UserRole = 'owner' | 'branch_manager' | 'staff' | 'super_admin';
export type TenantRole = Exclude<UserRole, 'super_admin'>;
export type RecordStatus = 'active' | 'archived' | 'suspended';
export type BranchRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface StaffCapabilities {
  can_register_member?: boolean;
  can_scan?: boolean;
  can_manage_membership?: boolean;
  can_record_payment?: boolean;
  can_generate_id?: boolean;
  can_refund?: boolean;
}

export interface ApiErrorDetail {
  field?: string;
  issue: string;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
    request_id: string;
  };
}

export interface CursorPage<T> {
  data: T[];
  page: {
    next_cursor: string | null;
    has_more: boolean;
  };
}

export interface AuthSubscriptionSummary {
  planCode: string;
  planName: string;
  badgeLabel: string;
  badgeColor: string;
  status: string;
  maxBranches: number | null;
  auditLogRetentionDays: number | null;
  entitlements: Record<string, boolean>;
}

export interface AuthMeResponse {
  user: {
    id: string;
    email: string;
    fullName: string;
    isPlatformAdmin: boolean;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
    defaultTimezone: string;
    currencyCode: string;
  } | null;
  role: UserRole;
  capabilities: StaffCapabilities;
  allBranches: boolean;
  allowedBranchIds: string[];
  branchCount: number;
  subscription?: AuthSubscriptionSummary | null;
  csrfToken: string;
}

export interface OrganizationBrandingDto {
  tagline?: string | null;
  bio?: string | null;
  city?: string | null;
  accentColor?: string | null;
  amenities?: string[];
  instagramHandle?: string | null;
}

export type OwnershipType = 'locally_owned' | 'company_owned';
export type BrandScope = 'independent' | 'local' | 'national' | 'international';
export type BrandAffiliationType =
  | 'independent'
  | 'local_brand'
  | 'franchise'
  | 'licensed'
  | 'corporate_owned';
export type VerificationStatus =
  | 'unverified'
  | 'pending_review'
  | 'info_required'
  | 'verified'
  | 'rejected'
  | 'suspended'
  | 'revoked';
export type VerificationBadgeType =
  | 'verified_independent_gym'
  | 'verified_branded_gym'
  | 'verified_franchise_location'
  | 'verified_corporate_location';

export interface GymPublicProfileSettingsDto {
  description?: string | null;
  category?: string | null;
  operatingHours?: string | null;
  facilities?: string[];
  services?: string[];
  publicContact?: string | null;
  showPublicPlans?: boolean;
  publicAnnouncements?: string | null;
  coverUrl?: string | null;
}

export interface OrganizationDto {
  id: string;
  name: string;
  slug: string;
  brandId: string | null;
  ownershipType: OwnershipType;
  publicProfileEnabled: boolean;
  profile: GymPublicProfileSettingsDto;
  verificationStatus: VerificationStatus;
  verificationBadgeType: VerificationBadgeType | null;
  ownerDisplayName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  addressText: string | null;
  walkInRateCentavos: number | null;
  paymentMethods: string[];
  currencyCode: string;
  defaultTimezone: string;
  branding: OrganizationBrandingDto;
  logoFileId: string | null;
  gymrankOptIn: boolean;
  gymrankVerified: boolean;
  gymrankDisqualified: boolean;
  policyConfig: Record<string, unknown>;
  featureFlags: Record<string, unknown>;
  status: RecordStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BranchDto {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  isMain: boolean;
  addressText: string | null;
  contactPhone: string | null;
  operatingHours: Record<string, unknown>;
  timezone: string;
  kioskToken: string;
  status: RecordStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BranchRequestDto {
  id: string;
  organizationId: string;
  requestedByUserId: string;
  proposedName: string;
  proposedCode: string;
  proposedAddress: string | null;
  proposedTimezone: string;
  verificationNote: string | null;
  status: BranchRequestStatus;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdBranchId: string | null;
  createdAt: string;
}

export interface StaffDto {
  membershipId: string;
  userId: string;
  email: string;
  fullName: string;
  role: TenantRole;
  capabilities: StaffCapabilities;
  allBranches: boolean;
  branchIds: string[];
  status: RecordStatus;
  createdAt: string;
}

export interface AuditLogDto {
  id: string;
  organizationId: string | null;
  branchId: string | null;
  isPlatformEvent: boolean;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  reason: string | null;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  requestId: string | null;
  createdAt: string;
}
