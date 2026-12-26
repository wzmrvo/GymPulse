import { constantTimeEqualHex } from '../lib/tokens.js';

export interface CheckoutIntentInput {
  organizationId: string;
  amountCentavos: number;
  currencyCode: string;
  description: string;
  idempotencyKey: string;
}

export interface CheckoutIntentResult {
  provider: string;
  externalRef: string;
  status: 'requires_manual_confirmation' | 'pending' | 'paid' | 'failed';
  isProductionProvider: boolean;
}

export interface WebhookVerifyInput {
  rawBody: string;
  signatureHeader: string | undefined;
  timestampHeader: string | undefined;
  toleranceSeconds?: number;
  nowMs?: number;
}

export interface VerifiedWebhookEvent {
  eventId: string;
  eventType: string;
  organizationId?: string;
  externalReference: string;
  amountCentavos: number;
  providerFeeCentavos: number;
  status: 'confirmed' | 'failed';
  raw: Record<string, unknown>;
}

export interface PaymentGatewayProvider {
  readonly name: string;
  readonly isProductionProvider: boolean;
  createCheckoutIntent(input: CheckoutIntentInput): Promise<CheckoutIntentResult>;
  verifyWebhook?(input: WebhookVerifyInput): Promise<VerifiedWebhookEvent>;
  getStatus?(externalRef: string): Promise<{ externalRef: string; status: 'pending' | 'confirmed' | 'failed' }>;
  refund?(args: { externalRef: string; amountCentavos: number; idempotencyKey: string }): Promise<{ refundRef: string; status: 'pending' | 'confirmed' | 'failed' }>;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function signWebhookPayload(secret: string, timestampSec: number, rawBody: string): Promise<string> {
  return hmacSha256Hex(secret, `${timestampSec}.${rawBody}`);
}

/**
 * Zero-spend placeholder adapter behind `PaymentGatewayProvider`.
 * NEVER processes real cards, NEVER enables automatic billing, and NEVER charges users.
 */
export class MockPaymentGatewayProvider implements PaymentGatewayProvider {
  readonly name = 'manual_placeholder';
  readonly isProductionProvider = false;

  async createCheckoutIntent(input: CheckoutIntentInput): Promise<CheckoutIntentResult> {
    return {
      provider: this.name,
      externalRef: `manual_${input.idempotencyKey}`,
      status: 'requires_manual_confirmation',
      isProductionProvider: false,
    };
  }
}

/**
 * Fixture-driven QR Ph sandbox adapter (v5 Phase 2).
 * Verifies HMAC-SHA256 signatures and timestamp replay window (<= 300s).
 * Makes ZERO real external network calls. Real PayMongo/Xendit adapter is
 * Blocked by external dependency (merchant credentials + webhook secret).
 */
export class FixtureQrPhProvider implements PaymentGatewayProvider {
  readonly name = 'qrph_fixture';
  readonly isProductionProvider = false;

  constructor(private readonly webhookSecret: string) {}

  async createCheckoutIntent(input: CheckoutIntentInput): Promise<CheckoutIntentResult> {
    return {
      provider: this.name,
      externalRef: `qrph_fix_${input.idempotencyKey}`,
      status: 'pending',
      isProductionProvider: false,
    };
  }

  async verifyWebhook(input: WebhookVerifyInput): Promise<VerifiedWebhookEvent> {
    const tolerance = input.toleranceSeconds ?? 300;
    const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
    if (!input.signatureHeader || !input.timestampHeader) {
      throw new Error('Missing webhook signature or timestamp header');
    }
    const tsSec = Number(input.timestampHeader);
    if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > tolerance) {
      throw new Error('Webhook timestamp outside allowed tolerance window');
    }
    const expected = await hmacSha256Hex(this.webhookSecret, `${tsSec}.${input.rawBody}`);
    const supplied = input.signatureHeader.replace(/^sha256=/i, '').trim().toLowerCase();
    if (!constantTimeEqualHex(expected, supplied)) {
      throw new Error('Invalid webhook signature');
    }
    const parsed = JSON.parse(input.rawBody) as Record<string, unknown>;
    const eventId = String(parsed.eventId ?? '');
    const externalReference = String(parsed.externalReference ?? '');
    if (!eventId || !externalReference) {
      throw new Error('Webhook payload missing eventId or externalReference');
    }
    return {
      eventId,
      eventType: String(parsed.eventType ?? 'payment.confirmed'),
      organizationId: typeof parsed.organizationId === 'string' ? parsed.organizationId : undefined,
      externalReference,
      amountCentavos: Math.max(0, Math.floor(Number(parsed.amountCentavos ?? 0))),
      providerFeeCentavos: Math.max(0, Math.floor(Number(parsed.providerFeeCentavos ?? 0))),
      status: parsed.status === 'failed' ? 'failed' : 'confirmed',
      raw: parsed,
    };
  }

  async getStatus(externalRef: string): Promise<{ externalRef: string; status: 'pending' | 'confirmed' | 'failed' }> {
    return { externalRef, status: 'pending' };
  }

  async refund(args: { externalRef: string; amountCentavos: number; idempotencyKey: string }): Promise<{ refundRef: string; status: 'pending' | 'confirmed' | 'failed' }> {
    return { refundRef: `qrph_rf_${args.idempotencyKey}`, status: 'pending' };
  }
}
