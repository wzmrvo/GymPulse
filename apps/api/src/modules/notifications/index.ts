export const moduleMeta = { name: 'notifications', phase: 'M3' } as const;
export { notificationsRoutes } from './notifications.routes.js';
export {
  enqueueMemberNotificationInTx,
  smsWebhookRoutes,
  v5NotificationRoutes,
} from './v5-notifications.routes.js';
