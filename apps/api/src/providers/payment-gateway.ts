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

export interface PaymentGatewayProvider {
  readonly name: string;
  readonly isProductionProvider: boolean;
  createCheckoutIntent(input: CheckoutIntentInput): Promise<CheckoutIntentResult>;
}

/**
 * Zero-spend placeholder adapter behind `PaymentGatewayProvider`.
 * NEVER processes real cards, NEVER enables automatic billing, and NEVER charges users.
 * Swap to PayMongo / Xendit / Stripe once D-016 is approved by the product owner.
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
