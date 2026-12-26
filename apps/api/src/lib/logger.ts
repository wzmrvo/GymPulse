const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'currentpassword',
  'newpassword',
  'temporarypassword',
  'token',
  'tokenhash',
  'token_hash',
  'rawtoken',
  'raw_token',
  'otp',
  'csrftoken',
  'csrf_token',
  'csrftokenhash',
  'csrf_token_hash',
  'cookie',
  'set-cookie',
  'authorization',
  'apikey',
  'api_key',
  'x-api-key',
  'webhooksecret',
  'webhook_secret',
  'signature',
  'database_url',
  'database_app_url',
  'cardnumber',
  'card_number',
  'cvv',
  'pan',
  'secret',
  'mfa_secret_enc',
  'phone',
  'phone_e164',
  'phonee164',
  'contactphone',
  'contact_phone',
]);

export function redactSensitive(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (typeof value !== 'object') return value;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      out[k] = redactSensitive(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {},
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redactSensitive(meta) as Record<string, unknown>),
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
