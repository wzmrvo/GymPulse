export const moduleMeta = { name: 'finance', phase: 'M3' } as const;
export { financeRoutes, calculateFinanceSummary, getTodayFinanceMetrics } from './finance.routes.js';
export { v5FinanceRoutes, paymentWebhookRoutes } from './v5-finance.routes.js';
