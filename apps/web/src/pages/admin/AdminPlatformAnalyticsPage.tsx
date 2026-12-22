import type {
  IntegrationConfigDto,
  PlatformAnalyticsDto,
  PlatformJobDto,
} from '@gympulse/shared';
import { Activity, BarChart3, Coins, Plug, RefreshCw, Server } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatPhp(centavos: number): string {
  return `PHP ${(centavos / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

interface CostToServePayload {
  unitCosts: {
    smsCentavosPerMessage: number;
    storageCentavosPerGbMonth: number;
    highCostAlertPct: number;
  };
  organizations: Array<{
    organizationId: string;
    organizationName: string;
    planCode: string;
    planName: string;
    revenueCentavos: number;
    smsSent: number;
    storageGb: number;
    estimatedCostCentavos: number;
    marginCentavos: number;
    costToPricePct: number;
    flaggedHighCost: boolean;
  }>;
}

interface PlatformMonitorPayload {
  databaseSizeBytes: number;
  objectStorageBytes: number;
  objectFileCount: number;
  pendingOrFailedJobs: number;
  pendingClosureRequests: number;
  neonMetricsStatus: string;
  largestOrganizations: Array<{
    organizationId: string;
    organizationName: string;
    lifecycleStatus: string;
    storageGb: number;
    memberCount: number;
  }>;
}

export function AdminPlatformAnalyticsPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'bi' | 'cost' | 'monitor' | 'integrations' | 'jobs'>('bi');
  const [analytics, setAnalytics] = useState<PlatformAnalyticsDto | null>(null);
  const [costData, setCostData] = useState<CostToServePayload | null>(null);
  const [monitorData, setMonitorData] = useState<PlatformMonitorPayload | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationConfigDto[]>([]);
  const [jobs, setJobs] = useState<PlatformJobDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [anRes, intRes, jobRes, costRes, monRes] = await Promise.all([
        apiRequest<{ data: PlatformAnalyticsDto }>('/admin/analytics/platform'),
        apiRequest<{ data: IntegrationConfigDto[] }>('/admin/integrations'),
        apiRequest<{ data: PlatformJobDto[] }>('/admin/jobs/persistent'),
        apiRequest<{ data: CostToServePayload }>('/admin/cost-to-serve').catch(() => ({ data: null })),
        apiRequest<{ data: PlatformMonitorPayload }>('/admin/platform-monitor').catch(() => ({ data: null })),
      ]);
      setAnalytics(anRes.data);
      setIntegrations(intRes.data);
      setJobs(jobRes.data);
      setCostData(costRes.data);
      setMonitorData(monRes.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load platform intelligence');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRetryJob = async (jobId: string) => {
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/jobs/persistent/${jobId}/retry`, { method: 'POST' });
      showToast('Job retried and marked completed.', 'success');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to retry job');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !analytics) return <LoadingState label="Loading platform analytics & integrations..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Platform BI, Integrations & Jobs</h1>
          <p className="page-subtitle">
            Aggregate SaaS metrics, honest adapter connection states, and persistent background job queue. Zero member PII exposed.
          </p>
        </div>
        <StatusChip tone="info" icon={Activity} label="Zero-PII BI" />
      </div>

      <div className="quick-actions" style={{ marginBottom: 18 }}>
        <button type="button" className={`quick-action-btn ${tab === 'bi' ? 'quick-action-btn-primary' : ''}`} onClick={() => setTab('bi')}>
          <BarChart3 size={15} aria-hidden="true" />
          <span>SaaS BI & Usage</span>
        </button>
        <button type="button" className={`quick-action-btn ${tab === 'cost' ? 'quick-action-btn-primary' : ''}`} onClick={() => setTab('cost')}>
          <Coins size={15} aria-hidden="true" />
          <span>Cost-to-Serve (P1)</span>
        </button>
        <button type="button" className={`quick-action-btn ${tab === 'monitor' ? 'quick-action-btn-primary' : ''}`} onClick={() => setTab('monitor')}>
          <Activity size={15} aria-hidden="true" />
          <span>Platform Monitor (P1)</span>
        </button>
        <button type="button" className={`quick-action-btn ${tab === 'integrations' ? 'quick-action-btn-primary' : ''}`} onClick={() => setTab('integrations')}>
          <Plug size={15} aria-hidden="true" />
          <span>Integrations ({integrations.length})</span>
        </button>
        <button type="button" className={`quick-action-btn ${tab === 'jobs' ? 'quick-action-btn-primary' : ''}`} onClick={() => setTab('jobs')}>
          <Server size={15} aria-hidden="true" />
          <span>Persistent Jobs ({jobs.length})</span>
        </button>
      </div>

      <ErrorBanner message={error} />

      {tab === 'bi' && analytics && (
        <>
          <div className="grid-4" style={{ marginBottom: 18 }}>
            <div className="card stat-card">
              <div className="stat-label">MRR (Priced Active)</div>
              <div className="stat-value">{formatPhp(analytics.saas.mrrCentavos)}</div>
              <div className="stat-meta">ARR: {formatPhp(analytics.saas.arrCentavos)}</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Subscriptions</div>
              <div className="stat-value">{analytics.saas.activeSubscriptions + analytics.saas.trialingSubscriptions}</div>
              <div className="stat-meta">
                {analytics.saas.activeSubscriptions} active · {analytics.saas.trialingSubscriptions} trial · {analytics.saas.churnedSubscriptions} churned
              </div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">30-Day Activity</div>
              <div className="stat-value">{analytics.usage.attendanceSessions30d}</div>
              <div className="stat-meta">
                {analytics.usage.activeOrgs30d} active org(s) · {analytics.usage.totalBranches} branch(es)
              </div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Database & Storage</div>
              <div className="stat-value">{formatBytes(analytics.operations.databaseSizeBytes)}</div>
              <div className="stat-meta">
                Obj: {formatBytes(analytics.operations.objectStorageBytes)} · Bak: {formatBytes(analytics.operations.backupStorageBytes)}
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: '1.02rem' }}>Subscription Tier Adoption</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Tier</th>
                      <th>Code</th>
                      <th>Organizations</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.saas.tierAdoption.map((t) => (
                      <tr key={t.planCode}>
                        <td><strong>{t.planName}</strong></td>
                        <td><code>{t.planCode}</code></td>
                        <td>{t.orgCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: '1.02rem' }}>Operational Health</h2>
              <div style={{ display: 'grid', gap: 10, fontSize: '0.9rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Active / Total Organizations</span>
                  <strong>{analytics.saas.activeOrganizations} / {analytics.saas.totalOrganizations}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Total Aggregate Members</span>
                  <strong>{analytics.usage.totalMembersAggregate}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Failed Billing Records</span>
                  <strong>{analytics.saas.failedBillingRecords}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Background Jobs (Completed / Failed)</span>
                  <strong>{analytics.operations.completedJobs} / {analytics.operations.failedJobs}</strong>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'cost' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.04rem' }}>Cost-to-Serve & Margin View (P1)</h2>
              <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: 'var(--slate-600)' }}>
                Estimated monthly SMS + storage cost per organization. Orgs at or above{' '}
                <strong>{costData?.unitCosts.highCostAlertPct ?? 40}%</strong> cost-to-price are flagged.
              </p>
            </div>
            <StatusChip tone="info" label="Metering Active" />
          </div>
          {!costData || costData.organizations.length === 0 ? (
            <EmptyState icon={Coins} title="No metering rows yet" description="Active organizations with subscriptions appear here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Organization</th>
                    <th>Plan</th>
                    <th>Revenue</th>
                    <th>SMS Sent</th>
                    <th>Storage</th>
                    <th>Est. Cost</th>
                    <th>Margin</th>
                    <th>Cost %</th>
                  </tr>
                </thead>
                <tbody>
                  {costData.organizations.map((row) => (
                    <tr key={row.organizationId}>
                      <td><strong>{row.organizationName}</strong></td>
                      <td><code>{row.planCode}</code></td>
                      <td className="tabular-nums">{formatPhp(row.revenueCentavos)}</td>
                      <td className="tabular-nums">{row.smsSent}</td>
                      <td className="tabular-nums">{row.storageGb.toFixed(2)} GB</td>
                      <td className="tabular-nums">{formatPhp(row.estimatedCostCentavos)}</td>
                      <td className="tabular-nums" style={{ fontWeight: 700, color: row.marginCentavos >= 0 ? 'var(--status-success-ink)' : 'var(--status-danger-ink)' }}>
                        {formatPhp(row.marginCentavos)}
                      </td>
                      <td>
                        <StatusChip
                          tone={row.flaggedHighCost ? 'danger' : 'success'}
                          label={`${row.costToPricePct}%${row.flaggedHighCost ? ' HIGH' : ''}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'monitor' && monitorData && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.04rem' }}>Platform Monitor (Aggregates Only — Zero Member PII)</h2>
              <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: 'var(--slate-600)' }}>
                Neon API Metrics: <strong>{monitorData.neonMetricsStatus}</strong> · Looking and deleting are separate permissions.
              </p>
            </div>
            <StatusChip tone={monitorData.neonMetricsStatus === 'configured' ? 'success' : 'neutral'} label={`Neon: ${monitorData.neonMetricsStatus}`} />
          </div>
          <div className="grid-4" style={{ marginBottom: 14 }}>
            <div className="stat-card" style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)' }}>
              <div className="stat-label">DB Size</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>{formatBytes(monitorData.databaseSizeBytes)}</div>
            </div>
            <div className="stat-card" style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)' }}>
              <div className="stat-label">Object Storage</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>{formatBytes(monitorData.objectStorageBytes)}</div>
              <div className="stat-meta">{monitorData.objectFileCount} file(s)</div>
            </div>
            <div className="stat-card" style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)' }}>
              <div className="stat-label">Pending / Failed Jobs</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>{monitorData.pendingOrFailedJobs}</div>
            </div>
            <div className="stat-card" style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)' }}>
              <div className="stat-label">Closure Requests</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>{monitorData.pendingClosureRequests}</div>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Lifecycle</th>
                  <th>Storage</th>
                  <th>Members (count)</th>
                </tr>
              </thead>
              <tbody>
                {monitorData.largestOrganizations.map((org) => (
                  <tr key={org.organizationId}>
                    <td><strong>{org.organizationName}</strong></td>
                    <td><StatusChip tone={org.lifecycleStatus === 'active' ? 'success' : 'warning'} label={org.lifecycleStatus} /></td>
                    <td className="tabular-nums">{org.storageGb.toFixed(2)} GB</td>
                    <td className="tabular-nums">{org.memberCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'integrations' && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Integration Matrix (Mock Adapters Explicitly Labeled)</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Category</th>
                  <th>Driver</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {integrations.map((i) => (
                  <tr key={i.providerKey}>
                    <td><strong>{i.displayName}</strong><br /><code style={{ fontSize: '0.75rem' }}>{i.providerKey}</code></td>
                    <td><code>{i.category}</code></td>
                    <td><code>{i.driverName}</code></td>
                    <td>{i.isMockAdapter ? <StatusChip tone="warning" label="Mock Dev Stub" /> : <StatusChip tone="success" label="Real Adapter" />}</td>
                    <td>
                      <StatusChip
                        tone={i.status === 'operational' ? 'success' : i.status === 'configured' ? 'info' : 'neutral'}
                        label={i.status}
                      />
                    </td>
                    <td style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>
                      {String(i.settings.note ?? i.settings.region ?? '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'jobs' && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Persistent Platform Job Queue</h2>
          {jobs.length === 0 ? (
            <EmptyState icon={Server} title="No persistent jobs recorded" description="Backup inventories, deletions, and async control-plane tasks appear here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Created</th>
                    <th>Job Name</th>
                    <th>Status</th>
                    <th>Attempts</th>
                    <th>Error</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => (
                    <tr key={j.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>{new Date(j.createdAt).toLocaleString()}</td>
                      <td><code>{j.jobName}</code></td>
                      <td>
                        <StatusChip
                          tone={j.status === 'completed' ? 'success' : j.status === 'failed' ? 'danger' : 'warning'}
                          label={j.status}
                        />
                      </td>
                      <td>{j.attempts} / {j.maxAttempts}</td>
                      <td style={{ fontSize: '0.8rem', color: 'var(--status-danger-ink)' }}>{j.lastError ?? '—'}</td>
                      <td>
                        {j.status === 'failed' && j.attempts < j.maxAttempts && (
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleRetryJob(j.id)}>
                            <RefreshCw size={13} aria-hidden="true" /> Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
