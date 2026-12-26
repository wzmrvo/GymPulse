import { formatCentavos } from '@gympulse/shared';
import { Bell, CalendarClock, Eye, FileText, FlaskConical, RefreshCw, RotateCcw, Save, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

interface MonitoringDashboard {
  asOfDate: string;
  expiryWindowDays: number;
  counts: Record<string, number>;
  finance: {
    revenueCollectedCentavos: number;
    refundsCentavos: number;
    outstandingInstallmentsCentavos: number;
    upcomingInstallmentsCount: number;
    overdueInstallmentsCount: number;
    pendingRenewalEstimateCentavos: number;
    mrrCentavos: number;
    annualSalesCentavos: number;
    renewalRatePct: number;
    note: string;
  };
  items: Array<{
    membershipId: string;
    memberId: string;
    gymId: string;
    memberName: string;
    branchName: string;
    planName: string;
    durationType: string;
    effectivePriceCentavos: number;
    startDate: string;
    endDate: string;
    lifecycleState: string;
    paymentArrangement: string;
    phoneMasked: string | null;
    smsEligible: boolean;
  }>;
}

interface AutomationSettings {
  automationEnabled: boolean;
  expiryReminderDays: number[];
  paymentReminderEnabled: boolean;
  installmentReminderEnabled: boolean;
  renewalConfirmationEnabled: boolean;
  expirationNoticeEnabled: boolean;
  welcomeEnabled: boolean;
  freezeNoticeEnabled: boolean;
  reactivationNoticeEnabled: boolean;
  cancelNoticeEnabled: boolean;
  quietHoursStart: number;
  quietHoursEnd: number;
  creditsPerSegment: number;
  defaultChannels: string[];
  creditBalance: number;
  provider: string;
  isSimulated: boolean;
  statusLabel: string;
}

interface SmsMonitorData {
  provider: string;
  isSimulated: boolean;
  creditBalance: number;
  creditsPerSegment: number;
  estimatedRemainingMessages: number;
  totals: Record<string, number>;
  history: Array<{
    id: string;
    memberName: string;
    eventType: string;
    status: string;
    phoneMasked: string | null;
    providerName: string;
    segments: number;
    creditCost: number;
    isSimulated: boolean;
    reasonCode: string | null;
    scheduledForDate: string;
  }>;
}

interface TemplateRow {
  eventType: string;
  version: number;
  category: 'transactional' | 'marketing';
  bodyTemplate: string;
  enabled: boolean;
  charCount: number;
  encoding: string;
  estimatedSegments: number;
  isDefault: boolean;
}

function stateBadgeTone(state: string): 'success' | 'warning' | 'danger' | 'neutral' {
  if (state === 'active') return 'success';
  if (state === 'expiring_soon' || state === 'renewal_pending' || state === 'pending_activation') return 'warning';
  if (state === 'expired' || state === 'suspended' || state === 'cancelled') return 'danger';
  return 'neutral';
}

export function SubscriptionMonitoringPage() {
  const { auth, selectedBranchId } = useAuth();
  const [tab, setTab] = useState<'overview' | 'automation' | 'templates'>('overview');
  const [expiryWindow, setExpiryWindow] = useState(7);
  const [stateFilter, setStateFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dash, setDash] = useState<MonitoringDashboard | null>(null);
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [daysInput, setDaysInput] = useState('7,3,1,0');
  const [smsMonitor, setSmsMonitor] = useState<SmsMonitorData | null>(null);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [selectedTpl, setSelectedTpl] = useState<TemplateRow | null>(null);
  const [tplBody, setTplBody] = useState('');
  const [tplCategory, setTplCategory] = useState<'transactional' | 'marketing'>('transactional');
  const [tplEnabled, setTplEnabled] = useState(true);
  const [previewInfo, setPreviewInfo] = useState<{ rendered: string; charCount: number; encoding: string; segments: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    onRun: () => Promise<void>;
  } | null>(null);

  const isOwner = auth?.role === 'owner';
  const isManagerOrOwner = auth?.role === 'owner' || auth?.role === 'branch_manager';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ expiryWindowDays: String(expiryWindow) });
      if (selectedBranchId && selectedBranchId !== 'ALL') qs.set('branchId', selectedBranchId);
      if (stateFilter) qs.set('lifecycleState', stateFilter);
      if (search.trim()) qs.set('q', search.trim());

      const dashRes = await apiRequest<{ data: MonitoringDashboard }>(`/subscription-monitoring/dashboard?${qs.toString()}`);
      setDash(dashRes.data);
      setSelectedIds([]);

      if (isManagerOrOwner) {
        const [sRes, mRes, tRes] = await Promise.all([
          apiRequest<{ data: AutomationSettings }>('/subscription-monitoring/automation/settings'),
          apiRequest<{ data: SmsMonitorData }>('/subscription-monitoring/sms/monitor'),
          apiRequest<{ data: TemplateRow[] }>('/subscription-monitoring/templates'),
        ]);
        setSettings(sRes.data);
        setDaysInput(sRes.data.expiryReminderDays.join(','));
        setSmsMonitor(mRes.data);
        setTemplates(tRes.data);
        if (!selectedTpl && tRes.data[0]) {
          const first = tRes.data[0];
          setSelectedTpl(first);
          setTplBody(first.bodyTemplate);
          setTplCategory(first.category);
          setTplEnabled(first.enabled);
        }
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load subscription monitoring');
    } finally {
      setLoading(false);
    }
  }, [expiryWindow, isManagerOrOwner, search, selectedBranchId, selectedTpl, stateFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRenew = (item: MonitoringDashboard['items'][number]) => {
    setConfirmAction({
      title: 'Renew Membership Period?',
      description: `Create a new membership period for ${item.memberName} (${item.planName})? The previous period stays preserved in history, old pending reminders are cancelled, and unpaid renewals are NOT counted as collected revenue.`,
      confirmLabel: 'Create Renewal Period',
      onRun: async () => {
        const res = await apiRequest<{ data: { startDate: string; endDate: string; cancelledOldReminders: number; replayed: boolean } }>(
          '/subscription-monitoring/renew',
          { method: 'POST', body: JSON.stringify({ previousMembershipId: item.membershipId, paymentArrangement: item.paymentArrangement }) },
        );
        setNotice(
          res.data.replayed
            ? 'This membership period already has a renewal record.'
            : `Renewed: ${res.data.startDate} to ${res.data.endDate}. Cancelled ${res.data.cancelledOldReminders} prior pending reminder(s).`,
        );
      },
    });
  };

  const expiredVisibleIds =
    dash?.items.filter((it) => it.lifecycleState === 'expired').map((it) => it.membershipId) ?? [];
  const allExpiredSelected =
    expiredVisibleIds.length > 0 && expiredVisibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAll = () => {
    setSelectedIds(allExpiredSelected ? [] : expiredVisibleIds);
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBulkDeleteHistory = () => {
    if (selectedIds.length === 0) return;
    const count = selectedIds.length;
    setConfirmAction({
      title: `Delete ${count} Membership Record${count === 1 ? '' : 's'}?`,
      description: `Permanently delete ${count} selected membership history record${count === 1 ? '' : 's'} and their reminders from the database to free storage. Rows linked to confirmed payments in Finance are automatically skipped and protected.`,
      confirmLabel: `Delete ${count} Record${count === 1 ? '' : 's'}`,
      danger: true,
      onRun: async () => {
        let deleted = 0;
        let protectedCount = 0;
        for (const id of selectedIds) {
          try {
            await apiRequest(`/subscription-monitoring/memberships/${id}`, { method: 'DELETE' });
            deleted += 1;
          } catch (err) {
            if (err instanceof ApiClientError && err.code === 'CONFIRMED_PAYMENT_LINKED') {
              protectedCount += 1;
            } else {
              throw err;
            }
          }
        }
        setSelectedIds([]);
        setNotice(
          `Deleted ${deleted} record(s) from database${protectedCount > 0 ? `. Skipped ${protectedCount} protected record(s) linked to confirmed payments.` : '.'}`,
        );
      },
    });
  };

  const handleDeleteHistory = (item: MonitoringDashboard['items'][number]) => {
    setConfirmAction({
      title: 'Delete Membership History Record?',
      description: `Permanently delete ${item.memberName}'s ${item.planName} record (${item.startDate} → ${item.endDate}) and its reminders from the database to free storage. Any confirmed payment records in Finance remain protected and cannot be deleted.`,
      confirmLabel: 'Delete Record',
      danger: true,
      onRun: async () => {
        await apiRequest(`/subscription-monitoring/memberships/${item.membershipId}`, {
          method: 'DELETE',
        });
        setNotice(`Deleted membership history record for ${item.memberName} (${item.planName}).`);
      },
    });
  };

  const handleTransition = (item: MonitoringDashboard['items'][number], action: 'extend' | 'suspend' | 'reactivate' | 'cancel') => {
    setConfirmAction({
      title: `${action.charAt(0).toUpperCase() + action.slice(1)} Membership?`,
      description: `Apply "${action}" to ${item.memberName}'s ${item.planName} membership? History is preserved and reminders are safely cancelled or rescheduled.`,
      confirmLabel: action.charAt(0).toUpperCase() + action.slice(1),
      danger: action === 'cancel' || action === 'suspend',
      onRun: async () => {
        await apiRequest(`/subscription-monitoring/memberships/${item.membershipId}/transition`, {
          method: 'POST',
          body: JSON.stringify({
            action,
            ...(action === 'extend' ? { extendDays: 7 } : {}),
            reason: `Owner/manager action: ${action}`,
          }),
        });
        setNotice(`Membership updated (${action}).`);
      },
    });
  };

  const runDispatch = () => {
    setConfirmAction({
      title: 'Dispatch Due Subscription Reminders?',
      description: 'Processes pending due reminders through the organization SMS wallet (simulated mode in dev — ₱0 spend). Quiet hours, consent, opt-out, and idempotency are enforced.',
      confirmLabel: 'Dispatch Now',
      onRun: async () => {
        const res = await apiRequest<{ data: { sent: number; suppressed: number; blockedCredits: number; queuedQuietHours: number; cancelled: number } }>(
          '/subscription-monitoring/reminders/dispatch',
          { method: 'POST', body: JSON.stringify({}) },
        );
        const d = res.data;
        setNotice(`Dispatched: ${d.sent} sent, ${d.queuedQuietHours} quiet-hours queued, ${d.blockedCredits} blocked (credits), ${d.suppressed} suppressed, ${d.cancelled} cancelled.`);
      },
    });
  };

  const saveSettings = async () => {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const parsedDays = daysInput
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 90);
      await apiRequest('/subscription-monitoring/automation/settings', {
        method: 'PUT',
        body: JSON.stringify({
          automationEnabled: settings.automationEnabled,
          expiryReminderDays: parsedDays.length > 0 ? parsedDays : [7, 3, 1, 0],
          paymentReminderEnabled: settings.paymentReminderEnabled,
          installmentReminderEnabled: settings.installmentReminderEnabled,
          renewalConfirmationEnabled: settings.renewalConfirmationEnabled,
          expirationNoticeEnabled: settings.expirationNoticeEnabled,
          welcomeEnabled: settings.welcomeEnabled,
          freezeNoticeEnabled: settings.freezeNoticeEnabled,
          reactivationNoticeEnabled: settings.reactivationNoticeEnabled,
          cancelNoticeEnabled: settings.cancelNoticeEnabled,
          quietHoursStart: settings.quietHoursStart,
          quietHoursEnd: settings.quietHoursEnd,
          creditsPerSegment: settings.creditsPerSegment,
          defaultChannels: settings.defaultChannels,
        }),
      });
      setNotice('SMS automation settings saved.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save automation settings');
    } finally {
      setBusy(false);
    }
  };

  const previewTemplate = async () => {
    try {
      const res = await apiRequest<{ data: { rendered: string; charCount: number; encoding: string; segments: number } }>(
        '/subscription-monitoring/templates/preview',
        { method: 'POST', body: JSON.stringify({ bodyTemplate: tplBody }) },
      );
      setPreviewInfo(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Preview failed');
    }
  };

  const saveTemplate = async () => {
    if (!selectedTpl) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ data: { version: number } }>(
        `/subscription-monitoring/templates/${selectedTpl.eventType}`,
        { method: 'PUT', body: JSON.stringify({ bodyTemplate: tplBody, category: tplCategory, enabled: tplEnabled }) },
      );
      setNotice(`Saved template "${selectedTpl.eventType}" as version v${res.data.version}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save template');
    } finally {
      setBusy(false);
    }
  };

  const executeConfirmed = async () => {
    if (!confirmAction) return;
    setBusy(true);
    setError('');
    try {
      await confirmAction.onRun();
      setConfirmAction(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !dash) return <LoadingState label="Loading subscription monitoring..." />;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Member Subscriptions & SMS</h1>
          <p className="page-subtitle">
            Track membership renewals, payment arrangements, expiry windows, and automated reminder templates (Asia/Manila).
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>
          <RefreshCw size={14} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      <ErrorBanner message={error} />
      {notice && <div className="alert alert-success">{notice}</div>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className={`btn btn-sm ${tab === 'overview' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('overview')}>
          <CalendarClock size={14} aria-hidden="true" />
          <span>Subscriptions</span>
        </button>
        {isManagerOrOwner && (
          <>
            <button type="button" className={`btn btn-sm ${tab === 'automation' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('automation')}>
              <Bell size={14} aria-hidden="true" />
              <span>SMS Automation & Monitor</span>
            </button>
            <button type="button" className={`btn btn-sm ${tab === 'templates' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('templates')}>
              <FileText size={14} aria-hidden="true" />
              <span>Message Templates</span>
            </button>
          </>
        )}
      </div>

      {tab === 'overview' && dash && (
        <div key="overview" className="tab-panel-enter" style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            {[
              { label: 'Active', val: dash.counts.active ?? 0 },
              { label: `Expiring (${dash.expiryWindowDays}d)`, val: dash.counts.expiringSoon ?? 0 },
              { label: 'Expired', val: dash.counts.expired ?? 0 },
              { label: 'Renewal Pending', val: dash.counts.renewalPending ?? 0 },
              { label: 'Frozen', val: dash.counts.frozen ?? 0 },
              { label: 'Suspended', val: dash.counts.suspended ?? 0 },
              { label: 'Cancelled', val: dash.counts.cancelled ?? 0 },
            ].map((k) => (
              <div key={k.label} className="card" style={{ padding: '12px 14px' }}>
                <div style={{ fontSize: '0.72rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>{k.label}</div>
                <div style={{ fontSize: '1.35rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{k.val}</div>
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 10 }}>
            <div className="card">
              <div style={{ fontSize: '0.72rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>Collected Revenue</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {formatCentavos(dash.finance.revenueCollectedCentavos)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>
                Refunds: {formatCentavos(dash.finance.refundsCentavos)}
              </div>
            </div>
            <div className="card">
              <div style={{ fontSize: '0.72rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>Outstanding Installments</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {formatCentavos(dash.finance.outstandingInstallmentsCentavos)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>
                {dash.finance.upcomingInstallmentsCount} upcoming · {dash.finance.overdueInstallmentsCount} overdue
              </div>
            </div>
            <div className="card">
              <div style={{ fontSize: '0.72rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>Projected Renewal Opportunity</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {formatCentavos(dash.finance.pendingRenewalEstimateCentavos)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>Not collected revenue</div>
            </div>
            <div className="card">
              <div style={{ fontSize: '0.72rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>MRR / Renewal Rate</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {formatCentavos(dash.finance.mrrCentavos)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>
                Renewal rate: {dash.finance.renewalRatePct}%
              </div>
            </div>
          </div>

          <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 200px' }}>
              <Search size={14} aria-hidden="true" />
              <input className="input" placeholder="Search member or Gym ID..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select className="input" style={{ width: 'auto' }} value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
              <option value="">All States</option>
              <option value="active">Active</option>
              <option value="expiring_soon">Expiring Soon</option>
              <option value="expired">Expired</option>
              <option value="renewal_pending">Renewal Pending</option>
              <option value="frozen">Frozen</option>
              <option value="suspended">Suspended</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select className="input" style={{ width: 'auto' }} value={expiryWindow} onChange={(e) => setExpiryWindow(Number(e.target.value))}>
              <option value={1}>Expiring: 1 day</option>
              <option value={3}>Expiring: 3 days</option>
              <option value={7}>Expiring: 7 days</option>
              <option value={30}>Expiring: 30 days</option>
            </select>
          </div>

          <div className="card">
            {isOwner && selectedIds.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                  padding: '8px 12px',
                  marginBottom: 12,
                  borderRadius: 8,
                  background: 'var(--status-danger-bg)',
                  border: '1px solid var(--status-danger-border)',
                }}
              >
                <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                  {selectedIds.length} record{selectedIds.length === 1 ? '' : 's'} selected
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedIds([])}>
                    Clear
                  </button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={handleBulkDeleteHistory}>
                    <Trash2 size={13} aria-hidden="true" />
                    <span>Delete Selected ({selectedIds.length})</span>
                  </button>
                </div>
              </div>
            )}
            {dash.items.length === 0 ? (
              <EmptyState title="No memberships match filters" description="Assign a membership plan from Plans & Freezes to begin monitoring renewals." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      {isOwner && (
                        <th style={{ width: 34 }}>
                          <input
                            type="checkbox"
                            aria-label="Select all expired memberships"
                            title={expiredVisibleIds.length > 0 ? `Select all expired (${expiredVisibleIds.length})` : 'No expired memberships to select'}
                            disabled={expiredVisibleIds.length === 0}
                            checked={allExpiredSelected}
                            onChange={toggleSelectAll}
                          />
                        </th>
                      )}
                      <th>Member</th>
                      <th>Plan / Arrangement</th>
                      <th>Validity</th>
                      <th>Status</th>
                      <th>SMS</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dash.items.map((it) => (
                      <tr key={it.membershipId}>
                        {isOwner && (
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${it.memberName} ${it.planName}`}
                              checked={selectedIds.includes(it.membershipId)}
                              onChange={() => toggleSelectOne(it.membershipId)}
                            />
                          </td>
                        )}
                        <td>
                          <div style={{ fontWeight: 600 }}>{it.memberName}</div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>{it.gymId} · {it.branchName}</div>
                        </td>
                        <td>
                          <div>{it.planName}</div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'capitalize' }}>
                            {it.paymentArrangement.replace(/_/g, ' ')} · {formatCentavos(it.effectivePriceCentavos)}
                          </div>
                        </td>
                        <td style={{ fontSize: '0.82rem', fontVariantNumeric: 'tabular-nums' }}>
                          {it.startDate} → {it.endDate}
                        </td>
                        <td><StatusChip tone={stateBadgeTone(it.lifecycleState)} label={it.lifecycleState.replace(/_/g, ' ')} /></td>
                        <td style={{ fontSize: '0.78rem' }}>{it.smsEligible ? 'Eligible' : 'Ineligible'}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {it.lifecycleState !== 'cancelled' && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => handleRenew(it)}>
                                <RotateCcw size={12} aria-hidden="true" />
                                <span>Renew</span>
                              </button>
                            )}
                            {isManagerOrOwner && it.lifecycleState === 'suspended' && (
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleTransition(it, 'reactivate')}>Reactivate</button>
                            )}
                            {isManagerOrOwner && it.lifecycleState === 'active' && (
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleTransition(it, 'suspend')}>Suspend</button>
                            )}
                            {isOwner && (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                title="Delete membership history record from database (confirmed payments are protected)"
                                onClick={() => handleDeleteHistory(it)}
                              >
                                <Trash2 size={12} aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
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

      {tab === 'automation' && settings && smsMonitor && (
        <div key="automation" className="tab-panel-enter" style={{ display: 'grid', gap: 16 }}>
          <div className="card" style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong>Automation Status</strong>
                <StatusChip
                  tone={settings.statusLabel === 'paused_insufficient_credits' ? 'danger' : settings.automationEnabled ? 'success' : 'neutral'}
                  label={settings.statusLabel.replace(/_/g, ' ')}
                />
                {smsMonitor.isSimulated && (
                  <span className="badge badge-amber" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    <FlaskConical size={12} aria-hidden="true" /> Simulated ({smsMonitor.provider})
                  </span>
                )}
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={runDispatch}>
                <Bell size={14} aria-hidden="true" />
                <span>Dispatch Due Reminders</span>
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
              <div><div style={{ fontSize: '0.7rem', color: 'var(--slate-500)' }}>CREDIT BALANCE</div><strong>{smsMonitor.creditBalance}</strong></div>
              <div><div style={{ fontSize: '0.7rem', color: 'var(--slate-500)' }}>EST. CAPACITY</div><strong>{smsMonitor.estimatedRemainingMessages} msgs</strong></div>
              <div><div style={{ fontSize: '0.7rem', color: 'var(--slate-500)' }}>PENDING</div><strong>{smsMonitor.totals.pending}</strong></div>
              <div><div style={{ fontSize: '0.7rem', color: 'var(--slate-500)' }}>SENT</div><strong>{smsMonitor.totals.sent}</strong></div>
              <div><div style={{ fontSize: '0.7rem', color: 'var(--slate-500)' }}>BLOCKED (CREDITS)</div><strong>{smsMonitor.totals.blockedCredits}</strong></div>
              <div><div style={{ fontSize: '0.7rem', color: 'var(--slate-500)' }}>CANCELLED (RENEWED)</div><strong>{smsMonitor.totals.cancelledRenewed}</strong></div>
            </div>

            {isOwner && (
              <div style={{ display: 'grid', gap: 10, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-end' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem' }}>
                    <input type="checkbox" checked={settings.automationEnabled} onChange={(e) => setSettings({ ...settings, automationEnabled: e.target.checked })} />
                    Automation Enabled
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: '0.8rem' }}>
                    Expiry Days Before (CSV)
                    <input className="input" style={{ width: 150 }} value={daysInput} onChange={(e) => setDaysInput(e.target.value)} />
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: '0.8rem' }}>
                    Quiet Start (PH hr)
                    <input type="number" min={0} max={23} className="input" style={{ width: 90 }} value={settings.quietHoursStart} onChange={(e) => setSettings({ ...settings, quietHoursStart: Number(e.target.value) })} />
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: '0.8rem' }}>
                    Quiet End (PH hr)
                    <input type="number" min={0} max={23} className="input" style={{ width: 90 }} value={settings.quietHoursEnd} onChange={(e) => setSettings({ ...settings, quietHoursEnd: Number(e.target.value) })} />
                  </label>
                  <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void saveSettings()}>
                    <Save size={13} aria-hidden="true" />
                    <span>Save Settings</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="card">
            <h2 style={{ margin: '0 0 10px', fontSize: '0.96rem' }}>Reminder Delivery History</h2>
            {smsMonitor.history.length === 0 ? (
              <EmptyState title="No scheduled reminders yet" description="Renew or schedule a membership to populate automated reminders." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Member</th><th>Event</th><th>Phone</th><th>Status</th><th>Credits</th><th>Scheduled</th><th>Reason</th></tr></thead>
                  <tbody>
                    {smsMonitor.history.map((h) => (
                      <tr key={h.id}>
                        <td>{h.memberName}</td>
                        <td>{h.eventType.replace(/_/g, ' ')}</td>
                        <td>{h.phoneMasked ?? '—'}</td>
                        <td><span className={`badge ${h.status === 'sent' ? 'badge-green' : h.status === 'blocked_credits' || h.status === 'failed' ? 'badge-red' : 'badge-amber'}`}>{h.status.replace(/_/g, ' ')}</span></td>
                        <td>{h.creditCost} ({h.segments} seg)</td>
                        <td>{h.scheduledForDate}</td>
                        <td>{h.reasonCode ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'templates' && (
        <div key="templates" className="tab-panel-enter" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 14 }}>
          <div className="card" style={{ display: 'grid', gap: 6, alignContent: 'start' }}>
            <h2 style={{ margin: '0 0 6px', fontSize: '0.96rem' }}>Templates</h2>
            {templates.map((t) => (
              <button
                key={t.eventType}
                type="button"
                className={`btn btn-sm ${selectedTpl?.eventType === t.eventType ? 'btn-primary' : 'btn-secondary'}`}
                style={{ justifyContent: 'space-between' }}
                onClick={() => {
                  setSelectedTpl(t);
                  setTplBody(t.bodyTemplate);
                  setTplCategory(t.category);
                  setTplEnabled(t.enabled);
                  setPreviewInfo(null);
                }}
              >
                <span style={{ textTransform: 'capitalize' }}>{t.eventType.replace(/_/g, ' ')}</span>
                <span style={{ fontSize: '0.72rem', opacity: 0.8 }}>{t.version > 0 ? `v${t.version}` : 'default'}</span>
              </button>
            ))}
          </div>

          {selectedTpl && (
            <div className="card" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ textTransform: 'capitalize' }}>{selectedTpl.eventType.replace(/_/g, ' ')}</strong>
                <span style={{ fontSize: '0.76rem', color: 'var(--slate-500)' }}>
                  {tplBody.length} chars · {previewInfo?.encoding ?? selectedTpl.encoding} · {previewInfo?.segments ?? selectedTpl.estimatedSegments} seg
                </span>
              </div>
              <textarea className="input" rows={4} value={tplBody} onChange={(e) => setTplBody(e.target.value)} />
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>
                Variables: <code>{'{member_name}'}</code> <code>{'{gym_name}'}</code> <code>{'{membership_name}'}</code> <code>{'{expiration_date}'}</code> <code>{'{amount_due}'}</code> <code>{'{payment_due_date}'}</code> <code>{'{gym_contact}'}</code>
              </div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <select className="input" style={{ width: 'auto' }} value={tplCategory} onChange={(e) => setTplCategory(e.target.value as 'transactional' | 'marketing')}>
                  <option value="transactional">Transactional</option>
                  <option value="marketing">Marketing</option>
                </select>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem' }}>
                  <input type="checkbox" checked={tplEnabled} onChange={(e) => setTplEnabled(e.target.checked)} />
                  Enabled
                </label>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void previewTemplate()}>
                  <Eye size={13} aria-hidden="true" />
                  <span>Preview</span>
                </button>
                {isOwner && (
                  <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void saveTemplate()}>
                    <Save size={13} aria-hidden="true" />
                    <span>Save Version</span>
                  </button>
                )}
              </div>
              {previewInfo && (
                <div className="alert alert-success" style={{ margin: 0, fontSize: '0.84rem' }}>
                  <strong>Preview:</strong> {previewInfo.rendered}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title ?? ''}
        description={confirmAction?.description ?? ''}
        confirmLabel={confirmAction?.confirmLabel ?? 'Confirm'}
        danger={confirmAction?.danger}
        busy={busy}
        onConfirm={() => void executeConfirmed()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
