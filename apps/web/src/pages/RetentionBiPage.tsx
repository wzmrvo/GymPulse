import { formatCentavos as formatPhpCentavos } from '@gympulse/shared';
import { Bell, RefreshCw, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState } from '../components/StateViews';
import { UpgradeGateCard } from '../components/UpgradeGateCard';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

interface RetentionSettings {
  attendanceGapDays: number;
  expiringWindowDays: number;
  quietHoursStart: number;
  quietHoursEnd: number;
}

interface AtRiskResponse {
  ruleSource: string;
  thresholds: { attendanceGapDays: number; expiringWindowDays: number };
  asOfDate: string;
  atRiskMembers: Array<{
    memberId: string;
    gymId: string;
    fullName: string;
    branchId: string;
    riskReason: string;
    daysSinceLastVisit: number | null;
    expiringDate: string | null;
    suggestedAction: 'membership_expiring' | 'inactive_member';
    canSms: boolean;
  }>;
}

interface RecoveryResponse {
  asOfDate: string;
  overdueInstallments: Array<{
    itemId: string;
    planId: string;
    memberId: string;
    memberName: string;
    branchId: string;
    dueDate: string;
    owedCentavos: number;
  }>;
  lapsedMembers: Array<{
    memberId: string;
    memberName: string;
    branchId: string;
    lastEndDate: string;
    estimatedRenewalCentavos: number;
  }>;
  overdueReceivablesCentavos: number;
  lapsedPotentialCentavos: number;
  totalRecoverableCentavos: number;
  methodNote: string;
}

interface BiResponse {
  scope: 'basic' | 'cross_branch';
  asOfDate: string;
  windowDays: number;
  revenueByBranch: Array<{ branchId: string; branchName: string; grossCentavos: number; paymentCount: number }>;
  totalGrossCentavos: number;
  newMembers: number;
  churnedMembers: number;
  paymentMethodMix: Array<{ method: string; totalCentavos: number; paymentCount: number }>;
}

const REASON_LABELS: Record<string, string> = {
  expiring_and_inactive: 'Expiring & Inactive',
  expiring_soon: 'Expiring Soon',
  attendance_gap: 'Attendance Gap',
};

