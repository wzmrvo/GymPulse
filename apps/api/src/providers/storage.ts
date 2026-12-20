import fs from 'node:fs/promises';
import path from 'node:path';

export interface StoragePutInput {
  organizationId: string;
  key: string;
  bytes: Uint8Array;
  contentType: string;
}

export interface StorageProvider {
  putObject(input: StoragePutInput): Promise<{ key: string; sizeBytes: number }>;
  getObject(organizationId: string, key: string): Promise<Uint8Array | null>;
  deleteObject(organizationId: string, key: string): Promise<void>;
}

/**
 * Enforces `tenants/{organizationId}/` prefix and blocks path traversal (`R9`).
 */
export function assertTenantStorageKey(organizationId: string, key: string): void {
  const expectedPrefix = `tenants/${organizationId}/`;
  if (!key.startsWith(expectedPrefix)) {
    throw new Error(`Storage key must start with ${expectedPrefix}`);
  }
  if (key.includes('..') || key.includes('\\') || key.includes('\0')) {
    throw new Error('Invalid characters in storage key');
  }
}

/**
 * S0 zero-card local filesystem adapter behind `StorageProvider` (`D-042`, `ASM-09`).
 * Swap to Cloudflare R2 or AWS S3 adapter later via STORAGE_DRIVER env var.
 */
export class LocalFilesystemStorageProvider implements StorageProvider {
  constructor(private readonly baseDir: string) {}

  private resolveSafePath(organizationId: string, key: string): string {
    assertTenantStorageKey(organizationId, key);
    const root = path.resolve(this.baseDir);
    const resolved = path.resolve(root, key);
    if (!resolved.startsWith(root + path.sep)) {
      throw new Error('Resolved storage path escaped base directory');
    }
    return resolved;
  }

  async putObject(input: StoragePutInput): Promise<{ key: string; sizeBytes: number }> {
    const filePath = this.resolveSafePath(input.organizationId, input.key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, input.bytes);
    return { key: input.key, sizeBytes: input.bytes.byteLength };
  }

  async getObject(organizationId: string, key: string): Promise<Uint8Array | null> {
    const filePath = this.resolveSafePath(organizationId, key);
    try {
      const buf = await fs.readFile(filePath);
      return new Uint8Array(buf);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async deleteObject(organizationId: string, key: string): Promise<void> {
    const filePath = this.resolveSafePath(organizationId, key);
    await fs.rm(filePath, { force: true });
  }
}
