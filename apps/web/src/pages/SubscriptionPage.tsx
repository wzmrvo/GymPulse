import {
  calculateSubscriptionQuote,
  formatCentavos,
  type OrganizationSubscriptionDto,
  type SubscriptionAddonDto,
  type SubscriptionPlanDto,
  type SupportTicketDto,
} from '@gympulse/shared';
import { CreditCard, LifeBuoy, Lock, Send, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

export function SubscriptionPage() {
  const { auth } = useAuth();
  const { showToast } = useToast();
  const [sub, setSub] = useState<OrganizationSubscriptionDto | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlanDto[]>([]);
  const [addons, setAddons] = useState<SubscriptionAddonDto[]>([]);
  const [tickets, setTickets] = useState<SupportTicketDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [billingToggle, setBillingToggle] = useState<'monthly' | 'annual'>('monthly');
  const [branchCount, setBranchCount] = useState(1);

  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [confirmPayOpen, setConfirmPayOpen] = useState(false);

  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('general');
  const [priority, setPriority] = useState<'low' | 'normal' | 'high' | 'urgent'>('normal');
  const [description, setDescription] = useState('');
  const [confirmTicketOpen, setConfirmTicketOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const isOwner = auth?.role === 'owner';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [subRes, tRes] = await Promise.all([
        apiRequest<{
          data: {
            subscription: OrganizationSubscriptionDto;
            availablePlans: SubscriptionPlanDto[];
            availableAddons: SubscriptionAddonDto[];
          };
        }>('/subscription'),
        apiRequest<{ data: SupportTicketDto[] }>('/support/tickets'),
      ]);
      setSub(subRes.data.subscription);
      setBillingToggle(subRes.data.subscription.billingPeriod);
      setBranchCount(subRes.data.subscription.selectedBranchCount || 1);
      setPlans(subRes.data.availablePlans);
      setAddons(subRes.data.availableAddons ?? []);
      setTickets(tRes.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load subscription');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelectPlan = async (planCode: string) => {
    if (!isOwner || !sub) return;
    setBusy(true);
    setError('');
    try {
      if (sub.status === 'preview' || sub.status === 'pending_payment' || sub.status === 'trialing') {
        await apiRequest('/subscription/selection', {
          method: 'PATCH',
          body: JSON.stringify({ planCode, billingPeriod: billingToggle, selectedBranchCount: branchCount }),
        });
        showToast(`Workspace selection updated to ${planCode} (${billingToggle}).`, 'success');
      } else {
        await apiRequest('/subscription/request-change', {
          method: 'POST',
          body: JSON.stringify({
            requestedPlanCode: planCode,
            message: `Requested switch to ${planCode} (${billingToggle}, ${branchCount} branch(es)).`,
          }),
        });
        showToast('Plan change request sent to Super Admin.', 'success');
      }
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update plan selection');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitPayment = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/subscription/submit-payment-request', {
        method: 'POST',
        body: JSON.stringify({
          paymentReference: payRef.trim(),
          paymentMethod: 'bank_transfer',
          notes: payNotes.trim() || undefined,
        }),
      });
      showToast('Payment reference submitted. Awaiting Super Admin confirmation.', 'success');
      setPayRef('');
      setPayNotes('');
      setConfirmPayOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to submit payment request');
      setConfirmPayOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const executeTicket = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/support/tickets', {
        method: 'POST',
        body: JSON.stringify({ subject, category, priority, description }),
      });
      showToast('Support ticket submitted', 'success');
      setSubject('');
      setDescription('');
      setConfirmTicketOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to submit ticket');
      setConfirmTicketOpen(false);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !sub) return <LoadingState label="Loading subscription & quotas..." />;

  const renderQuota = (label: string, used: number, limit: number | null, unit = '') => {
    const pct = limit && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    return (
      <div className="card stat-card">
        <div className="stat-label">{label}</div>
        <div className="stat-value" style={{ fontSize: '1.35rem' }}>
          {used}{unit} / {limit !== null ? `${limit}${unit}` : 'Unlimited'}
        </div>
        {limit !== null && (
          <div style={{ height: 6, background: 'var(--surface-muted)', borderRadius: 999, overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: pct >= 90 ? 'var(--status-danger-ink)' : 'var(--primary-700)' }} />
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <CreditCard size={23} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>Subscription & Billing</span>
          </h1>
          <p className="page-subtitle">
            One organization subscription covers all same-owner branches. Data is always preserved if a subscription expires.
          </p>
        </div>
        {sub && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span
              className="badge"
              style={{
                background: sub.plan.badgeColor ?? '#0066FF',
                color: '#fff',
                padding: '6px 10px',
                borderRadius: 999,
                fontSize: '0.78rem',
                fontWeight: 700,
              }}
            >
              {sub.plan.badgeLabel ?? sub.plan.name}
            </span>
            <StatusChip
              tone={
                sub.status === 'active' || sub.status === 'trialing'
                  ? 'success'
                  : sub.status === 'preview' || sub.status === 'pending_payment' || sub.status === 'grace'
                    ? 'warning'
                    : 'danger'
              }
              label={sub.status}
            />
          </div>
        )}
      </div>

      <ErrorBanner message={error} />

      {sub && (
        <>
          {(sub.status === 'preview' || sub.status === 'pending_payment') && (
            <div className="card" style={{ marginBottom: 16, borderLeft: '4px solid #f59e0b', background: '#fffbeb' }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>
                {sub.status === 'preview' ? 'Private Workspace Preview Mode' : 'Pending Manual Payment Confirmation'}
              </div>
              <div style={{ fontSize: '0.84rem', color: '#92400e' }}>
                {sub.status === 'preview'
                  ? 'Switch plans freely below before submitting payment. No paid entitlements are activated yet.'
                  : 'Your payment reference is awaiting Super Admin verification.'}
              </div>
            </div>
          )}

          {sub.priceLockedUntil && (
            <div className="card" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.86rem' }}>
              <Lock size={15} style={{ color: '#0f766e' }} />
              <span>Annual price locked until <strong>{new Date(sub.priceLockedUntil).toLocaleDateString()}</strong>.</span>
            </div>
          )}

          <div className="grid-4" style={{ marginBottom: 18 }}>
            {renderQuota('Active Branches', sub.usage.branches.used, sub.usage.branches.limit)}
            {renderQuota('Active Staff', sub.usage.staff.used, sub.usage.staff.limit)}
            {renderQuota('Active Members', sub.usage.members.used, sub.usage.members.limit)}
            {renderQuota('Storage Used', sub.usage.storageMb.used, sub.usage.storageMb.limit, ' MB')}
          </div>

          <div className="card" style={{ marginBottom: 18 }}>
            <div className="page-header" style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={17} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
                <h2 style={{ margin: 0, fontSize: '1.04rem' }}>Available Plans</h2>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <input
                  type="number"
                  min={1}
                  max={50}
                  aria-label="Planned branches"
                  value={branchCount}
                  onChange={(e) => setBranchCount(Math.max(1, Number(e.target.value) || 1))}
                  style={{ width: 64 }}
                />
                <button type="button" className={`btn btn-sm ${billingToggle === 'monthly' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setBillingToggle('monthly')}>Monthly</button>
                <button type="button" className={`btn btn-sm ${billingToggle === 'annual' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setBillingToggle('annual')}>Annual (10 mo)</button>
              </div>
            </div>
            <div className="grid-3">
              {plans.map((p) => {
                const isCurrent = p.id === sub.plan.id;
                const quote = calculateSubscriptionQuote({
                  monthlyBaseCentavos: p.monthlyPriceCentavos,
                  annualBaseCentavos: p.annualPriceCentavos,
                  includedBranches: p.includedBranches,
                  extraBranchMonthlyCentavos: p.additionalBranchPriceCentavos,
                  extraBranchAnnualCentavos: p.additionalBranchAnnualCentavos,
                  billingPeriod: billingToggle,
                  branchCount: p.maxBranches !== null ? Math.min(branchCount, p.maxBranches) : branchCount,
                  currencyCode: p.currencyCode,
                });
                return (
                  <div
                    key={p.id}
                    style={{
                      border: isCurrent ? '2px solid var(--primary-700)' : '1px solid var(--border)',
                      borderRadius: 10,
                      padding: 14,
                      background: isCurrent ? '#eff6ff' : '#fff',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <strong>{p.name}</strong>
                      {isCurrent && <StatusChip tone="info" label="Current" />}
                    </div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>
                      {formatCentavos(quote.totalDueCentavos, p.currencyCode)}/{billingToggle === 'annual' ? 'yr' : 'mo'}
                    </div>
                    {billingToggle === 'annual' && (
                      <div style={{ fontSize: '0.76rem', color: '#0f766e', marginBottom: 6 }}>
                        Save {formatCentavos(quote.annualSavingsCentavos, p.currencyCode)}/yr
                      </div>
                    )}
                    <div style={{ fontSize: '0.78rem', color: 'var(--slate-600)', marginBottom: 10 }}>
                      {p.description}
                    </div>
                    {isOwner && !isCurrent && (
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleSelectPlan(p.code)}>
                        {sub.status === 'active' ? 'Request Switch' : 'Select Plan'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {isOwner && (sub.status === 'preview' || sub.status === 'trialing') && (
            <form
              className="card"
              style={{ marginBottom: 18 }}
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                setConfirmPayOpen(true);
              }}
            >
              <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Submit Manual Payment for Activation</h2>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="pay-ref">Payment Reference (Bank / GCash / Maya)</label>
                  <input id="pay-ref" value={payRef} onChange={(e) => setPayRef(e.target.value)} required minLength={2} placeholder="e.g. BPI-2026-000123" />
                </div>
                <div className="field">
                  <label htmlFor="pay-notes">Notes (optional)</label>
                  <input id="pay-notes" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
                </div>
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 10 }} disabled={busy}>
                Submit for Manual Activation
              </button>
            </form>
          )}

          {addons.length > 0 && (
            <div className="card" style={{ marginBottom: 18 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Available Add-Ons</h2>
              <div className="grid-2">
                {addons.map((a) => (
                  <div key={a.id} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--slate-200)', fontSize: '0.84rem' }}>
                    <strong>{a.name}</strong> · {a.monthlyPriceCentavos !== null ? formatCentavos(a.monthlyPriceCentavos, a.currencyCode) : 'TBD'} ({a.billingFrequency})
                    {a.description && <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>{a.description}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {sub.history && sub.history.length > 0 && (
            <div className="card" style={{ marginBottom: 18 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Subscription History & Snapshots</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Event</th>
                      <th>Plan</th>
                      <th>Status</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sub.history.map((h) => (
                      <tr key={h.id}>
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>{new Date(h.createdAt).toLocaleString()}</td>
                        <td><code>{h.eventType}</code></td>
                        <td>{h.toPlanCode ?? '—'}</td>
                        <td>{h.toStatus ?? '—'}</td>
                        <td style={{ fontSize: '0.8rem', color: 'var(--slate-600)' }}>{h.reason ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      <div className="grid-2">
        <form
          className="card"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setConfirmTicketOpen(true);
          }}
        >
          <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Send size={16} aria-hidden="true" /> Contact Support
          </h2>
          <div className="field">
            <label htmlFor="st-subject">Subject</label>
            <input id="st-subject" value={subject} onChange={(e) => setSubject(e.target.value)} required minLength={4} />
          </div>
          <div className="form-grid" style={{ marginTop: 10 }}>
            <div className="field">
              <label htmlFor="st-cat">Category</label>
              <select id="st-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="general">General</option>
                <option value="subscription">Subscription</option>
                <option value="billing">Billing</option>
                <option value="technical">Technical</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="st-prio">Priority</label>
              <select id="st-prio" value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="st-desc">Message</label>
            <textarea id="st-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} required minLength={10} />
          </div>
          <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }} disabled={busy}>Submit Ticket</button>
        </form>

        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <LifeBuoy size={16} aria-hidden="true" /> Your Support Tickets ({tickets.length})
          </h2>
          {tickets.length === 0 ? (
            <EmptyState icon={LifeBuoy} title="No tickets yet" description="Requests sent to GYMPULSE Support appear here." />
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {tickets.map((t) => (
                <div key={t.id} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--slate-200)', fontSize: '0.84rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong>{t.subject}</strong>
                    <StatusChip tone={t.status === 'resolved' || t.status === 'closed' ? 'success' : 'warning'} label={t.status} />
                  </div>
                  {t.resolutionNote && <div style={{ fontSize: '0.78rem', color: 'var(--primary-700)', marginTop: 4 }}>{t.resolutionNote}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmPayOpen}
        title="Submit payment reference?"
        description={`Set subscription to pending_payment with reference "${payRef}"? Paid entitlements activate only after Super Admin confirms receipt.`}
        confirmLabel="Submit Reference"
        busy={busy}
        onConfirm={() => void handleSubmitPayment()}
        onCancel={() => setConfirmPayOpen(false)}
      />

      <ConfirmDialog
        open={confirmTicketOpen}
        title="Submit support ticket?"
        description="Your ticket will be visible to your organization and GYMPULSE Support."
        confirmLabel="Send"
        busy={busy}
        onConfirm={() => void executeTicket()}
        onCancel={() => setConfirmTicketOpen(false)}
      />
    </div>
  );
}
