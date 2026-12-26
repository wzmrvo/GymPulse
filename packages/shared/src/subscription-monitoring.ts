// ============================================================================
// GYMPULSE — Member Subscription Monitoring & Automated SMS (Pure Shared Logic)
// ============================================================================

export type ExtendedDurationType =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'semiannual'
  | 'annual'
  | 'custom';

export type PaymentArrangement =
  | 'prepaid'
  | 'recurring'
  | 'installment'
  | 'partial'
  | 'custom_agreement';

export type MembershipLifecycleState =
  | 'pending_activation'
  | 'active'
  | 'expiring_soon'
  | 'expired'
  | 'renewal_pending'
  | 'frozen'
  | 'suspended'
  | 'cancelled';

export type SmsNotificationCategory = 'transactional' | 'marketing';

export type SubscriptionTemplateEvent =
  | 'welcome'
  | 'membership_activation'
  | 'expiration_reminder'
  | 'expiration_notification'
  | 'renewal_confirmation'
  | 'payment_confirmation'
  | 'installment_reminder'
  | 'overdue_payment_reminder'
  | 'payment_failure'
  | 'freeze_confirmation'
  | 'reactivation_confirmation'
  | 'cancellation_confirmation';

export const ALLOWED_TEMPLATE_VARIABLES = [
  'member_name',
  'gym_name',
  'membership_name',
  'expiration_date',
  'amount_due',
  'payment_due_date',
  'renewal_amount',
  'gym_contact',
  'renewal_instructions',
] as const;

export type TemplateVariableName = (typeof ALLOWED_TEMPLATE_VARIABLES)[number];

/**
 * Valid server-enforced membership lifecycle transitions.
 */
export const VALID_LIFECYCLE_TRANSITIONS: Record<MembershipLifecycleState, readonly MembershipLifecycleState[]> = {
  pending_activation: ['active', 'cancelled'],
  active: ['expiring_soon', 'expired', 'renewal_pending', 'frozen', 'suspended', 'cancelled'],
  expiring_soon: ['active', 'expired', 'renewal_pending', 'frozen', 'suspended', 'cancelled'],
  expired: ['renewal_pending', 'active', 'cancelled'],
  renewal_pending: ['active', 'expired', 'cancelled'],
  frozen: ['active', 'expired', 'cancelled'],
  suspended: ['active', 'expired', 'cancelled'],
  cancelled: [],
};

export function canTransitionLifecycle(
  from: MembershipLifecycleState,
  to: MembershipLifecycleState,
): boolean {
  if (from === to) return true;
  return VALID_LIFECYCLE_TRANSITIONS[from].includes(to);
}

/**
 * Calendar-safe month addition that clamps to the last day of the target month
 * (e.g., Jan 31 + 1 month -> Feb 28 / Feb 29 on leap year, NOT Mar 3).
 */
