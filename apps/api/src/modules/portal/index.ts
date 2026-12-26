export const moduleMeta = { name: 'portal', phase: 'V5-P5' } as const;
export { PORTAL_SESSION_COOKIE, portalRoutes, portalStaffRoutes } from './portal.routes.js';
export { StaffIssuedCodePortalAuthProvider, type MemberPortalAuthProvider } from './portal-auth.provider.js';
