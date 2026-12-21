export const moduleMeta = { name: 'subscriptions', phase: 'M5' } as const;
export { subscriptionRoutes, adminSubscriptionsRoutes } from './subscriptions.routes.js';
export {
  assertBranchQuota,
  assertStaffQuota,
  assertMemberQuota,
  assertStorageQuota,
  assertFeatureEntitlement,
  getOrgSubscriptionAndEntitlements,
} from './subscriptions.service.js';
