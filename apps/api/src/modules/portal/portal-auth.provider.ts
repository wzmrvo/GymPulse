import { sha256Hex } from '../../lib/tokens.js';

export interface PortalChallengeIssued {
  codePlaintext: string;
  codeHash: string;
  expiresAt: Date;
  channel: 'staff_issued' | 'sms_otp';
}

/**
 * Provider-independent Member Portal auth interface.
 * ASSUMED launch default: staff-issued one-time code (zero SMS cost).
 * Future SMS OTP can implement this same interface without changing portal routes.
 */
export interface MemberPortalAuthProvider {
  readonly mode: 'staff_issued' | 'sms_otp';
  issueChallenge(ttlMinutes?: number): Promise<PortalChallengeIssued>;
  hashSubmittedCode(rawCode: string): Promise<string>;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function normalizePortalCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export class StaffIssuedCodePortalAuthProvider implements MemberPortalAuthProvider {
  readonly mode = 'staff_issued' as const;

  async issueChallenge(ttlMinutes = 15): Promise<PortalChallengeIssued> {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    let raw = '';
    for (let i = 0; i < 8; i++) {
      raw += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    const codeHash = await sha256Hex(raw);
    const expiresAt = new Date(Date.now() + Math.max(1, ttlMinutes) * 60_000);
    return { codePlaintext: formatted, codeHash, expiresAt, channel: 'staff_issued' };
  }

  async hashSubmittedCode(rawCode: string): Promise<string> {
    return sha256Hex(normalizePortalCode(rawCode));
  }
}
