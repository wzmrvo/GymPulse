import type { DbQueryClient } from '../../db/client.js';
import { sha256Hex } from '../../lib/tokens.js';

export interface ResolvedMemberLookup {
  status: 'found' | 'not_found' | 'qr_revoked' | 'member_archived';
  memberId?: string;
  fullName?: string;
  gymId?: string;
  qrTokenId?: string | null;
}

/**
 * Resolves a member inside the caller's tenant scope (RLS active) by random QR token hash
 * OR manual human-readable Gym ID (R13, R15, R19).
 */
export async function resolveMemberByQrOrGymId(
  tx: DbQueryClient,
  orgId: string,
  lookup: { qrToken?: string; gymId?: string },
): Promise<ResolvedMemberLookup> {
  if (lookup.qrToken) {
    const tokenHash = await sha256Hex(lookup.qrToken);
    const res = await tx.query<{
      token_id: string;
      token_status: string;
      member_id: string;
      full_name: string;
      gym_id: string;
      member_status: string;
    }>(
      `SELECT t.id AS token_id, t.status AS token_status,
              m.id AS member_id, m.full_name, m.gym_id, m.status AS member_status
         FROM member_qr_tokens t
         JOIN members m ON m.organization_id = t.organization_id AND m.id = t.member_id
        WHERE t.organization_id = $1 AND t.token_hash = $2
        LIMIT 1`,
      [orgId, tokenHash],
    );
    const row = res.rows[0];
    if (!row) return { status: 'not_found' };
    if (row.token_status !== 'active') return { status: 'qr_revoked', memberId: row.member_id };
    if (row.member_status !== 'active') return { status: 'member_archived', memberId: row.member_id };

    await tx.query(
      'UPDATE member_qr_tokens SET last_scanned_at = now() WHERE organization_id = $1 AND id = $2',
      [orgId, row.token_id],
    );
    return {
      status: 'found',
      memberId: row.member_id,
      fullName: row.full_name,
      gymId: row.gym_id,
      qrTokenId: row.token_id,
    };
  }

  if (lookup.gymId) {
    const res = await tx.query<{
      id: string;
      full_name: string;
      gym_id: string;
      status: string;
    }>(
      `SELECT id, full_name, gym_id, status
         FROM members
        WHERE organization_id = $1 AND upper(gym_id) = upper($2)
        LIMIT 1`,
      [orgId, lookup.gymId.trim()],
    );
    const row = res.rows[0];
    if (!row) return { status: 'not_found' };
    if (row.status !== 'active') return { status: 'member_archived', memberId: row.id };
    return {
      status: 'found',
      memberId: row.id,
      fullName: row.full_name,
      gymId: row.gym_id,
      qrTokenId: null,
    };
  }

  return { status: 'not_found' };
}

export async function getMemberSmsProfile(
  tx: DbQueryClient,
  orgId: string,
  memberId: string,
): Promise<{
  id: string;
  fullName: string;
  homeBranchId: string;
  phoneE164: string | null;
  smsConsent: boolean;
  smsOptedOutAt: string | null;
  status: string;
} | null> {
  const res = await tx.query<{
    id: string;
    full_name: string;
    home_branch_id: string;
    phone_e164: string | null;
    sms_consent: boolean;
    sms_opted_out_at: Date | null;
    status: string;
  }>(
    `SELECT id, full_name, home_branch_id, phone_e164, sms_consent, sms_opted_out_at, status
       FROM members WHERE organization_id = $1 AND id = $2 LIMIT 1`,
    [orgId, memberId],
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: r.id,
    fullName: r.full_name,
    homeBranchId: r.home_branch_id,
    phoneE164: r.phone_e164,
    smsConsent: r.sms_consent,
    smsOptedOutAt: r.sms_opted_out_at ? new Date(r.sms_opted_out_at).toISOString() : null,
    status: r.status,
  };
}

export async function getMemberCountsForDashboard(
  tx: DbQueryClient,
  orgId: string,
  branchId?: string,
): Promise<{ totalActiveMembers: number; hasFirstMember: boolean; hasFirstQr: boolean }> {
  const params: unknown[] = [orgId];
  let memFilter = '';
  if (branchId) {
    params.push(branchId);
    memFilter = ` AND home_branch_id = $2`;
  }
  const memRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM members WHERE organization_id = $1 AND status = 'active'${memFilter}`,
    params,
  );
  const qrRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM member_qr_tokens WHERE organization_id = $1 LIMIT 1`,
    [orgId],
  );
  const totalActiveMembers = Number(memRes.rows[0]?.cnt ?? '0');
  return {
    totalActiveMembers,
    hasFirstMember: totalActiveMembers > 0,
    hasFirstQr: Number(qrRes.rows[0]?.cnt ?? '0') > 0,
  };
}
