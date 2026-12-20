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
    const masked =
      req.toE164.length > 6
        ? `${req.toE164.slice(0, 4)}******${req.toE164.slice(-4)}`
        : '****';
    const providerMsgId = `mock_${crypto.randomUUID()}`;
    this.sentMessages.push({
      organizationId: req.organizationId,
      phoneMasked: masked,
      body: req.body,
      idempotencyKey: req.idempotencyKey,
      providerMsgId,
    });
    return { providerMsgId, status: 'sent' };
  }
}
