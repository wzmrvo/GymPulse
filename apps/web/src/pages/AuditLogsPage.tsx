import type { AuditLogDto, CursorPage } from '@gympulse/shared';
import { useCallback, useEffect, useState } from 'react';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { UpgradeGateCard } from '../components/UpgradeGateCard';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

export function AuditLogsPage() {
  const { auth } = useAuth();
  const hasAuditAccess =
    !auth?.subscription || Boolean(auth.subscription.entitlements.standard_audit_log);
  const retentionDays = auth?.subscription?.auditLogRetentionDays ?? null;

  const [logs, setLogs] = useState<AuditLogDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(
    async (cursor?: string) => {
      if (!hasAuditAccess) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const qs = cursor ? `?limit=25&cursor=${encodeURIComponent(cursor)}` : '?limit=25';
        const res = await apiRequest<CursorPage<AuditLogDto>>(`/audit-logs${qs}`);
        setLogs((prev) => (cursor ? [...prev, ...res.data] : res.data));
        setNextCursor(res.page.next_cursor);
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to load audit logs');
      } finally {
        setLoading(false);
      }
    },
    [hasAuditAccess],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (!hasAuditAccess) {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Audit Log</h1>
            <p className="page-subtitle">Immutable append-only history of sensitive actions.</p>
          </div>
        </div>
        <UpgradeGateCard
          requiredPlan="multi_branch"
          currentPlanName={auth?.subscription?.planName}
          title="Standard Audit Log Access"
          description="Track who edited members, refunded payments, changed staff permissions, or modified plans. Essential security records are always preserved internally."
          features={[
            '30-day searchable audit history on Multi-Branch',
            'Unlimited audit log retention on Enterprise',
            'Track actor role, timestamp, entity & change reason',
            'Critical auth & security events never expire',
          ]}
        />
      </div>
    );
  }

  if (loading && logs.length === 0) return <LoadingState label="Loading audit log..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit Log</h1>
          <p className="page-subtitle">Immutable append-only history of sensitive actions.</p>
        </div>
        <StatusChip
          tone={retentionDays ? 'info' : 'success'}
          label={retentionDays ? `${retentionDays}-Day Audit History` : 'Unlimited Audit History'}
        />
      </div>

      <ErrorBanner message={error} />

      <div className="card">
        {logs.length === 0 ? (
          <EmptyState title="No audit events yet" description="Actions will appear here automatically." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Action</th>
                  <th>Actor Role</th>
                  <th>Entity</th>
                  <th>Reason / Summary</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                    <td><code>{l.action}</code></td>
                    <td><span className="badge">{l.actorRole}</span></td>
                    <td style={{ fontSize: '0.84rem' }}>{l.entityType}</td>
                    <td style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
                      {l.reason || (l.afterJson ? JSON.stringify(l.afterJson) : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {nextCursor && (
          <div style={{ marginTop: 14 }}>
            <button type="button" className="btn btn-secondary" onClick={() => load(nextCursor)} disabled={loading}>
              {loading ? 'Loading...' : 'Load More'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
