export interface OfflineAttendanceEvent {
  idempotencyKey: string;
  action: 'check_in' | 'check_out';
  branchId: string;
  qrToken?: string;
  gymId?: string;
  deviceCapturedAt: string;
  label: string;
}

const STORAGE_KEY = 'gympulse_offline_attendance_queue_v1';

export function loadOfflineQueue(): OfflineAttendanceEvent[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflineAttendanceEvent[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: OfflineAttendanceEvent[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

export function enqueueOfflineEvent(
  event: Omit<OfflineAttendanceEvent, 'idempotencyKey' | 'deviceCapturedAt'>,
): OfflineAttendanceEvent[] {
  const nextItem: OfflineAttendanceEvent = {
    ...event,
    idempotencyKey: `off_${crypto.randomUUID()}`,
    deviceCapturedAt: new Date().toISOString(),
  };
  const updated = [...loadOfflineQueue(), nextItem];
  saveOfflineQueue(updated);
  return updated;
}

export function clearSyncedKeys(keys: Set<string>): OfflineAttendanceEvent[] {
  const remaining = loadOfflineQueue().filter((item) => !keys.has(item.idempotencyKey));
  saveOfflineQueue(remaining);
  return remaining;
}
