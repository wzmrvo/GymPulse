export const moduleMeta = { name: 'administration', phase: 'M1' } as const;
export { writeAuditEvent } from './audit.service.js';
export {
  getAdminPermissions,
  requireAdminPermission,
  verifyAdminReauth,
} from './admin-rbac.service.js';
export {
  getConfig,
  invalidateConfigCache,
  maintenanceGuard,
} from './config-engine.service.js';
export { authRoutes } from './auth.routes.js';
export { staffRoutes } from './staff.routes.js';
export { auditRoutes } from './audit.routes.js';
export { adminRoutes, supportRoutes } from './admin.routes.js';
export { controlPlaneRoutes } from './control-plane.routes.js';
export { accessProfilesRoutes } from './access-profiles.routes.js';
export { dataGovernanceRoutes, adminCostRoutes, adminPlatformMonitorRoutes } from './governance.routes.js';
