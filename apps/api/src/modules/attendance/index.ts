export const moduleMeta = { name: 'attendance', phase: 'M2' } as const;
export { attendanceRoutes } from './attendance.routes.js';
export { accessDecisionRoutes } from './access-decision.routes.js';
export { kioskRoutes } from './kiosk.routes.js';
export { getTodayAttendanceMetrics } from './attendance.service.js';
