import 'dotenv/config';
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import {
  debitSmsCreditsAtomic,
  getSmsCreditBalance,
  grantSmsPackCredits,
  refundSmsCreditsAtomic,
} from '../../src/modules/subscriptions/sms-credits.service.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

describe.skipIf(!hasDbEnv)('v5 Phase 3 — SMS Credit Ledger Concurrency & Double-Refund Guard (Real PostgreSQL)', () => {
  const adminPool = hasDbEnv ? createPool(process.env.DATABASE_URL!, 2) : (null as never);
  const appPool = hasDbEnv ? createPool(process.env.DATABASE_APP_URL!, 8) : (null as never);
  const db = hasDbEnv ? new DatabaseClient(appPool) : (null as never);

  const suffix = crypto.randomUUID().slice(0, 8);
  let orgId = '';

  beforeAll(async () => {
    const res = await adminPool.query<{ id: string }>(
      `INSERT INTO organizations (name, slug, owner_display_name, default_timezone, currency_code, gym_id_prefix)
       VALUES ($1, $2, 'SMS Test Owner', 'Asia/Manila', 'PHP', 'SMS') RETURNING id`,
      [`V5 SMS Org ${suffix}`, `v5-sms-${suffix}`],
    );
    orgId = res.rows[0]!.id;
    await db.withTenantTx({ orgId, userId: '' }, (tx) =>
      grantSmsPackCredits(tx, {
        orgId,
        credits: 2,
        validityMonths: 12,
        sourceRef: 'test_pack',
        idempotencyKey: `seed-pack-${suffix}`,
      }),
    );
  });

  afterAll(async () => {
    if (orgId) {
      await adminPool.query('DELETE FROM sms_credit_ledger WHERE organization_id = $1', [orgId]).catch(() => undefined);
      await adminPool.query('DELETE FROM organizations WHERE id = $1', [orgId]).catch(() => undefined);
    }
    await appPool.end();
    await adminPool.end();
  });

  it('prevents overdraft under 5 concurrent debits on a 2-credit balance (exactly 2 succeed, balance = 0)', async () => {
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        db.withTenantTx({ orgId, userId: '' }, (tx) =>
          debitSmsCreditsAtomic(tx, {
            orgId,
            credits: 1,
            sourceRef: 'expiry_test',
            idempotencyKey: `conc-${suffix}-${n}`,
          }),
        ),
      ),
    );
    const succeeded = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(succeeded).toHaveLength(2);
    expect(rejected).toHaveLength(3);

    const bal = await db.withTenantTx({ orgId, userId: '' }, (tx) => getSmsCreditBalance(tx, orgId));
    expect(bal).toBe(0);
  });

  it('never double-refunds when refundSmsCreditsAtomic is called twice with the same key', async () => {
    const key = `rf-dup-${suffix}`;
    await db.withTenantTx({ orgId, userId: '' }, (tx) =>
      refundSmsCreditsAtomic(tx, { orgId, credits: 1, sourceRef: 'failed_send', idempotencyKey: key }),
    );
    const balAfterSecond = await db.withTenantTx({ orgId, userId: '' }, (tx) =>
      refundSmsCreditsAtomic(tx, { orgId, credits: 1, sourceRef: 'failed_send', idempotencyKey: key }),
    );
    expect(balAfterSecond).toBe(1);
  });
});
