import type { AuditLogDto, CursorPage } from '@gympulse/shared';
import { ScrollText, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { ApiClientError, apiRequest } from '../../lib/api';

export function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditLogDto[]>([]);
  const [orgFilter, setOrgFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (cursor?: string) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      params.set('limit', '50');
      if (orgFilter.trim()) params.set('organizationId', orgFilter.trim());
      if (actionFilter.trim()) params.set('action', actionFilter.trim());
      if (cursor) params.set('cursor', cursor);
      const res = await apiRequest<CursorPage<AuditLogDto>>(
        `/admin/audit-logs?${params.toString()}`,
      );
      setLogs((prev) => (cursor ? [...prev, ...res.data] : res.data));
      setNextCursor(res.page.has_more ? res.page.next_cursor : null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load platform audit logs');
    } finally {
      setLoading(false);
    }
  }, [orgFilter, actionFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Platform Audit Log</h1>
          <p className="page-subtitle">
            Immutable append-only record of Super Admin inspections, status transitions, and flag changes.
          </p>
        </div>
        <StatusChip tone="info" icon={ScrollText} label="Append-Only" />
      </div>

      <ErrorBanner message={error} />

      <div className="card">
        <div className="actions-row" style={{ marginBottom: 14 }}>
          <input
            placeholder="Filter by Organization UUID..."
            value={orgFilter}
            onChange={(e) => setOrgFilter(e.target.value)}
            style={{
              flex: 1,
              minWidth: 220,
              minHeight: 42,
              padding: '0 12px',
              border: '1px solid var(--border-strong)',
              borderRadius: 8,
              fontFamily: 'inherit',
            }}
          />
          <input
            placeholder="Filter by action (e.g., super_admin.tenant_inspect)..."
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            style={{
              flex: 1,
              minWidth: 220,
              minHeight: 42,
              padding: '0 12px',
              border: '1px solid var(--border-strong)',
              borderRadius: 8,
              fontFamily: 'inherit',
            }}
          />
          <button type="button" className="btn btn-secondary" onClick={() => load()}>
            <Search size={15} aria-hidden="true" />
            <span>Filter</span>
          </button>
        </div>

        {loading && logs.length === 0 ? (
          <LoadingState label="Loading platform audit logs..." />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="No platform audit records"
            description="Every Super Admin action writes a permanent entry here."
          />
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Action</th>
                    <th>Organization</th>
                    <th>Reason</th>
                    <th>Request ID</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td style={{ fontSize: '0.82rem', whiteSpace: 'nowrap' }}>
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <code>{log.action}</code>
                      </td>
                      <td>
                        {log.organizationId ? (
                          <code style={{ fontSize: '0.76rem' }}>{log.organizationId}</code>
                        ) : (
                          'Platform'
                        )}
                      </td>
                      <td style={{ fontSize: '0.84rem' }}>{log.reason ?? '—'}</td>
                      <td style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>
                        {log.requestId ? <code>{log.requestId.slice(0, 12)}…</code> : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {nextCursor && (
              <div style={{ marginTop: 14, textAlign: 'center' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={loading}
                  onClick={() => load(nextCursor)}
                >
                  {loading ? 'Loading...' : 'Load More'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
