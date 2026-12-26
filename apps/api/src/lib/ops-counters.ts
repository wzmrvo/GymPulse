export type OpsCounterKey =
  | 'payment_webhook_failures'
  | 'sms_send_failures'
  | 'sms_webhook_failures'
  | 'notification_queue_failures';

interface CounterState {
  count: number;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
}

const counters: Record<OpsCounterKey, CounterState> = {
  payment_webhook_failures: { count: 0, lastErrorAt: null, lastErrorCode: null },
  sms_send_failures: { count: 0, lastErrorAt: null, lastErrorCode: null },
  sms_webhook_failures: { count: 0, lastErrorAt: null, lastErrorCode: null },
  notification_queue_failures: { count: 0, lastErrorAt: null, lastErrorCode: null },
};

export function recordOpsFailure(key: OpsCounterKey, errorCode: string): void {
  const entry = counters[key];
  entry.count += 1;
  entry.lastErrorAt = new Date().toISOString();
  entry.lastErrorCode = errorCode.slice(0, 80);
}

export function getOpsFailureCounters(): Record<OpsCounterKey, CounterState> {
  return {
    payment_webhook_failures: { ...counters.payment_webhook_failures },
    sms_send_failures: { ...counters.sms_send_failures },
    sms_webhook_failures: { ...counters.sms_webhook_failures },
    notification_queue_failures: { ...counters.notification_queue_failures },
  };
}
