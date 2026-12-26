export interface SmsSendRequest {
  organizationId: string;
  toE164: string;
  body: string;
  senderId?: string;
  idempotencyKey: string;
}

export interface SmsSendResult {
  providerMsgId: string;
  status: 'sent' | 'failed';
  isSimulated: boolean;
  errorCode?: string;
}

export interface SmsProvider {
  readonly name: string;
  readonly isSimulated: boolean;
  send(req: SmsSendRequest): Promise<SmsSendResult>;
}

function maskE164(phone: string): string {
  return phone.length > 6 ? `${phone.slice(0, 4)}******${phone.slice(-4)}` : '****';
}

/**
 * Checks whether a timestamp falls inside Asia/Manila quiet hours.
 * ASSUMED default: 21:00 to 07:00 Asia/Manila (configurable).
 */
export function isWithinQuietHoursManila(
  now: Date = new Date(),
  startHour = 21,
  endHour = 7,
): boolean {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    hour12: false,
  }).format(now);
  const hour = Number(hourStr) % 24;
  if (startHour > endHour) {
    return hour >= startHour || hour < endHour;
  }
  return hour >= startHour && hour < endHour;
}

/**
 * S0/M3 zero-spend mock SMS provider (`A3`, `ASM-14`, `D-035`).
 * Records masked phone only — never logs raw phone numbers.
 */
export class MockSmsProvider implements SmsProvider {
  readonly name = 'mock';
  readonly isSimulated = true;
  public readonly sentMessages: Array<{
    organizationId: string;
    phoneMasked: string;
    body: string;
    idempotencyKey: string;
    providerMsgId: string;
    isSimulated: boolean;
  }> = [];

  async send(req: SmsSendRequest): Promise<SmsSendResult> {
    const providerMsgId = `mock_${crypto.randomUUID()}`;
    this.sentMessages.push({
      organizationId: req.organizationId,
      phoneMasked: maskE164(req.toE164),
      body: req.body,
      idempotencyKey: req.idempotencyKey,
      providerMsgId,
      isSimulated: true,
    });
    return { providerMsgId, status: 'sent', isSimulated: true };
  }
}

/**
 * Subscription v4 console-only SMS provider (default safe mode).
 * Logs masked phone + message length without dispatching any real SMS.
 */
export class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console';
  readonly isSimulated = true;

  async send(req: SmsSendRequest): Promise<SmsSendResult> {
    const providerMsgId = `console_${crypto.randomUUID()}`;
    console.info(
      JSON.stringify({
        event: 'sms.console_send',
        orgId: req.organizationId,
        toMasked: maskE164(req.toE164),
        length: req.body.length,
        idempotencyKey: req.idempotencyKey,
        isSimulated: true,
        providerMsgId,
      }),
    );
    return { providerMsgId, status: 'sent', isSimulated: true };
  }
}

/**
 * Semaphore PH SMS provider adapter (v5 Phase 3 — behind explicit env flag).
 * Refuses to make any network call unless BOTH `enabled === true` AND `apiKey`
 * is explicitly supplied via environment variables (`Blocked by external dependency`).
 */
export class SemaphoreSmsProvider implements SmsProvider {
  readonly name = 'semaphore';
  readonly isSimulated = false;

  constructor(
    private readonly opts: { enabled: boolean; apiKey?: string; senderName?: string },
  ) {}

  async send(req: SmsSendRequest): Promise<SmsSendResult> {
    if (!this.opts.enabled || !this.opts.apiKey) {
      return {
        providerMsgId: '',
        status: 'failed',
        isSimulated: false,
        errorCode: 'SEMAPHORE_NOT_CONFIGURED',
      };
    }
    // Live dispatch intentionally gated behind explicit credentials & owner activation.
    return {
      providerMsgId: `sem_disabled_${req.idempotencyKey}`,
      status: 'failed',
      isSimulated: false,
      errorCode: 'LIVE_SMS_DISABLED_IN_ENV',
    };
  }
}
