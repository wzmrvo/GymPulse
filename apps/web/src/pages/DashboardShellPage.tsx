import {
  formatCentavos,
  type AttendanceSessionDto,
  type CursorPage,
  type DashboardSummaryDto,
  type GymRankLeaderboardDto,
} from '@gympulse/shared';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CalendarClock,
  CheckCircle2,
  Circle,
  CreditCard,
  QrCode,
  TrendingUp,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  EmptyState,
  ErrorBanner,
  InitialsAvatar,
  LoadingState,
  StatusChip,
} from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

export function DashboardShellPage() {
  const { auth, selectedBranchId } = useAuth();
  const [summary, setSummary] = useState<DashboardSummaryDto | null>(null);
  const [recentSessions, setRecentSessions] = useState<AttendanceSessionDto[]>([]);
  const [gymRank, setGymRank] = useState<GymRankLeaderboardDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [checklistExpanded, setChecklistExpanded] = useState(false);

  const isSuperAdmin = auth?.role === 'super_admin';
  const isStaff = auth?.role === 'staff';

  useEffect(() => {
    if (!auth || isSuperAdmin || isStaff) return;
    setLoading(true);
    setError('');
    const qs = selectedBranchId !== 'ALL' ? `?branchId=${selectedBranchId}` : '';
    const attQs =
      selectedBranchId !== 'ALL'
        ? `?branchId=${selectedBranchId}&limit=5`
        : '?limit=5';
    Promise.all([
      apiRequest<{ data: DashboardSummaryDto }>(`/dashboard/summary${qs}`),
      apiRequest<CursorPage<AttendanceSessionDto>>(`/attendance${attQs}`).catch(() => ({
        data: [] as AttendanceSessionDto[],
        page: { has_more: false, next_cursor: null },
      })),
      apiRequest<{ data: GymRankLeaderboardDto }>('/gymrank/leaderboard?period=monthly&category=visits')
        .then((res) => res.data)
        .catch(() => null),
    ])
      .then(([sumRes, attRes, rankData]) => {
        setSummary(sumRes.data);
        setRecentSessions(attRes.data);
        setGymRank(rankData);
      })
      .catch((err) =>
        setError(err instanceof ApiClientError ? err.message : 'Unable to load dashboard'),
      )
      .finally(() => setLoading(false));
  }, [auth, isSuperAdmin, isStaff, selectedBranchId]);

  if (!auth) return null;

  if (isStaff) {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Front Desk</h1>
            <p className="page-subtitle">
              Quick scanner-first actions for {auth.organization?.name}.
            </p>
          </div>
          <StatusChip tone="success" label="Staff Mode" />
        </div>
        <div className="grid-2">
          <Link to="/attendance" className="card card-interactive">
            <div className="stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Primary Action</span>
                <span className="stat-icon" aria-hidden="true">
                  <QrCode size={18} />
                </span>
              </div>
              <div className="stat-value" style={{ fontSize: '1.3rem', color: 'var(--primary-700)' }}>
                Check-In / Check-Out
              </div>
              <p className="stat-meta" style={{ margin: 0 }}>
                QR scan, manual Gym ID fallback, and offline queue.
              </p>
            </div>
          </Link>
          <Link to="/members" className="card card-interactive">
            <div className="stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Lookup & Registration</span>
                <span className="stat-icon stat-icon-neutral" aria-hidden="true">
                  <Users size={18} />
                </span>
              </div>
              <div className="stat-value" style={{ fontSize: '1.3rem' }}>
                Members & Digital ID
              </div>
              <p className="stat-meta" style={{ margin: 0 }}>
                Register members and issue or print Gym ID cards.
              </p>
            </div>
          </Link>
        </div>
      </div>
    );
  }

  if (loading && !summary) return <LoadingState label="Loading dashboard..." />;

  const ob = summary?.onboarding;
  const steps = ob
    ? [
        { done: ob.profileComplete, label: 'Complete gym profile & address', to: '/organization' },
        { done: ob.hasPlan, label: 'Create your first membership plan', to: '/memberships' },
        { done: ob.hasPaymentMethod, label: 'Configure accepted payment methods', to: '/organization' },
        { done: ob.hasFirstMember, label: 'Register your first member', to: '/members' },
        { done: ob.hasFirstQr, label: 'Issue first Digital Gym ID / QR', to: '/members' },
        { done: ob.hasFirstCheckIn, label: 'Perform first QR or ID check-in', to: '/attendance' },
        { done: ob.hasFirstPayment, label: 'Confirm your first payment', to: '/finance' },
      ]
    : [];
  const completedCount = steps.filter((s) => s.done).length;
  const allComplete = steps.length > 0 && completedCount === steps.length;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{auth.organization?.name}</h1>
          <p className="page-subtitle">Live daily operations & financial snapshot.</p>
        </div>
        <StatusChip tone={allComplete ? 'success' : 'info'} label={allComplete ? 'Studio Ready' : `Setup ${completedCount}/${steps.length}`} />
      </div>

      {/* Quick Actions Strip */}
      <div className="quick-actions" aria-label="Quick studio actions">
        <Link to="/attendance" className="quick-action-btn quick-action-btn-primary">
          <QrCode size={17} aria-hidden="true" />
          <span>Check-In / Out</span>
        </Link>
        <Link to="/members" className="quick-action-btn">
          <UserPlus size={17} aria-hidden="true" />
          <span>Add Member</span>
        </Link>
        <Link to="/finance" className="quick-action-btn">
          <CreditCard size={17} aria-hidden="true" />
          <span>Record Payment</span>
        </Link>
        <Link to="/memberships" className="quick-action-btn">
          <CalendarClock size={17} aria-hidden="true" />
          <span>Plans & Freezes</span>
        </Link>
        <Link to="/gymrank" className="quick-action-btn">
          <Trophy size={17} aria-hidden="true" />
          <span>GymRank</span>
        </Link>
      </div>

      <ErrorBanner message={error} />

      {summary && (
        <>
          {(summary.pendingOfflineReviews > 0 || summary.unfinishedSessions > 0) && (
            <div className="alert alert-info" role="status">
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <div>
                <strong>Operational Alerts:</strong>{' '}
                {summary.pendingOfflineReviews} offline scan(s) need review ·{' '}
                {summary.unfinishedSessions} unfinished session(s).{' '}
                <Link to="/attendance" style={{ fontWeight: 600 }}>
                  Open Attendance Queue
                </Link>
              </div>
            </div>
          )}

          {/* Auto-collapsed Onboarding Complete Pill */}
          {allComplete && !checklistExpanded && (
            <div className="onboarding-complete-pill">
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <CheckCircle2 size={18} aria-hidden="true" />
                <span style={{ fontWeight: 600, fontSize: '0.89rem' }}>
                  Setup Complete ({completedCount}/{steps.length}) — your studio is ready for daily operations.
                </span>
              </div>
              <button type="button" onClick={() => setChecklistExpanded(true)}>
                Show Checklist
              </button>
            </div>
          )}

          {/* Core KPI Cards */}
          <div className="grid-3">
            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Active Members</span>
                <span className="stat-icon" aria-hidden="true">
                  <Users size={18} />
                </span>
              </div>
              <div className="stat-value">{summary.activeMembers}</div>
              <div className="stat-meta">
                {summary.expiringIn7Days} expiring in next 7 days
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Today&apos;s Attendance</span>
                <span className="stat-icon stat-icon-neutral" aria-hidden="true">
                  <QrCode size={18} />
                </span>
              </div>
              <div className="stat-value">
                {summary.todayUniqueVisitors}{' '}
                <span style={{ fontSize: '0.92rem', fontWeight: 500, color: 'var(--slate-500)' }}>
                  unique
                </span>
              </div>
              <div className="stat-meta">
                {summary.todayTotalSessions} total valid session(s)
              </div>
            </div>

            <div className="card stat-card">
              <div className="stat-card-top">
                <span className="stat-label">Today&apos;s Net Revenue</span>
                <span className="stat-icon" aria-hidden="true">
                  <Banknote size={18} />
                </span>
              </div>
              <div className="stat-value">
                {formatCentavos(summary.todayFinance.netRevenueCentavos, summary.currencyCode)}
              </div>
              <div className="stat-meta" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <TrendingUp size={13} aria-hidden="true" />
                <span>
                  Operating Profit:{' '}
                  {formatCentavos(summary.todayFinance.operatingProfitCentavos, summary.currencyCode)}
                </span>
              </div>
            </div>
          </div>

          {/* GymRank Standing & Entrance QR Shortcut */}
          <div className="grid-2">
            <Link to="/gymrank" className="card card-interactive" style={{ marginBottom: 16 }}>
              <div className="stat-card">
                <div className="stat-card-top">
                  <span className="stat-label">GymRank Monthly Standing</span>
                  <span className="stat-icon" aria-hidden="true">
                    <Trophy size={17} />
                  </span>
                </div>
                {gymRank?.currentOrgEntry ? (
                  <>
                    <div className="stat-value">
                      #{gymRank.currentOrgEntry.rank}{' '}
                      <span style={{ fontSize: '0.9rem', fontWeight: 500, color: 'var(--slate-500)' }}>
                        of {gymRank.totalParticipatingGyms} gym(s)
                      </span>
                    </div>
                    <div className="stat-meta">
                      {gymRank.currentOrgEntry.validVisits} visit(s) ·{' '}
                      {gymRank.currentOrgEntry.uniqueVisitors} active visitor(s) ·{' '}
                      {gymRank.currentOrgEntry.engagementPct}% engagement
                    </div>
                  </>
                ) : (
                  <div className="stat-meta">
                    Customize your public profile & opt in on Gym Profile to compete on GymRank.
                  </div>
                )}
              </div>
            </Link>

            <Link to="/attendance" className="card card-interactive" style={{ marginBottom: 16 }}>
              <div className="stat-card">
                <div className="stat-card-top">
                  <span className="stat-label">Member Entrance QR Kiosk</span>
                  <span className="stat-icon stat-icon-neutral" aria-hidden="true">
                    <QrCode size={17} />
                  </span>
                </div>
                <div className="stat-value" style={{ fontSize: '1.22rem', color: 'var(--primary-700)' }}>
                  Self-Check-In & Plan Picker →
                </div>
                <div className="stat-meta">
                  Let walk-ins and members scan at the door to check in, pick daily/monthly plans, and check out.
                </div>
              </div>
            </Link>
          </div>

          {/* Onboarding Checklist (expanded by default only while incomplete) */}
          {(!allComplete || checklistExpanded) && (
            <div className="card">
              <div className="page-header" style={{ marginBottom: 12 }}>
                <h2 style={{ margin: 0, fontSize: '1.04rem', fontWeight: 700 }}>
                  Onboarding Checklist ({completedCount}/{steps.length})
                </h2>
                <div className="actions-row">
                  {allComplete && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setChecklistExpanded(false)}
                    >
                      Collapse
                    </button>
                  )}
                  <Link to="/help" style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                    View Guides
                  </Link>
                </div>
              </div>
              <div className="grid-2">
                {steps.map((s) => (
                  <Link key={s.label} to={s.to} className={`onboarding-step ${s.done ? 'done' : ''}`}>
                    {s.done ? (
                      <CheckCircle2 size={16} aria-hidden="true" />
                    ) : (
                      <Circle size={16} style={{ opacity: 0.45 }} aria-hidden="true" />
                    )}
                    <span>{s.label}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Live Recent Check-Ins */}
          <div className="card">
            <div className="page-header" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: '1.04rem', fontWeight: 700 }}>Recent Check-Ins</h2>
              <Link
                to="/attendance"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.84rem', fontWeight: 600 }}
              >
                <span>Open Attendance</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
            {recentSessions.length === 0 ? (
              <EmptyState
                icon={QrCode}
                title="No check-ins recorded yet"
                description="Scan a member QR code or enter their Gym ID from the Attendance page."
                action={
                  <Link to="/attendance" className="btn btn-primary btn-sm">
                    Open Scanner
                  </Link>
                }
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Method</th>
                      <th>Check-In Time</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentSessions.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <div className="member-cell">
                            <InitialsAvatar name={s.memberName} size={30} />
                            <div>
                              <div style={{ fontWeight: 600 }}>{s.memberName}</div>
                              <code style={{ fontSize: '0.72rem' }}>{s.memberGymId}</code>
                            </div>
                          </div>
                        </td>
                        <td style={{ textTransform: 'capitalize' }}>
                          {s.entryMethod.replace(/_/g, ' ')}
                          {s.isOffline ? ' (offline)' : ''}
                        </td>
                        <td style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>
                          {new Date(s.checkInAt).toLocaleString()}
                        </td>
                        <td>
                          <StatusChip
                            tone={
                              s.status === 'checked_in'
                                ? 'success'
                                : s.status === 'unfinished'
                                  ? 'warning'
                                  : s.status === 'cancelled'
                                    ? 'danger'
                                    : 'neutral'
                            }
                            label={s.status.replace(/_/g, ' ')}
                          />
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
