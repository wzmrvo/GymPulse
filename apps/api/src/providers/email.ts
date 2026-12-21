export interface EmailSendRequest {
  organizationId: string | null;
  toEmail: string;
  subject: string;
  bodyText: string;
  idempotencyKey: string;
}

export interface EmailSendResult {
  providerMsgId: string;
  status: 'sent' | 'failed';
  errorCode?: string;
}

export interface EmailProvider {
  readonly name: string;
  readonly isProductionProvider: boolean;
  send(req: EmailSendRequest): Promise<EmailSendResult>;
}

/**
 * Zero-spend development adapter behind `EmailProvider`.
 * Clearly marked non-production: masks email addresses and sends zero external emails.
 */
export class MockEmailProvider implements EmailProvider {
  readonly name = 'mock_email';
  readonly isProductionProvider = false;
  public readonly sent: Array<{
    organizationId: string | null;
    emailMasked: string;
    subject: string;
    idempotencyKey: string;
    providerMsgId: string;
  }> = [];

  async send(req: EmailSendRequest): Promise<EmailSendResult> {
    const [local, domain] = req.toEmail.split('@');
    const masked =
      local && domain
        ? `${local.slice(0, 2)}***@${domain}`
        : '***';
    const providerMsgId = `mock_email_${crypto.randomUUID()}`;
    this.sent.push({
      organizationId: req.organizationId,
      emailMasked: masked,
      subject: req.subject,
      idempotencyKey: req.idempotencyKey,
      providerMsgId,
    });
    return { providerMsgId, status: 'sent' };
  }
}