export function addMonthsClamped(dateIso: string, months: number): string {
  const [yStr, mStr, dStr] = dateIso.split('-');
  const year = Number(yStr);
  const monthIndex = Number(mStr) - 1; // 0..11
  const day = Number(dStr);
  const totalMonths = year * 12 + monthIndex + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function computeExtendedEndDate(
  startDateIso: string,
  durationType: ExtendedDurationType,
  durationDays?: number | null,
): string {
  const [y, m, d] = startDateIso.split('-').map(Number);
  switch (durationType) {
    case 'daily':
      return startDateIso;
    case 'weekly': {
      const dt = new Date(Date.UTC(y!, m! - 1, d!));
      dt.setUTCDate(dt.getUTCDate() + 6);
      return dt.toISOString().slice(0, 10);
    }
    case 'monthly':
      return addMonthsClamped(startDateIso, 1);
    case 'quarterly':
      return addMonthsClamped(startDateIso, 3);
    case 'semiannual':
      return addMonthsClamped(startDateIso, 6);
    case 'annual':
      return addMonthsClamped(startDateIso, 12);
    case 'custom': {
      const days = Math.max(1, Math.floor(durationDays ?? 1));
      const dt = new Date(Date.UTC(y!, m! - 1, d!));
      dt.setUTCDate(dt.getUTCDate() + days - 1);
      return dt.toISOString().slice(0, 10);
    }
  }
}

/**
 * Validates and normalizes Philippine mobile numbers (09XXXXXXXXX, 639XXXXXXXXX, +639XXXXXXXXX, 9XXXXXXXXX)
 * and standard international E.164 numbers (+[7..15 digits]).
 */
export function normalizePhoneNumber(raw: string | null | undefined): {
  valid: boolean;
  e164: string | null;
  country: 'PH' | 'INTL' | null;
  reason?: string;
} {
  if (!raw || !raw.trim()) {
    return { valid: false, e164: null, country: null, reason: 'missing_phone' };
  }
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (/^09\d{9}$/.test(cleaned)) {
    return { valid: true, e164: `+63${cleaned.slice(1)}`, country: 'PH' };
  }
  if (/^9\d{9}$/.test(cleaned)) {
    return { valid: true, e164: `+63${cleaned}`, country: 'PH' };
  }
  if (/^639\d{9}$/.test(cleaned)) {
    return { valid: true, e164: `+${cleaned}`, country: 'PH' };
  }
  if (/^\+639\d{9}$/.test(cleaned)) {
    return { valid: true, e164: cleaned, country: 'PH' };
  }
  if (/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    return { valid: true, e164: cleaned, country: 'INTL' };
  }
  return { valid: false, e164: null, country: null, reason: 'invalid_phone_format' };
}

/**
 * Evaluates whether a member is eligible for an SMS category.
 * Phone presence alone NEVER implies consent.
 */
export function evaluateSmsEligibility(args: {
  phoneRaw: string | null | undefined;
  category: SmsNotificationCategory;
  smsConsent: boolean;
  transactionalEnabled: boolean;
  marketingConsent: boolean;
  optedOutAt: string | Date | null | undefined;
  orgAutomationEnabled: boolean;
}): { eligible: boolean; normalizedPhone: string | null; reason: string | null } {
  if (!args.orgAutomationEnabled) {
    return { eligible: false, normalizedPhone: null, reason: 'automation_disabled' };
  }
  if (args.optedOutAt) {
    return { eligible: false, normalizedPhone: null, reason: 'opted_out' };
  }
  const phone = normalizePhoneNumber(args.phoneRaw);
  if (!phone.valid || !phone.e164) {
    return { eligible: false, normalizedPhone: null, reason: phone.reason ?? 'invalid_phone' };
  }
  if (args.category === 'marketing') {
    if (!args.marketingConsent) {
      return { eligible: false, normalizedPhone: phone.e164, reason: 'no_marketing_consent' };
    }
    return { eligible: true, normalizedPhone: phone.e164, reason: null };
  }
  // Transactional requires explicit opt-in consent record AND transactional preference enabled.
  if (!args.smsConsent) {
    return { eligible: false, normalizedPhone: phone.e164, reason: 'no_consent' };
  }
  if (!args.transactionalEnabled) {
    return { eligible: false, normalizedPhone: phone.e164, reason: 'transactional_disabled' };
  }
  return { eligible: true, normalizedPhone: phone.e164, reason: null };
}

export function validateTemplateVariables(body: string): {
  valid: boolean;
  usedVariables: string[];
  unknownVariables: string[];
} {
  const matches = body.matchAll(/\{([a-zA-Z0-9_]+)\}/g);
  const used = new Set<string>();
  const unknown = new Set<string>();
  const allowed = new Set<string>(ALLOWED_TEMPLATE_VARIABLES);
  for (const m of matches) {
    const name = m[1]!;
    used.add(name);
    if (!allowed.has(name)) {
      unknown.add(name);
    }
  }
  return {
    valid: unknown.size === 0,
    usedVariables: [...used],
    unknownVariables: [...unknown],
  };
}

export function renderSmsTemplate(
  body: string,
  vars: Partial<Record<TemplateVariableName, string>>,
): string {
  return body.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const val = vars[key as TemplateVariableName];
    return val !== undefined ? val : match;
  });
}

const GSM7_REGEX = /^[\x20-\x7E\n\r£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ€]*$/;

export function estimateSmsSegments(text: string): {
  charCount: number;
  encoding: 'GSM-7' | 'UCS-2';
  segments: number;
} {
  const charCount = text.length;
  if (charCount === 0) return { charCount: 0, encoding: 'GSM-7', segments: 0 };
  const isGsm7 = GSM7_REGEX.test(text);
  const encoding: 'GSM-7' | 'UCS-2' = isGsm7 ? 'GSM-7' : 'UCS-2';
  const singleLimit = isGsm7 ? 160 : 70;
  const multiLimit = isGsm7 ? 153 : 67;
  const segments = charCount <= singleLimit ? 1 : Math.ceil(charCount / multiLimit);
  return { charCount, encoding, segments };
}

export const DEFAULT_SMS_TEMPLATES: Record<SubscriptionTemplateEvent, string> = {
  welcome: 'Welcome to {gym_name}, {member_name}! We are glad to have you train with us. Questions? Reach us at {gym_contact}.',
  membership_activation: 'Hi {member_name}, your {membership_name} at {gym_name} is now active until {expiration_date}.',
  expiration_reminder: 'Hi {member_name}, your {membership_name} at {gym_name} expires on {expiration_date}. {renewal_instructions}',
  expiration_notification: 'Hi {member_name}, your {membership_name} at {gym_name} has expired on {expiration_date}. Visit us to renew.',
  renewal_confirmation: 'Hi {member_name}, thank you for renewing {membership_name} at {gym_name}! New expiry: {expiration_date}.',
  payment_confirmation: 'Hi {member_name}, {gym_name} confirmed your payment of {amount_due}. Thank you!',
  installment_reminder: 'Hi {member_name}, reminder: {amount_due} is due on {payment_due_date} at {gym_name}.',
  overdue_payment_reminder: 'Hi {member_name}, your balance of {amount_due} at {gym_name} (due {payment_due_date}) is overdue. Contact {gym_contact}.',
  payment_failure: 'Hi {member_name}, your recent payment of {amount_due} at {gym_name} could not be processed. Contact {gym_contact}.',
  freeze_confirmation: 'Hi {member_name}, your {membership_name} at {gym_name} is frozen. Current expiry will adjust upon reactivation.',
  reactivation_confirmation: 'Hi {member_name}, welcome back! Your {membership_name} at {gym_name} is active again until {expiration_date}.',
  cancellation_confirmation: 'Hi {member_name}, your {membership_name} at {gym_name} has been cancelled. Contact {gym_contact} for questions.',
};
