import {
  formatCentavos,
  type AnalyticsPeriod,
  type BusinessAnalyticsDto,
} from '@gympulse/shared';
import {
  Activity,
  BarChart3,
  Clock,
  CreditCard,
  Download,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { PlanBadge } from '../components/PlanBadge';
import { UpgradeGateCard } from '../components/UpgradeGateCard';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

const PERIODS: Array<[AnalyticsPeriod, string]> = [
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['yearly', 'Yearly'],
];

export function AnalyticsPage() {
  const { auth, selectedBranchId } = useAuth();
  const [period, setPeriod] = useState<AnalyticsPeriod>('monthly');
  const [data, setData] = useState<BusinessAnalyticsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ period });
    if (selectedBranchId !== 'ALL') params.set('branchId', selectedBranchId);
    apiRequest<{ data: BusinessAnalyticsDto }>(`/analytics/overview?${params.toString()}`)
      .then((res) => setData(res.data))
      .catch((err) =>
        setError(err instanceof ApiClientError ? err.message : 'Unable to load analytics'),
      )
      .finally(() => setLoading(false));
  }, [period, selectedBranchId]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <BarChart3 size={23} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>{data?.insightsLevel === 'solo_value' ? 'Value Report' : 'GYMPULSE Insights'}</span>
          </h1>
          <p className="page-subtitle">
            {data?.insightsLevel === 'solo_value'
              ? 'Essential monthly renewals recovered, member snapshot, and CSV export included in Solo Gym.'
              : data?.insightsLevel === 'basic'
                ? 'Basic organization and branch insights included in Multi-Branch.'
                : 'Full financial intelligence, operating profit, and multi-branch performance.'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="filter-chips" style={{ marginBottom: 0 }}>
            {PERIODS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`filter-chip ${period === key ? 'active' : ''}`}
                onClick={() => setPeriod(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <a
            href={`/api/v1/analytics/export?period=${period}${selectedBranchId !== 'ALL' ? `&branchId=${selectedBranchId}` : ''}`}
            className="btn btn-secondary btn-sm"
            download
          >
            <Download size={14} aria-hidden="true" /> Export CSV
          </a>
        </div>
      </div>

      <ErrorBanner message={error} />

      {loading && !data ? (
        <LoadingState label="Calculating organization analytics..." />
      ) : data ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: '0.82rem', color: 'var(--slate-500)', marginBottom: 14 }}>
            <span>Range: <strong>{data.fromDate}</strong> to <strong>{data.toDate}</strong></span>
            {auth?.subscription && (
              <PlanBadge
                code={auth.subscription.planCode}
                label={`${auth.subscription.planName} · ${data.insightsLevel === 'advanced' ? 'Advanced' : data.insightsLevel === 'basic' ? 'Basic' : 'Value Report'}`}
                color={auth.subscription.badgeColor}
              />
            )}
          </div>

          {data.valueReport && (
            <div className="hero-plan-card" style={{ marginBottom: 18 }}>
              <div className="hero-plan-top">
                <div>
                  <div className="hero-plan-kicker">One-Number Value Report</div>
                  <h2 className="hero-plan-name" style={{ fontSize: '2rem' }}>
                    {data.valueReport.renewalsRecoveredThisMonth} Renewal{data.valueReport.renewalsRecoveredThisMonth === 1 ? '' : 's'} Recovered
                  </h2>
                  <div className="hero-plan-meta">
                    <span>
                      Recovered Revenue: <strong>{formatCentavos(data.valueReport.recoveredRevenueCentavos, data.currencyCode)}</strong>
                    </span>
                    <span>·</span>
                    <span>Included on every GYMPULSE plan</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {data.alerts && data.alerts.length > 0 && (
            <div className="card" style={{ marginBottom: 18 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.02rem' }}>Operational Alerts & Recommended Actions</h2>
              <div style={{ display: 'grid', gap: 8 }}>
                {data.alerts.map((al) => (
                  <div key={al.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: 10, borderRadius: 8, border: '1px solid var(--slate-200)', flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{al.title}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)' }}>{al.description}</div>
                    </div>
                    <Link to={al.actionPath} className="btn btn-secondary btn-sm">{al.actionLabel}</Link>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Member Analytics */}
          <h2 style={{ margin: '0 0 10px', fontSize: '1.02rem' }}>Member Analytics</h2>
          <div className="grid-4">
            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Total Registered</span>
                <span className="stat-icon" aria-hidden="true"><Users size={17} /></span>
              </div>
              <div className="stat-value">{data.members.totalRegistered}</div>
              <div className="stat-meta">{data.members.newInPeriod} new this period</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Active Members</div>
              <div className="stat-value">{data.members.active}</div>
              <div className="stat-meta">{data.members.retentionPct}% active retention</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Expired / Inactive</div>
              <div className="stat-value">{data.members.expired}</div>
              <div className="stat-meta">{data.members.inactive} no visit in 30d</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Plan Assignments</div>
              <div className="stat-value">{data.members.renewalsInPeriod}</div>
              <div className="stat-meta">New / renewed in period</div>
            </div>
          </div>

          {/* Attendance Analytics */}
          <h2 style={{ margin: '10px 0 10px', fontSize: '1.02rem' }}>Attendance Analytics</h2>
          <div className="grid-4">
            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Unique Visitors</span>
                <span className="stat-icon stat-icon-neutral" aria-hidden="true"><Users size={17} /></span>
              </div>
              <div className="stat-value">{data.attendance.uniqueVisitors}</div>
              <div className="stat-meta">Distinct members attending</div>
            </div>
            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Total Sessions</span>
                <span className="stat-icon" aria-hidden="true"><Activity size={17} /></span>
              </div>
              <div className="stat-value">{data.attendance.totalSessions}</div>
              <div className="stat-meta">{data.attendance.avgDailyVisitors} avg sessions/day</div>
            </div>
            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Peak Traffic</span>
                <span className="stat-icon stat-icon-neutral" aria-hidden="true"><Clock size={17} /></span>
              </div>
              <div className="stat-value" style={{ fontSize: '1.28rem' }}>
                {data.attendance.peakDayOfWeek ?? '—'}
              </div>
              <div className="stat-meta">
                Peak hour:{' '}
                {data.attendance.peakHour !== null ? `${String(data.attendance.peakHour).padStart(2, '0')}:00` : '—'}
              </div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Consistency</div>
              <div className="stat-value">{data.attendance.consistencyPct}%</div>
              <div className="stat-meta">Share of days with valid visits</div>
            </div>
          </div>

          {/* Financial Analytics */}
          {data.insightsLevel === 'solo_value' ? (
            <UpgradeGateCard
              requiredPlan="multi_branch"
              currentPlanName={auth?.subscription?.planName}
              title="Unlock Multi-Branch & Revenue Insights"
              description="Solo Gym includes the monthly Value Report, basic member/attendance counts, and CSV export. Upgrade to unlock full analytics and branch comparisons."
              features={[
                'Multi-branch dashboard & side-by-side branch comparison',
                'Gross & Net Revenue trends and package popularity',
                'Cross-branch member transfers & online payments',
                '30-day standard audit log & custom staff roles',
              ]}
            />
          ) : (
            <>
              <h2 style={{ margin: '10px 0 10px', fontSize: '1.02rem' }}>Financial Analytics</h2>
              <div className={data.insightsLevel === 'advanced' ? 'grid-4' : 'grid-2'}>
                <div className="card stat-card">
                  <div className="stat-card-top">
                    <span className="stat-label">Gross Revenue</span>
                    <span className="stat-icon stat-icon-neutral" aria-hidden="true"><CreditCard size={17} /></span>
                  </div>
                  <div className="stat-value" style={{ fontSize: '1.35rem' }}>
                    {formatCentavos(data.finance.grossRevenueCentavos, data.currencyCode)}
                  </div>
                  <div className="stat-meta">
                    Refunds: −{formatCentavos(data.finance.refundsCentavos, data.currencyCode)}
                  </div>
                </div>
                <div className="card stat-card">
                  <div className="stat-label">Net Revenue</div>
                  <div className="stat-value" style={{ fontSize: '1.35rem' }}>
                    {formatCentavos(data.finance.netRevenueCentavos, data.currencyCode)}
                  </div>
                  <div className="stat-meta">
                    {data.insightsLevel === 'advanced'
                      ? `Rev/active: ${formatCentavos(data.finance.revenuePerActiveMemberCentavos, data.currencyCode)}`
                      : 'Gross revenue minus refunds'}
                  </div>
                </div>
                {data.insightsLevel === 'advanced' && (
                  <>
                    <div className="card stat-card">
                      <div className="stat-card-top">
                        <span className="stat-label">Operating Profit</span>
                        <span className="stat-icon" aria-hidden="true"><TrendingUp size={17} /></span>
                      </div>
                      <div className="stat-value" style={{ fontSize: '1.35rem' }}>
                        {formatCentavos(data.finance.operatingProfitCentavos, data.currencyCode)}
                      </div>
                      <div className="stat-meta">
                        Expenses: −{formatCentavos(data.finance.operatingExpensesCentavos, data.currencyCode)}
                      </div>
                    </div>
                    <div className="card stat-card">
                      <div className="stat-label">Outstanding Balances</div>
                      <div className="stat-value" style={{ fontSize: '1.35rem' }}>
                        {formatCentavos(data.finance.outstandingPendingCentavos, data.currencyCode)}
                      </div>
                      <div className="stat-meta">
                        {data.finance.outstandingPendingCount} pending payment(s)
                      </div>
                    </div>
                  </>
                )}
              </div>

              {data.insightsLevel === 'basic' && (
                <UpgradeGateCard
                  requiredPlan="enterprise"
                  currentPlanName={auth?.subscription?.planName}
                  title="Unlock Enterprise Profit Intelligence"
                  description="Operating Profit, Expense breakdowns, Revenue per Active Member, and Franchise Governance are available on Enterprise."
                  features={[
                    'Operating Expenses & Operating Profit per branch',
                    'Revenue per Active Member & advanced retention intelligence',
                    'Brand & Franchise governance with cross-org aggregate reporting',
                    'Unlimited audit log retention, API access & priority support',
                  ]}
                />
              )}

              <div className="grid-2">
                {/* Branch Performance */}
                <div className="card">
                  <h2 style={{ marginTop: 0, fontSize: '1.02rem' }}>Branch Comparison</h2>
                  {data.finance.byBranch.length === 0 ? (
                    <EmptyState title="No branches found" description="Add a branch to view comparisons." />
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Branch</th>
                            <th>Unique / Visits</th>
                            <th>Net Rev</th>
                            {data.insightsLevel === 'advanced' && <th>Profit</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {data.finance.byBranch.map((br) => {
                            const att = data.attendance.byBranch.find((a) => a.branchId === br.branchId);
                            return (
                              <tr key={br.branchId}>
                                <td><strong>{br.branchName}</strong></td>
                                <td className="tabular-nums">
                                  {att?.uniqueVisitors ?? 0} / {att?.totalSessions ?? 0}
                                </td>
                                <td className="tabular-nums">
                                  {formatCentavos(br.netRevenueCentavos, data.currencyCode)}
                                </td>
                                {data.insightsLevel === 'advanced' && (
                                  <td className="tabular-nums">
                                    {formatCentavos(br.operatingProfitCentavos, data.currencyCode)}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Package Popularity */}
                <div className="card">
                  <h2 style={{ marginTop: 0, fontSize: '1.02rem' }}>Package Popularity</h2>
                  {data.packagePopularity.length === 0 ? (
                    <EmptyState title="No plans yet" description="Create membership plans to track popularity." />
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Plan</th>
                            <th>Duration</th>
                            <th>Active</th>
                            <th>Total Assigned</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.packagePopularity.map((pkg) => (
                            <tr key={pkg.planId}>
                              <td><strong>{pkg.planName}</strong></td>
                              <td><StatusChip tone="neutral" label={pkg.durationType} /></td>
                              <td className="tabular-nums"><strong>{pkg.activeCount}</strong></td>
                              <td className="tabular-nums">{pkg.totalAssigned}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
