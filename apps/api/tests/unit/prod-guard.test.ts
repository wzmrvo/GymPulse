import { describe, expect, it } from 'vitest';
import { assertSafeDatabaseTarget, isBlockedProductionDbUrl, PRODUCTION_DB_HOST_MARKER } from '../../src/db/prod-guard.js';

const PROD_URL = `postgresql://user:pass@${PRODUCTION_DB_HOST_MARKER}.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`;
const PROD_UPPER_URL = `postgresql://user:pass@${PRODUCTION_DB_HOST_MARKER.toUpperCase()}.c-5.ap-southeast-1.aws.neon.tech/neondb`;
const DEV_URL = 'postgresql://user:pass@ep-broad-block-bikattxg.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';

describe('production database endpoint guard', () => {
  it('blocks the production endpoint when ALLOW_PRODUCTION_MIGRATE is unset or not 1', () => {
    expect(isBlockedProductionDbUrl(PROD_URL, undefined)).toBe(true);
    expect(isBlockedProductionDbUrl(PROD_URL, '')).toBe(true);
    expect(isBlockedProductionDbUrl(PROD_URL, '0')).toBe(true);
    expect(isBlockedProductionDbUrl(PROD_URL, 'true')).toBe(true);
    expect(() =>
      assertSafeDatabaseTarget(PROD_URL, { allowProductionMigrate: undefined, label: 'db:migrate' }),
    ).toThrow(/ALLOW_PRODUCTION_MIGRATE=1/);
  });

  it('blocks case-insensitively', () => {
    expect(isBlockedProductionDbUrl(PROD_UPPER_URL, undefined)).toBe(true);
  });

  it('allows the production endpoint only when ALLOW_PRODUCTION_MIGRATE=1', () => {
    expect(isBlockedProductionDbUrl(PROD_URL, '1')).toBe(false);
    expect(() =>
      assertSafeDatabaseTarget(PROD_URL, { allowProductionMigrate: '1', label: 'db:migrate' }),
    ).not.toThrow();
  });

  it('allows non-production endpoints (dev-v5) without the override flag', () => {
    expect(isBlockedProductionDbUrl(DEV_URL, undefined)).toBe(false);
    expect(() =>
      assertSafeDatabaseTarget(DEV_URL, { allowProductionMigrate: undefined, label: 'db:migrate' }),
    ).not.toThrow();
  });

  it('ignores empty or unparseable URLs without crashing', () => {
    expect(isBlockedProductionDbUrl(undefined, undefined)).toBe(false);
    expect(isBlockedProductionDbUrl('', undefined)).toBe(false);
    expect(isBlockedProductionDbUrl('not-a-valid-url', undefined)).toBe(false);
  });
});
