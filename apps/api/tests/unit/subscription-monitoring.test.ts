import {
  addMonthsClamped,
  canTransitionLifecycle,
  computeExtendedEndDate,
  estimateSmsSegments,
  evaluateSmsEligibility,
  normalizePhoneNumber,
  renderSmsTemplate,
  validateTemplateVariables,
} from '@gympulse/shared';
import { describe, expect, it } from 'vitest';

describe('Member Subscription Monitoring — Pure Domain Rules (Unit)', () => {
  it('clamps month-end and leap-year expirations accurately', () => {
    expect(computeExtendedEndDate('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(computeExtendedEndDate('2024-01-31', 'monthly')).toBe('2024-02-29'); // leap year
    expect(computeExtendedEndDate('2024-02-29', 'annual')).toBe('2025-02-28');
    expect(computeExtendedEndDate('2026-08-31', 'semiannual')).toBe('2027-02-28');
    expect(computeExtendedEndDate('2026-11-30', 'quarterly')).toBe('2027-02-28');
    expect(addMonthsClamped('2026-03-31', 1)).toBe('2026-04-30');
    expect(computeExtendedEndDate('2026-01-01', 'daily')).toBe('2026-01-01');
    expect(computeExtendedEndDate('2026-01-01', 'weekly')).toBe('2026-01-07');
    expect(computeExtendedEndDate('2026-01-01', 'custom', 45)).toBe('2026-02-14');
  });

  it('enforces valid lifecycle transitions and blocks reopening cancelled memberships', () => {
    expect(canTransitionLifecycle('pending_activation', 'active')).toBe(true);
    expect(canTransitionLifecycle('active', 'suspended')).toBe(true);
    expect(canTransitionLifecycle('suspended', 'active')).toBe(true);
    expect(canTransitionLifecycle('active', 'cancelled')).toBe(true);
    expect(canTransitionLifecycle('cancelled', 'active')).toBe(false);
    expect(canTransitionLifecycle('cancelled', 'frozen')).toBe(false);
  });

  it('normalizes Philippine mobile and international E.164 phone numbers', () => {
    expect(normalizePhoneNumber('0917 123 4567')).toEqual({ valid: true, e164: '+639171234567', country: 'PH' });
    expect(normalizePhoneNumber('639171234567')).toEqual({ valid: true, e164: '+639171234567', country: 'PH' });
    expect(normalizePhoneNumber('9171234567')).toEqual({ valid: true, e164: '+639171234567', country: 'PH' });
    expect(normalizePhoneNumber('+639171234567')).toEqual({ valid: true, e164: '+639171234567', country: 'PH' });
    expect(normalizePhoneNumber('+14155551234')).toEqual({ valid: true, e164: '+14155551234', country: 'INTL' });
    expect(normalizePhoneNumber('12345').valid).toBe(false);
    expect(normalizePhoneNumber('').reason).toBe('missing_phone');
  });

  it('enforces strict consent separation: phone alone never implies transactional or marketing SMS consent', () => {
    const base = {
      phoneRaw: '09171234567',
      transactionalEnabled: true,
      optedOutAt: null,
      orgAutomationEnabled: true,
    };
    // Phone present, zero consent -> blocked
    expect(evaluateSmsEligibility({ ...base, category: 'transactional', smsConsent: false, marketingConsent: false })).toMatchObject({
      eligible: false,
      reason: 'no_consent',
    });
    // Transactional consent ONLY allows transactional, NOT marketing
    expect(evaluateSmsEligibility({ ...base, category: 'transactional', smsConsent: true, marketingConsent: false }).eligible).toBe(true);
    expect(evaluateSmsEligibility({ ...base, category: 'marketing', smsConsent: true, marketingConsent: false })).toMatchObject({
      eligible: false,
      reason: 'no_marketing_consent',
    });
    // Opt-out blocks everything
    expect(evaluateSmsEligibility({ ...base, category: 'transactional', smsConsent: true, marketingConsent: true, optedOutAt: new Date() })).toMatchObject({
      eligible: false,
      reason: 'opted_out',
    });
  });

  it('validates template variables, renders messages, and computes GSM-7 vs UCS-2 SMS segments', () => {
    expect(validateTemplateVariables('Hi {member_name}, expires {expiration_date}.').valid).toBe(true);
    expect(validateTemplateVariables('Hi {secret_internal_id}').unknownVariables).toEqual(['secret_internal_id']);
    expect(renderSmsTemplate('Hi {member_name} at {gym_name}', { member_name: 'Ana', gym_name: 'Bakal' })).toBe('Hi Ana at Bakal');
    expect(estimateSmsSegments('a'.repeat(160))).toEqual({ charCount: 160, encoding: 'GSM-7', segments: 1 });
    expect(estimateSmsSegments('a'.repeat(161))).toEqual({ charCount: 161, encoding: 'GSM-7', segments: 2 });
    expect(estimateSmsSegments('₱'.repeat(70))).toEqual({ charCount: 70, encoding: 'UCS-2', segments: 1 });
    expect(estimateSmsSegments('₱'.repeat(71))).toEqual({ charCount: 71, encoding: 'UCS-2', segments: 2 });
  });
});
