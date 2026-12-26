import { describe, expect, it } from 'vitest';
import { ConsoleSmsProvider, isWithinQuietHoursManila, MockSmsProvider, SemaphoreSmsProvider } from '../../src/providers/sms.js';

describe('v5 Phase 3 — SMS Providers & Quiet Hours (Unit)', () => {
  it('enforces default Asia/Manila quiet hours (21:00–07:00)', () => {
    // UTC = Manila - 8h
    expect(isWithinQuietHoursManila(new Date('2026-12-26T12:59:00Z'))).toBe(false); // 20:59 Manila
    expect(isWithinQuietHoursManila(new Date('2026-12-26T13:00:00Z'))).toBe(true);  // 21:00 Manila
    expect(isWithinQuietHoursManila(new Date('2026-12-26T22:59:00Z'))).toBe(true);  // 06:59 Manila
    expect(isWithinQuietHoursManila(new Date('2026-12-26T23:00:00Z'))).toBe(false); // 07:00 Manila
  });

  it('marks Mock and Console providers as simulated and blocks Semaphore without credentials', async () => {
    const mock = new MockSmsProvider();
    const consoleP = new ConsoleSmsProvider();
    const sem = new SemaphoreSmsProvider({ enabled: false });

    const r1 = await mock.send({ organizationId: 'o1', toE164: '+639171234567', body: 'hi', idempotencyKey: 'k1' });
    const r2 = await consoleP.send({ organizationId: 'o1', toE164: '+639171234567', body: 'hi', idempotencyKey: 'k2' });
    const r3 = await sem.send({ organizationId: 'o1', toE164: '+639171234567', body: 'hi', idempotencyKey: 'k3' });

    expect(r1.isSimulated).toBe(true);
    expect(r2.isSimulated).toBe(true);
    expect(r3.isSimulated).toBe(false);
    expect(r3.status).toBe('failed');
    expect(r3.errorCode).toBe('SEMAPHORE_NOT_CONFIGURED');
  });
});
