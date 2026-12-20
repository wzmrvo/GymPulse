export const moduleMeta = { name: 'administration', phase: 'M1' } as const;
export { writeAuditEvent } from './audit.service.js';
export { authRoutes } from './auth.routes.js';
export { staffRoutes } from './staff.routes.js';
export { auditRoutes } from './audit.routes.js';
export { adminRoutes } from './admin.routes.js';
