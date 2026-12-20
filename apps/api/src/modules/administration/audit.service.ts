import type { DbQueryClient } from '../../db/client.js';
import { redactSensitive } from '../../lib/logger.js';

export interface AuditEventInput {
  organizationId: string | null;
  branchId?: string | null;
  isPlatformEvent?: boolean;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  reason?: string | null;
  beforeJson?: Record<string, unknown> | null;
  afterJson?: Record<string, unknown> | null;
  requestId?: string | null;
  ipAddress?: string | null;
}

/**
 * Writes an immutable append-only audit entry with automatic PII/secret redaction.
 * Public interface exported by `administration` module for cross-module auditing.
 */
export async function writeAuditEvent(tx: DbQueryClient, event: AuditEventInput): Promise<void> {
  const safeBefore = event.beforeJson ? redactSensitive(event.beforeJson) : null;
  const safeAfter = event.afterJson ? redactSensitive(event.afterJson) : null;

  await tx.query(
    `INSERT INTO audit_logs (
       organization_id, branch_id, is_platform_event, actor_user_id, actor_role,
       action, entity_type, entity_id, reason, before_json, after_json, request_id, ip_address
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13::inet)`,
    [
      event.organizationId,
      event.branchId ?? null,
      event.isPlatformEvent ?? false,
      event.actorUserId,
      event.actorRole,
      event.action,
      event.entityType,
      event.entityId ?? null,
      event.reason ?? null,
      safeBefore ? JSON.stringify(safeBefore) : null,
      safeAfter ? JSON.stringify(safeAfter) : null,
      event.requestId ?? null,
      event.ipAddress ?? null,
    ],
  );
}
