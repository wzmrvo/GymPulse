export const moduleMeta = { name: 'subscriptions', phase: 'M5' } as const;
export { publicPlansRoutes, subscriptionRoutes, adminSubscriptionsRoutes } from './subscriptions.routes.js';
export {
  assertBranchQuota,
  assertStaffQuota,
  assertMemberQuota,
  assertStorageQuota,
  assertFeatureEntitlement,
  getOrgSubscriptionAndEntitlements,
  recordSubscriptionHistory,
} from './subscriptions.service.js';
export {
  debitSmsCreditsAtomic,
  ensureMonthlySmsGrant,
  getSmsCreditBalance,
  grantSmsPackCredits,
  refundSmsCreditsAtomic,
} from './sms-credits.service.js';
export {
  dismissBillingNudge,
  evaluateBillingNudges,
} from './billing-nudges.service.js';
