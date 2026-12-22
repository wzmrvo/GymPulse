import type { DbQueryClient } from '../db/client.js';

export interface ManualBillingRecordInput {
  organizationId: string;
  subscriptionId: string;
  recordType: 'invoice' | 'payment' | 'credit' | 'failed_payment' | 'adjustment';
  amountCentavos: number;
  currencyCode: string;
  status: 'pending' | 'paid' | 'failed' | 'voided';
  paymentMethod?: string | null;
  externalRef?: string | null;
  notes?: string | null;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  priceVersion?: number;
  recordedBy: string;
}

export interface BillingProviderResult {
  recordId: string;
  invoiceNumber: string | null;
  receiptNumber: string | null;
  providerName: string;
}

export interface BillingProvider {
  readonly name: string;
  recordEntry(tx: DbQueryClient, input: ManualBillingRecordInput): Promise<BillingProviderResult>;
}

/**
 * Launch billing provider: manual offline recording only (no payment gateway calls).
 * Issues sequential invoice & receipt numbers (`INV-YYYY-NNNN`, `RCPT-YYYY-NNNN`).
 */
export class ManualBillingProvider implements BillingProvider {
  readonly name = 'manual_placeholder';

  async recordEntry(
    tx: DbQueryClient,
    input: ManualBillingRecordInput,
  ): Promise<BillingProviderResult> {
    const year = new Date().getUTCFullYear();
    let invoiceNumber: string | null = null;
    let receiptNumber: string | null = null;

    if (input.recordType === 'invoice') {
      const seq = await tx.query<{ val: string }>(`SELECT nextval('saas_invoice_seq')::text AS val`);
      invoiceNumber = `INV-${year}-${seq.rows[0]!.val}`;
    }
    if (input.recordType === 'payment' && input.status === 'paid') {
      const seq = await tx.query<{ val: string }>(`SELECT nextval('saas_receipt_seq')::text AS val`);
      receiptNumber = `RCPT-${year}-${seq.rows[0]!.val}`;
    }

    const ins = await tx.query<{ id: string }>(
      `INSERT INTO subscription_billing_records (
         organization_id, subscription_id, record_type, amount_centavos,
         currency_code, status, provider_name, payment_method, external_ref,
         notes, invoice_number, receipt_number, period_start, period_end,
         price_version, recorded_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING id`,
      [
        input.organizationId,
        input.subscriptionId,
        input.recordType,
        input.amountCentavos,
        input.currencyCode,
        input.status,
        this.name,
        input.paymentMethod ?? null,
        input.externalRef ?? null,
        input.notes ?? null,
        invoiceNumber,
        receiptNumber,
        input.periodStart ?? null,
        input.periodEnd ?? null,
        input.priceVersion ?? 1,
        input.recordedBy,
      ],
    );

    return {
      recordId: ins.rows[0]!.id,
      invoiceNumber,
      receiptNumber,
      providerName: this.name,
    };
  }
}
