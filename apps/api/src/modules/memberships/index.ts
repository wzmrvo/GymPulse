export const moduleMeta = { name: 'memberships', phase: 'M2' } as const;
export { plansRoutes, membershipsRoutes, freezesRoutes } from './memberships.routes.js';
export { subscriptionMonitoringRoutes } from './monitoring.routes.js';
export {
  evaluateMemberCheckInEligibility,
  getExpiringMembershipsForDate,
  getMembershipStatsForDashboard,
} from './memberships.service.js';
