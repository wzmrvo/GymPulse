export const moduleMeta = { name: 'organizations', phase: 'M1' } as const;
export { organizationsRoutes } from './organizations.routes.js';
export { relationshipsRoutes } from './relationships.routes.js';
export {
  publicGymsRoutes,
  verificationRoutes,
  adminBrandsVerificationRoutes,
} from './verification.routes.js';
