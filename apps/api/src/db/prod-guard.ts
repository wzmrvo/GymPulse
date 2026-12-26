export const PRODUCTION_DB_HOST_MARKER = 'ep-red-sky-bi36bkac';

export function extractDbHostname(databaseUrl: string | undefined): string {
  if (!databaseUrl || !databaseUrl.trim()) return '';
  try {
    return new URL(databaseUrl.trim()).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isBlockedProductionDbUrl(
  databaseUrl: string | undefined,
  allowProductionMigrate = process.env.ALLOW_PRODUCTION_MIGRATE,
): boolean {
  const host = extractDbHostname(databaseUrl);
  if (!host) return false;
  return host.includes(PRODUCTION_DB_HOST_MARKER) && allowProductionMigrate !== '1';
}

/**
 * Hard guard executed BEFORE opening a pool or issuing any SQL in migrations or tests.
 * Aborts immediately when targeting the production Neon endpoint unless
 * `ALLOW_PRODUCTION_MIGRATE=1` is explicitly provided by the operator.
 */
export function assertSafeDatabaseTarget(
  databaseUrl: string | undefined,
  opts: { allowProductionMigrate?: string; label?: string } = {},
): void {
  const allowValue =
    opts.allowProductionMigrate !== undefined
      ? opts.allowProductionMigrate
      : process.env.ALLOW_PRODUCTION_MIGRATE;
  if (isBlockedProductionDbUrl(databaseUrl, allowValue)) {
    const host = extractDbHostname(databaseUrl);
    const label = opts.label ?? 'Database operation';
    throw new Error(
      `ABORT: ${label} refused to target production endpoint (${host}) without ALLOW_PRODUCTION_MIGRATE=1.`,
    );
  }
}
