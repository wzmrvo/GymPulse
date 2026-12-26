import { describe, expect, it } from 'vitest';
import { requireBackupEncryptionKey } from '../../src/lib/backup-key.js';

describe('requireBackupEncryptionKey (no derived fallback allowed)', () => {
  it('aborts when BACKUP_ENCRYPTION_KEY is missing or empty', () => {
    expect(() => requireBackupEncryptionKey(undefined)).toThrow(/missing/i);
    expect(() => requireBackupEncryptionKey('')).toThrow(/missing/i);
    expect(() => requireBackupEncryptionKey('   ')).toThrow(/missing/i);
  });

  it('aborts when key is not exactly 32 bytes (64 hex chars)', () => {
    expect(() => requireBackupEncryptionKey('abcd')).toThrow(/32 bytes/i);
    expect(() => requireBackupEncryptionKey('g'.repeat(64))).toThrow(/32 bytes/i);
    expect(() => requireBackupEncryptionKey('a'.repeat(62))).toThrow(/32 bytes/i);
    expect(() => requireBackupEncryptionKey('a'.repeat(66))).toThrow(/32 bytes/i);
  });

  it('accepts a valid 32-byte hex key and returns a 32-byte Buffer', () => {
    const hex = '0123456789abcdef'.repeat(4);
    const buf = requireBackupEncryptionKey(hex);
    expect(buf.byteLength).toBe(32);
    expect(buf.toString('hex')).toBe(hex);
  });
});
