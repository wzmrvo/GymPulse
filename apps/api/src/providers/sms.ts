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
  errorCode?: string;
}

export interface SmsProvider {
  readonly name: string;
  send(req: SmsSendRequest): Promise<SmsSendResult>;
}

function maskE164(phone: string): string {
  return phone.length > 6 ? `${phone.slice(0, 4)}******${phone.slice(-4)}` : '****';
}

/**
 * S0/M3 zero-spend mock SMS provider (`A3`, `ASM-14`, `D-035`).
 * Records masked phone only — never logs raw phone numbers.
 */
export class MockSmsProvider implements SmsProvider {
  readonly name = 'mock';
  public readonly sentMessages: Array<{
    organizationId: string;
    phoneMasked: string;
    body: string;
    idempotencyKey: string;
    providerMsgId: string;
  }> = [];

  async send(req: SmsSendRequest): Promise<SmsSendResult> {
    const providerMsgId = `mock_${crypto.randomUUID()}`;
    this.sentMessages.push({
      organizationId: req.organizationId,
      phoneMasked: maskE164(req.toE164),
      body: req.body,
      idempotencyKey: req.idempotencyKey,
      providerMsgId,
    });
    return { providerMsgId, status: 'sent' };
  }
}

/**
 * Subscription v4 console-only SMS provider.
 * Logs masked phone + message length without dispatching any real SMS.
 */
export class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console';

  async send(req: SmsSendRequest): Promise<SmsSendResult> {
    const providerMsgId = `console_${crypto.randomUUID()}`;
    console.info(
      JSON.stringify({
        event: 'sms.console_send',
        orgId: req.organizationId,
        toMasked: maskE164(req.toE164),
        length: req.body.length,
        idempotencyKey: req.idempotencyKey,
        providerMsgId,
      }),
    );
    return { providerMsgId, status: 'sent' };
  }
}
