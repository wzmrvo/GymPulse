export const moduleMeta = { name: 'members', phase: 'M2' } as const;
export { membersRoutes, filesRoutes } from './members.routes.js';
export { memberImportRoutes } from './import.routes.js';
export {
  resolveMemberByQrOrGymId,
  getMemberSmsProfile,
  getMemberCountsForDashboard,
} from './members.service.js';
