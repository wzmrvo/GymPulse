import { describe, expect, it } from 'vitest';
import { getManilaMonthEndExpiry, getSmsPeriodKeyManila } from '../../src/modules/subscriptions/sms-credits.service.js';

describe('SMS credit period — Asia/Manila month boundaries', () => {
  it('treats 1st of month at 00:30 Manila (= previous day 16:30 UTC) as the NEW Manila month', () => {
    const jan1EarlyManila = new Date('2026-12-31T16:30:00.000Z'); // 2027-01-01 00:30 +08:00
    expect(getSmsPeriodKeyManila(jan1EarlyManila)).toBe('2027-01');
    expect(getManilaMonthEndExpiry(jan1EarlyManila).toISOString()).toBe('2027-01-31T16:00:00.000Z'); // 2027-02-01 00:00 +08:00
  });

  it('treats last day of month at 23:30 Manila (= 15:30 UTC) as the CURRENT Manila month', () => {
    const dec31LateManila = new Date('2026-12-31T15:30:00.000Z'); // 2026-12-31 23:30 +08:00
    expect(getSmsPeriodKeyManila(dec31LateManila)).toBe('2026-12');
    expect(getManilaMonthEndExpiry(dec31LateManila).toISOString()).toBe('2026-12-31T16:00:00.000Z'); // 2027-01-01 00:00 +08:00
  });
});
