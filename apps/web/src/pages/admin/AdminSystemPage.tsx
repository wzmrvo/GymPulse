import type { AdminStorageOrgRowDto, AdminSystemStatusDto } from '@gympulse/shared';
import {
  Archive,
  Database,
  HardDrive,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { ApiClientError, apiRequest } from '../../lib/api';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function AdminSystemPage() {
  const [status, setStatus] = useState<AdminSystemStatusDto | null>(null);
  const [storage, setStorage] = useState<AdminStorageOrgRowDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [sysRes, stRes] = await Promise.all([
        apiRequest<{ data: AdminSystemStatusDto }>('/admin/system'),
        apiRequest<{ data: AdminStorageOrgRowDto[] }>('/admin/storage'),
      ]);
      setStatus(sysRes.data);
      setStorage(stRes.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load system status');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !status) return <LoadingState label="Checking system health & RLS..." />;

  const allRlsOk =
    status !== null &&
    status.rlsTablesChecked > 0 &&
    status.rlsCompliantCount === status.rlsTablesChecked;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">System, Storage & RLS</h1>
          <p className="page-subtitle">
            Live database ping, 21-table PostgreSQL FORCE RLS audit, drivers, and storage aggregates.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={14} aria-hidden="true" />
          <span>Re-check</span>
        </button>
      </div>

      <ErrorBanner message={error} />

      {status && (
        <>
          <div className="grid-4">
            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">PostgreSQL</span>
                <span className="stat-icon" aria-hidden="true">
                  <Database size={17} />
                </span>
              </div>
              <div style={{ marginTop: 4 }}>
                <StatusChip
                  tone={status.dbConnected ? 'success' : 'danger'}
                  label={status.dbConnected ? 'Connected' : 'Unreachable'}
                />
              </div>
              <div className="stat-meta">
                Checked {new Date(status.checkedAt).toLocaleTimeString()}
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">FORCE RLS Audit</span>
                <span className="stat-icon" aria-hidden="true">
                  <ShieldCheck size={17} />
                </span>
              </div>
              <div className="stat-value">
                {status.rlsCompliantCount}/{status.rlsTablesChecked}
              </div>
              <div className="stat-meta">
                {allRlsOk ? 'All tenant tables compliant' : 'Review non-compliant tables'}
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Active Drivers</span>
                <span className="stat-icon stat-icon-neutral" aria-hidden="true">
                  <Server size={17} />
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.84rem' }}>
                <div>
                  Storage: <code>{status.storageDriver}</code>
                </div>
                <div>
                  SMS: <code>{status.smsDriver}</code>
                </div>
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Latest Backup</span>
                <span className="stat-icon stat-icon-neutral" aria-hidden="true">
                  <Archive size={17} />
                </span>
              </div>
              {status.latestBackup ? (
                <>
                  <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                    {status.latestBackup.tableCount ?? '—'} tables
                  </div>
                  <div className="stat-meta">
                    {new Date(status.latestBackup.createdAt).toLocaleString()}
                  </div>
                </>
              ) : (
                <div className="stat-meta">No local manifest found</div>
              )}
            </div>
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem', fontWeight: 700 }}>
              Object Storage Usage by Organization
            </h2>
            {storage.length === 0 ? (
              <EmptyState
                icon={HardDrive}
                title="No organizations yet"
                description="Aggregate file counts and byte totals appear here."
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Organization</th>
                      <th>Slug</th>
                      <th>Files</th>
                      <th>Total Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {storage.map((row) => (
                      <tr key={row.organizationId}>
                        <td>
                          <strong>{row.organizationName}</strong>
                        </td>
                        <td>
                          <code>{row.organizationSlug}</code>
                        </td>
                        <td>{row.fileCount}</td>
                        <td>{formatBytes(row.totalBytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem', fontWeight: 700 }}>
              Tenant Table Row-Level Security Matrix
            </h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Table</th>
                    <th>RLS Enabled</th>
                    <th>FORCE RLS</th>
                    <th>Policies</th>
                  </tr>
                </thead>
                <tbody>
                  {status.rlsTables.map((t) => (
                    <tr key={t.tableName}>
                      <td>
                        <code>{t.tableName}</code>
                      </td>
                      <td>
                        <StatusChip
                          tone={t.rlsEnabled ? 'success' : 'danger'}
                          label={t.rlsEnabled ? 'Yes' : 'No'}
                        />
                      </td>
                      <td>
                        <StatusChip
                          tone={t.forceRls ? 'success' : 'danger'}
                          label={t.forceRls ? 'Forced' : 'Missing'}
                        />
                      </td>
                      <td>
                        <StatusChip
                          tone={t.policyCount > 0 ? 'success' : 'danger'}
                          label={`${t.policyCount} polic${t.policyCount === 1 ? 'y' : 'ies'}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
