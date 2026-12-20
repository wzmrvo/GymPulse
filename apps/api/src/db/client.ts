import pg from 'pg';

const { Pool } = pg;

export type DbQueryClient = Pick<pg.PoolClient, 'query'>;

export interface TenantTxContext {
  orgId: string;
  userId: string;
}

export interface SuperAdminInspectContext {
  actorUserId: string;
  targetOrgId: string;
  reason: string;
  requestId: string;
  ipAddress: string | null;
}

export function createPool(connectionString: string, max = 10): pg.Pool {
  const needsSsl =
    connectionString.includes('.neon.tech') ||
    connectionString.includes('sslmode=require') ||
    connectionString.includes('sslmode=verify-full');

  return new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ssl: needsSsl ? { rejectUnauthorized: true } : undefined,
  });
}

export class DatabaseClient {
  constructor(private readonly pool: pg.Pool) {}

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  /**
   * Executes callback inside a transaction with explicit platform context
   * (tenant org_id cleared, is_super_admin = false). Fail-closed for RLS tables.
   */
  async withPlatformTx<T>(fn: (tx: DbQueryClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.current_organization_id', '', true),
                set_config('app.current_user_id', '', true),
                set_config('app.is_super_admin', 'false', true)`,
      );
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Executes callback inside a transaction scoped strictly to `ctx.orgId`.
   * SET LOCAL (`is_local = true`) ensures pooled connections NEVER leak context.
   */
  async withTenantTx<T>(ctx: TenantTxContext, fn: (tx: DbQueryClient) => Promise<T>): Promise<T> {
    if (!ctx.orgId) {
      throw new Error('withTenantTx requires a verified organization_id');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.current_organization_id', $1, true),
                set_config('app.current_user_id', $2, true),
                set_config('app.is_super_admin', 'false', true)`,
        [ctx.orgId, ctx.userId],
      );
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Transaction-local platform context ONLY for `super_admin`-guarded platform endpoints.
   * Clears `app.current_organization_id` and sets `app.is_super_admin = 'true'` with `is_local = true`.
   */
  async withSuperAdminPlatformTx<T>(
    actorUserId: string,
    fn: (tx: DbQueryClient) => Promise<T>,
  ): Promise<T> {
    if (!actorUserId) {
      throw new Error('withSuperAdminPlatformTx requires a verified super_admin userId');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.current_organization_id', '', true),
                set_config('app.current_user_id', $1, true),
                set_config('app.is_super_admin', 'true', true)`,
        [actorUserId],
      );
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Audited break-glass inspection for Super Admin ONLY (R34).
   * Writes an immutable `audit_logs` record BEFORE setting `app.is_super_admin = 'true'`.
   * If the audit write fails, inspection fails closed.
   */
  async withSuperAdminInspectTx<T>(
    ctx: SuperAdminInspectContext,
    fn: (tx: DbQueryClient) => Promise<T>,
  ): Promise<T> {
    const trimmedReason = ctx.reason.trim();
    if (trimmedReason.length < 15) {
      throw new Error('Super Admin inspection requires a justification of at least 15 characters');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.current_organization_id', $1, true),
                set_config('app.current_user_id', $2, true),
                set_config('app.is_super_admin', 'true', true)`,
        [ctx.targetOrgId, ctx.actorUserId],
      );
      // Mandatory immutable audit event written FIRST inside the same transaction.
      await client.query(
        `INSERT INTO audit_logs (
          organization_id, is_platform_event, actor_user_id, actor_role,
          action, entity_type, entity_id, reason, request_id, ip_address
        ) VALUES ($1, true, $2, 'super_admin', 'super_admin.tenant_inspect', 'organization', $3, $4, $5, $6::inet)`,
        [
          ctx.targetOrgId,
          ctx.actorUserId,
          ctx.targetOrgId,
          trimmedReason,
          ctx.requestId,
          ctx.ipAddress,
        ],
      );
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Helper for bootstrapping a brand-new organization during `/auth/register-gym`.
   * Sets the freshly generated org UUID as `app.current_organization_id` immediately
   * so `organizations`, `branches`, `organization_memberships`, and `audit_logs`
   * all pass FORCE RLS `WITH CHECK` policies under non-superuser `gympulse_app`.
   */
  async withNewTenantRegistrationTx<T>(
    newOrgId: string,
    newUserId: string,
    fn: (tx: DbQueryClient) => Promise<T>,
  ): Promise<T> {
    return this.withTenantTx({ orgId: newOrgId, userId: newUserId }, fn);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
