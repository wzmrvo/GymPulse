import type { AdminOverviewDto } from '@gympulse/shared';
import {
  Activity,
  ArrowRight,
  Building2,
  GitBranch,
  HardDrive,
  ScrollText,
  Server,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { ApiClientError, apiRequest } from '../../lib/api';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function AdminOverviewPage() {
  const [data, setData] = useState<AdminOverviewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    apiRequest<{ data: AdminOverviewDto }>('/admin/overview')
      .then((res) => setData(res.data))
      .catch((err) =>
        setError(err instanceof ApiClientError ? err.message : 'Unable to load platform overview'),
      )
      .finally(() => setLoading(false));
  }, []);

  if (loading && !data) return <LoadingState label="Loading platform overview..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Platform Overview</h1>
          <p className="page-subtitle">
            Aggregate multi-tenant health only. Zero member PII or gym financial details exposed.
          </p>
        </div>
        <StatusChip tone="info" icon={ShieldCheck} label="Super Admin" />
      </div>

      <div className="quick-actions" aria-label="Platform quick actions">
        <Link to="/admin/organizations" className="quick-action-btn quick-action-btn-primary">
          <Building2 size={16} aria-hidden="true" />
          <span>Organizations</span>
        </Link>
        <Link to="/admin/system" className="quick-action-btn">
          <Server size={16} aria-hidden="true" />
          <span>System & RLS Check</span>
        </Link>
        <Link to="/admin/audit-logs" className="quick-action-btn">
          <ScrollText size={16} aria-hidden="true" />
          <span>Platform Audit</span>
        </Link>
        <Link to="/admin/inspect" className="quick-action-btn">
          <ShieldAlert size={16} aria-hidden="true" />
          <span>Audited Inspect</span>
        </Link>
      </div>

      <ErrorBanner message={error} />

      {data && (
        <>
          <div className="grid-4">
            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Organizations</span>
                <span className="stat-icon" aria-hidden="true">
                  <Building2 size={17} />
                </span>
              </div>
              <div className="stat-value">{data.orgCounts.total}</div>
              <div className="stat-meta">
                {data.orgCounts.active} active · {data.orgCounts.suspended} suspended
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Branches & Staff</span>
                <span className="stat-icon stat-icon-neutral" aria-hidden="true">
                  <GitBranch size={17} />
                </span>
              </div>
              <div className="stat-value">{data.branchCount}</div>
              <div className="stat-meta">{data.staffCount} staff membership(s)</div>
            </div>

            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Total Members</span>
                <span className="stat-icon stat-icon-neutral" aria-hidden="true">
                  <Users size={17} />
                </span>
              </div>
              <div className="stat-value">{data.totalMembersAggregate}</div>
              <div className="stat-meta">
                {data.todayPlatformSessions} session(s) today
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Stored Files</span>
                <span className="stat-icon" aria-hidden="true">
                  <HardDrive size={17} />
                </span>
              </div>
              <div className="stat-value">{formatBytes(data.totalStorageBytes)}</div>
              <div className="stat-meta">{data.totalFilesCount} active file(s)</div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: '1.02rem', fontWeight: 700 }}>Runtime Drivers</h2>
              <div style={{ display: 'grid', gap: 10, fontSize: '0.88rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: 'var(--slate-600)' }}>Environment</span>
                  <StatusChip tone="neutral" icon={Activity} label={data.runtime.env} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: 'var(--slate-600)' }}>Object Storage Driver</span>
                  <code>{data.runtime.storageDriver}</code>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: 'var(--slate-600)' }}>SMS Provider Driver</span>
                  <code>{data.runtime.smsDriver}</code>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: 'var(--slate-600)' }}>Archived Orgs</span>
                  <strong>{data.orgCounts.archived}</strong>
                </div>
              </div>
            </div>

            <div className="card">
              <div className="page-header" style={{ marginBottom: 10 }}>
                <h2 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 700 }}>
                  Security Guarantee
                </h2>
                <Link
                  to="/admin/system"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.82rem', fontWeight: 600 }}
                >
                  <span>Verify RLS</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
              <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--slate-600)' }}>
                Super Admin sessions run under the non-superuser <code>gympulse_app</code> role with{' '}
                <code>NOBYPASSRLS</code>. Tenant metadata changes and break-glass inspections write
                immutable append-only records in <code>audit_logs</code>.
              </p>
            </div>
          </div>

          <div className="card">
            <div className="page-header" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: '1.04rem', fontWeight: 700 }}>
                Recent Platform Audit Events
              </h2>
              <Link
                to="/admin/audit-logs"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.84rem', fontWeight: 600 }}
              >
                <span>View All</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>

            {data.recentPlatformAudits.length === 0 ? (
              <EmptyState
                icon={ScrollText}
                title="No platform events yet"
                description="Status updates, feature flag changes, and break-glass inspections will appear here."
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Action</th>
                      <th>Organization</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentPlatformAudits.map((ev) => (
                      <tr key={ev.id}>
                        <td style={{ fontSize: '0.82rem', whiteSpace: 'nowrap' }}>
                          {new Date(ev.createdAt).toLocaleString()}
                        </td>
                        <td>
                          <code>{ev.action}</code>
                        </td>
                        <td style={{ fontSize: '0.8rem' }}>
                          {ev.organizationId ? <code>{ev.organizationId.slice(0, 8)}…</code> : 'Platform'}
                        </td>
                        <td style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>
                          {ev.reason ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
