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
