/**
 * Strict backup encryption key parser (AES-256-GCM requires exactly 32 bytes / 64 hex chars).
 * Zero fallback or derived keys are permitted.
 */
export function requireBackupEncryptionKey(rawValue: string | undefined): Buffer {
  const trimmed = rawValue?.trim() ?? '';
  if (!trimmed) {
    throw new Error(
      'ABORT: BACKUP_ENCRYPTION_KEY is missing. Provide a 32-byte hex key (64 hex characters) stored securely offline.',
    );
  }
  if (!/^[a-f0-9]{64}$/i.test(trimmed)) {
    throw new Error(
      'ABORT: BACKUP_ENCRYPTION_KEY must be exactly 32 bytes (64 hex characters).',
    );
  }
  return Buffer.from(trimmed, 'hex');
}