export function RetentionBiPage() {
  const { auth, selectedBranchId } = useAuth();
  const [tab, setTab] = useState<'retention' | 'recovery' | 'bi'>('retention');
  const [settings, setSettings] = useState<RetentionSettings | null>(null);
  const [atRisk, setAtRisk] = useState<AtRiskResponse | null>(null);
  const [recovery, setRecovery] = useState<RecoveryResponse | null>(null);
  const [bi, setBi] = useState<BiResponse | null>(null);
  const [biDays, setBiDays] = useState<30 | 90>(30);
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [sendingMemberId, setSendingMemberId] = useState<string | null>(null);
  const [confirmRemind, setConfirmRemind] = useState<{
    memberId: string;
    memberName: string;
    eventType: 'payment_due' | 'payment_overdue' | 'membership_expiring' | 'inactive_member';
    channel: 'sms' | 'in_app';
    recipientCount: number;
    eligibleSmsCount: number;
    creditsNeeded: number;
    quietHoursActive: boolean;
  } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const isOwner = auth?.role === 'owner';
  const subSummary = auth?.subscription ?? null;
  const hasCrossBranchBi = Boolean(
    subSummary?.entitlements?.multi_branch_dashboard || subSummary?.entitlements?.advanced_analytics,
  );
  const branchQuery = selectedBranchId && selectedBranchId !== 'ALL' ? `?branchId=${encodeURIComponent(selectedBranchId)}` : '';

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [sRes, rRes, recRes, biRes] = await Promise.all([
        apiRequest<{ data: RetentionSettings }>('/retention/settings'),
        apiRequest<{ data: AtRiskResponse }>(`/retention/at-risk${branchQuery}`),
        apiRequest<{ data: RecoveryResponse }>(`/retention/recovery${branchQuery}`),
        apiRequest<{ data: BiResponse }>(
          `/analytics/v5-bi?days=${biDays}&scope=${hasCrossBranchBi ? 'cross_branch' : 'basic'}`,
        ),
      ]);
      setSettings(sRes.data);
      setAtRisk(rRes.data);
      setRecovery(recRes.data);
      setBi(biRes.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load retention and BI insights');
    } finally {
      setLoading(false);
    }
  }, [biDays, branchQuery, hasCrossBranchBi]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const saveSettings = async () => {
    if (!settings) return;
    setSavingSettings(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/retention/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setNotice('Retention thresholds updated.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update retention thresholds');
    } finally {
      setSavingSettings(false);
    }
  };

  const requestReminderPreview = async (
    memberId: string,
    memberName: string,
    eventType: 'payment_due' | 'payment_overdue' | 'membership_expiring' | 'inactive_member',
    canSms: boolean,
  ) => {
    setSendingMemberId(memberId);
    setError('');
    setNotice('');
    const channel: 'sms' | 'in_app' = canSms ? 'sms' : 'in_app';
    try {
      const preview = await apiRequest<{
        data: {
          dryRun: boolean;
          recipientCount: number;
          eligibleSmsCount: number;
          creditsNeeded: number;
          quietHoursActive: boolean;
        };
      }>('/retention/remind', {
        method: 'POST',
        body: JSON.stringify({ memberId, eventType, channel, confirm: false }),
      });
      setConfirmRemind({
        memberId,
        memberName,
        eventType,
        channel,
        recipientCount: preview.data.recipientCount,
        eligibleSmsCount: preview.data.eligibleSmsCount,
        creditsNeeded: preview.data.creditsNeeded,
        quietHoursActive: preview.data.quietHoursActive,
      });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to preview reminder');
    } finally {
      setSendingMemberId(null);
    }
  };

  const confirmAndSendReminder = async () => {
    if (!confirmRemind) return;
    setSendingMemberId(confirmRemind.memberId);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ data: { status: string; replayed: boolean; suppressedReason: string | null } }>(
        '/retention/remind',
        {
          method: 'POST',
          body: JSON.stringify({
            memberId: confirmRemind.memberId,
            eventType: confirmRemind.eventType,
            channel: confirmRemind.channel,
            confirm: true,
          }),
        },
      );
      setNotice(
        res.data.replayed
          ? 'Already queued today for this member (duplicate skipped).'
          : `Reminder queued (${res.data.status.replace(/_/g, ' ')}${res.data.suppressedReason ? ` · ${res.data.suppressedReason}` : ''}).`,
      );
      setConfirmRemind(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to queue reminder');
    } finally {
      setSendingMemberId(null);
    }
  };

  if (loading) return <LoadingState label="Loading retention, recovery & BI..." />;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Retention, Recovery & BI</h1>
          <p className="page-subtitle">Rule-based member risk detection, overdue payment recovery, and revenue breakdown (Asia/Manila).</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadAll()}>
          <RefreshCw size={14} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      <ErrorBanner message={error} />
      {notice && <div className="alert alert-success">{notice}</div>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn btn-sm ${tab === 'retention' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setTab('retention')}
        >
          At-Risk Members ({atRisk?.atRiskMembers.length ?? 0})
        </button>
        <button
          type="button"
          className={`btn btn-sm ${tab === 'recovery' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setTab('recovery')}
        >
          Revenue Recovery ({formatPhpCentavos(recovery?.overdueReceivablesCentavos ?? 0)} owed)
        </button>
        <button
          type="button"
          className={`btn btn-sm ${tab === 'bi' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setTab('bi')}
        >
          BI Overview
        </button>
      </div>

      {tab === 'retention' && (
        <div key="retention" className="tab-panel-enter" style={{ display: 'grid', gap: 16 }}>
          {settings && isOwner && (
            <div className="card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
              <label style={{ display: 'grid', gap: 4, fontSize: '0.82rem' }}>
                Attendance Gap Threshold (days)
                <input
                  type="number"
                  min={3}
                  max={180}
                  className="input"
                  style={{ width: 120 }}
                  value={settings.attendanceGapDays}
                  onChange={(e) => setSettings({ ...settings, attendanceGapDays: Number(e.target.value) || 14 })}
                />
              </label>
              <label style={{ display: 'grid', gap: 4, fontSize: '0.82rem' }}>
                Expiring Soon Window (days)
                <input
                  type="number"
                  min={1}
                  max={60}
                  className="input"
                  style={{ width: 120 }}
                  value={settings.expiringWindowDays}
                  onChange={(e) => setSettings({ ...settings, expiringWindowDays: Number(e.target.value) || 7 })}
                />
              </label>
              <button type="button" className="btn btn-primary btn-sm" disabled={savingSettings} onClick={() => void saveSettings()}>
                {savingSettings ? 'Saving...' : 'Save Thresholds'}
              </button>
            </div>
          )}

          <div className="card">
            {!atRisk || atRisk.atRiskMembers.length === 0 ? (
              <EmptyState title="No at-risk members flagged" description="All active members checked in recently and have no expiring plans inside the threshold." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Gym ID</th>
                      <th>Reason</th>
                      <th>Days Inactive</th>
                      <th>Expiring Date</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {atRisk.atRiskMembers.map((m) => (
                      <tr key={m.memberId}>
                        <td style={{ fontWeight: 600 }}>{m.fullName}</td>
                        <td><code>{m.gymId}</code></td>
                        <td><span className="badge badge-amber">{REASON_LABELS[m.riskReason] ?? m.riskReason}</span></td>
                        <td>{m.daysSinceLastVisit === null ? 'No visits yet' : `${m.daysSinceLastVisit}d`}</td>
                        <td>{m.expiringDate ?? '—'}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={sendingMemberId === m.memberId}
                            onClick={() => void requestReminderPreview(m.memberId, m.fullName, m.suggestedAction, m.canSms)}
                          >
                            <Bell size={13} aria-hidden="true" />
                            <span>{sendingMemberId === m.memberId ? 'Queueing...' : m.canSms ? 'Send SMS' : 'Queue In-App'}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'recovery' && recovery && (
        <div key="recovery" className="tab-panel-enter" style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <div className="card" style={{ borderLeft: '3px solid var(--status-danger-ink)' }}>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Overdue Installment Balances (Real Owed)
              </div>
              <div style={{ fontSize: '1.45rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>
                {formatPhpCentavos(recovery.overdueReceivablesCentavos)}
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--slate-500)', marginTop: 4 }}>
                Unpaid amounts past due date on active installment schedules.
              </div>
            </div>
            <div className="card" style={{ borderLeft: '3px solid var(--slate-400)' }}>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Lapsed-Member Renewal Estimate (Projected Only)
              </div>
              <div style={{ fontSize: '1.45rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>
                {formatPhpCentavos(recovery.lapsedPotentialCentavos)}
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--slate-500)', marginTop: 4 }}>
                Estimate based on expired members' last plan price — NOT owed and NOT revenue.
              </div>
            </div>
          </div>

          <div className="card">
            <h2 style={{ fontSize: '0.98rem', margin: '0 0 10px' }}>Overdue Installments ({recovery.overdueInstallments.length})</h2>
            {recovery.overdueInstallments.length === 0 ? (
              <EmptyState title="No overdue installments" description="All scheduled installment items are paid or not yet due." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Member</th><th>Due Date</th><th>Amount Owed</th><th>Action</th></tr></thead>
                  <tbody>
                    {recovery.overdueInstallments.map((it) => (
                      <tr key={it.itemId}>
                        <td style={{ fontWeight: 600 }}>{it.memberName}</td>
                        <td>{it.dueDate}</td>
                        <td style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{formatPhpCentavos(it.owedCentavos)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={sendingMemberId === it.memberId}
                            onClick={() => void requestReminderPreview(it.memberId, it.memberName, 'payment_overdue', true)}
                          >
                            <Bell size={13} aria-hidden="true" />
                            <span>Send Reminder</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <h2 style={{ fontSize: '0.98rem', margin: '0 0 4px' }}>Lapsed Members — Projected Estimate ({recovery.lapsedMembers.length})</h2>
            <p style={{ fontSize: '0.78rem', color: 'var(--slate-500)', margin: '0 0 10px' }}>
              Estimated from each expired member's previous plan price. Separate from real overdue balances above.
            </p>
            {recovery.lapsedMembers.length === 0 ? (
              <EmptyState title="No lapsed members" description="No expired members waiting for renewal outreach." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Member</th><th>Last End Date</th><th>Est. Renewal</th><th>Action</th></tr></thead>
                  <tbody>
                    {recovery.lapsedMembers.map((m) => (
                      <tr key={m.memberId}>
                        <td style={{ fontWeight: 600 }}>{m.memberName}</td>
                        <td>{m.lastEndDate}</td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>{formatPhpCentavos(m.estimatedRenewalCentavos)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={sendingMemberId === m.memberId}
                            onClick={() => void requestReminderPreview(m.memberId, m.memberName, 'membership_expiring', true)}
                          >
                            <Bell size={13} aria-hidden="true" />
                            <span>Remind Renewal</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'bi' && bi && (
        <div key="bi" className="tab-panel-enter" style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <TrendingUp size={17} aria-hidden="true" />
              <strong>{hasCrossBranchBi ? 'Cross-Branch BI Summary' : 'Basic Single-Branch BI Summary'}</strong>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className={`btn btn-sm ${biDays === 30 ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setBiDays(30)}>Last 30d</button>
              <button type="button" className={`btn btn-sm ${biDays === 90 ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setBiDays(90)}>Last 90d</button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <div className="card">
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>Gross Revenue ({bi.windowDays}d)</div>
              <div style={{ fontSize: '1.45rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{formatPhpCentavos(bi.totalGrossCentavos)}</div>
            </div>
            <div className="card">
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>New Members</div>
              <div style={{ fontSize: '1.45rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{bi.newMembers}</div>
            </div>
            <div className="card">
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>Churned Members</div>
              <div style={{ fontSize: '1.45rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{bi.churnedMembers}</div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 12 }}>
            <div className="card">
              <h2 style={{ fontSize: '0.96rem', margin: '0 0 10px' }}>Revenue by Branch</h2>
              {bi.revenueByBranch.length === 0 ? (
                <EmptyState title="No confirmed revenue yet" description="Confirmed payments inside this window appear here." />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Branch</th><th>Payments</th><th>Gross Revenue</th></tr></thead>
                    <tbody>
                      {bi.revenueByBranch.map((b) => (
                        <tr key={b.branchId}>
                          <td>{b.branchName}</td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>{b.paymentCount}</td>
                          <td style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{formatPhpCentavos(b.grossCentavos)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card">
              <h2 style={{ fontSize: '0.96rem', margin: '0 0 10px' }}>Payment Method Mix</h2>
              {bi.paymentMethodMix.length === 0 ? (
                <EmptyState title="No confirmed payments" description="Payment method breakdown populates after payments are confirmed." />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Method</th><th>Count</th><th>Total</th></tr></thead>
                    <tbody>
                      {bi.paymentMethodMix.map((pm) => (
                        <tr key={pm.method}>
                          <td style={{ textTransform: 'capitalize' }}>{pm.method.replace(/_/g, ' ')}</td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>{pm.paymentCount}</td>
                          <td style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{formatPhpCentavos(pm.totalCentavos)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {!hasCrossBranchBi && (
            <UpgradeGateCard
              requiredPlan="multi_branch"
              title="Unlock Cross-Branch BI Comparison"
              description="Compare revenue, churn, and payment mix side-by-side across all branches in your organization."
              currentPlanName={subSummary?.planName}
              features={[
                'Side-by-side branch revenue and payment volume',
                'Consolidated multi-branch new vs. churned trends',
                'Plan-gated backend analytics entitlement enforcement',
              ]}
            />
          )}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmRemind)}
        title="Confirm Reminder Send"
        description={
          confirmRemind
            ? `Queue reminder for ${confirmRemind.memberName}? Recipients: ${confirmRemind.recipientCount} · SMS credits needed: ${confirmRemind.creditsNeeded}${confirmRemind.quietHoursActive ? ' (Quiet hours active — queued until morning, 0 credits debited now).' : '.'}`
            : ''
        }
        confirmLabel="Confirm & Queue"
        busy={Boolean(confirmRemind && sendingMemberId === confirmRemind.memberId)}
        onConfirm={() => void confirmAndSendReminder()}
        onCancel={() => setConfirmRemind(null)}
      />
    </div>
  );
}
