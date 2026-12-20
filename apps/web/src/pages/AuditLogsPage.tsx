import type { AuditLogDto, CursorPage } from '@gympulse/shared';
import { useCallback, useEffect, useState } from 'react';
import { EmptyState, ErrorBanner, LoadingState } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';

export function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditLogDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (cursor?: string) => {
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
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && logs.length === 0) return <LoadingState label="Loading audit log..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit Log</h1>
          <p className="page-subtitle">Immutable append-only history of sensitive actions.</p>
        </div>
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
