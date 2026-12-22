import {
  calculateSubscriptionQuote,
  formatCentavos,
  type OrganizationSubscriptionDto,
  type SubscriptionAddonDto,
  type SubscriptionPlanDto,
  type SupportTicketDto,
} from '@gympulse/shared';
import {
  Check,
  CreditCard,
  LifeBuoy,
  Lock,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PlanBadge, resolvePlanAccent } from '../components/PlanBadge';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

const PLAN_HIGHLIGHTS: Record<string, string[]> = {
  solo_gym: [
    '1 active gym location',
    'Members, QR check-in & Digital Gym ID',
    'One-Number Value Report & CSV exports',
    'Post-expiry data retention guaranteed',
  ],
  multi_branch: [
    'Multi-branch dashboard & transfers',
    'Online payments (GCash, Maya, QR Ph)',
    'Basic Insights, promo codes & win-back',
    '30-day audit log & custom staff roles',
  ],
  enterprise: [
    'Consolidated network & brand governance',
    'Advanced Insights & operating profit',
    'Cross-branch memberships & API access',
    'Unlimited audit log & priority support',
  ],
};

export function SubscriptionPage() {
  const { auth, refresh } = useAuth();
  const { showToast } = useToast();
  const [sub, setSub] = useState<OrganizationSubscriptionDto | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlanDto[]>([]);
  const [addons, setAddons] = useState<SubscriptionAddonDto[]>([]);
  const [tickets, setTickets] = useState<SupportTicketDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [billingToggle, setBillingToggle] = useState<'monthly' | 'annual'>('annual');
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

  const handleSelectPlan = async (planCode: string, targetBranchCount: number) => {
    if (!isOwner || !sub) return;
    setBusy(true);
    setError('');
    try {
      if (sub.status === 'preview' || sub.status === 'pending_payment' || sub.status === 'trialing') {
        await apiRequest('/subscription/selection', {
          method: 'PATCH',
          body: JSON.stringify({ planCode, billingPeriod: billingToggle, selectedBranchCount: targetBranchCount }),
        });
        showToast(`Workspace updated: ${planCode} (${billingToggle}, ${targetBranchCount} branch${targetBranchCount === 1 ? '' : 'es'}).`, 'success');
      } else {
        await apiRequest('/subscription/request-change', {
          method: 'POST',
          body: JSON.stringify({
            requestedPlanCode: planCode,
            message: `Requested switch to ${planCode} (${billingToggle}, ${targetBranchCount} branch(es)).`,
          }),
        });
        showToast('Plan change request sent to Super Admin.', 'success');
      }
      await load();
      await refresh();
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
      await refresh();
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
      await refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to submit ticket');
      setConfirmTicketOpen(false);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !sub) return <LoadingState label="Loading subscription & quotas..." />;

  const renderHeroQuota = (label: string, used: number, limit: number | null, unit = '') => {
    const pct = limit && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    return (
      <div className="hero-quota-item">
        <div className="hero-quota-label">{label}</div>
        <div className="hero-quota-val">
          {used}{unit} <span style={{ fontSize: '0.82rem', fontWeight: 500, opacity: 0.6 }}>/ {limit !== null ? `${limit}${unit}` : '∞'}</span>
        </div>
        <div className="hero-quota-bar">
          <div style={{ width: `${limit !== null ? pct : 12}%` }} />
        </div>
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
            One organization subscription covers all same-owner branches. Your data stays safe and exportable even if a plan expires.
          </p>
        </div>
      </div>

      <ErrorBanner message={error} />

      {sub && (
        <>
          <section className="hero-plan-card" aria-label="Current subscription summary">
            <div className="hero-plan-top">
              <div>
                <div className="hero-plan-kicker">Current Organization Plan</div>
                <h2 className="hero-plan-name">{sub.plan.name}</h2>
                <div className="hero-plan-meta">
                  <span>{sub.billingPeriod === 'annual' ? 'Annual billing (10 mo = 12 mo)' : 'Monthly billing'}</span>
                  <span>·</span>
                  <span>{sub.selectedBranchCount} branch(es) selected</span>
                  {sub.priceLockedUntil && (
                    <>
                      <span>·</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--cyan-500)' }}>
                        <Lock size={13} aria-hidden="true" />
                        Price locked until {new Date(sub.priceLockedUntil).toLocaleDateString()}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <PlanBadge code={sub.plan.code} label={sub.plan.badgeLabel ?? sub.plan.name} color={sub.plan.badgeColor} size="md" />
                <StatusChip
                  tone={
                    sub.status === 'active' || sub.status === 'trialing'
                      ? 'success'
                      : sub.status === 'preview' || sub.status === 'pending_payment' || sub.status === 'grace'
                        ? 'warning'
                        : 'danger'
                  }
                  label={sub.status.replace('_', ' ')}
                />
              </div>
            </div>

            <div className="hero-quota-grid">
              {renderHeroQuota('Branches', sub.usage.branches.used, sub.usage.branches.limit)}
              {renderHeroQuota('Staff', sub.usage.staff.used, sub.usage.staff.limit)}
              {renderHeroQuota('Members', sub.usage.members.used, sub.usage.members.limit)}
              {renderHeroQuota('Storage', sub.usage.storageMb.used, sub.usage.storageMb.limit, ' MB')}
            </div>
          </section>

          {(sub.status === 'preview' || sub.status === 'pending_payment') && (
            <div
              className="card"
              style={{
                marginBottom: 18,
                borderLeft: '4px solid var(--status-warning-ink)',
                background: 'var(--status-warning-bg)',
              }}
            >
              <div style={{ fontWeight: 700, color: 'var(--status-warning-ink)', marginBottom: 2 }}>
                {sub.status === 'preview'
                  ? 'Private Workspace Preview Mode'
                  : 'Payment Reference Awaiting Confirmation'}
              </div>
              <div style={{ fontSize: '0.84rem', color: 'var(--status-warning-ink)' }}>
                {sub.status === 'preview'
                  ? 'Switch between plans below freely before submitting payment. No paid charges have been settled.'
                  : 'Your manual payment reference is queued for Super Admin verification.'}
              </div>
            </div>
          )}

          <div className="card" style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14, marginBottom: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={18} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
                <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Compare & Switch Plans</h2>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', color: 'var(--slate-600)' }}>
                  <span>Branches</span>
                  <div className="stepper" role="group" aria-label="Branch count">
                    <button type="button" className="stepper-btn" disabled={branchCount <= 1} onClick={() => setBranchCount((c) => Math.max(1, c - 1))}>−</button>
                    <span className="stepper-value">{branchCount}</span>
                    <button type="button" className="stepper-btn" disabled={branchCount >= 50} onClick={() => setBranchCount((c) => Math.min(50, c + 1))}>+</button>
                  </div>
                </div>
                <div className="segmented-control" role="tablist" aria-label="Billing interval">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={billingToggle === 'monthly'}
                    className={`segmented-btn ${billingToggle === 'monthly' ? 'is-active' : ''}`}
                    onClick={() => setBillingToggle('monthly')}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={billingToggle === 'annual'}
                    className={`segmented-btn ${billingToggle === 'annual' ? 'is-active' : ''}`}
                    onClick={() => setBillingToggle('annual')}
                  >
                    <span>Annual</span>
                    <span className="segmented-save-tag">2 mo free</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="plan-tier-grid">
              {plans.map((p) => {
                const effectiveBranches =
                  p.maxBranches !== null ? Math.min(branchCount, p.maxBranches) : branchCount;
                const exceedsPlanMax = p.maxBranches !== null && branchCount > p.maxBranches;
                const quote = calculateSubscriptionQuote({
                  monthlyBaseCentavos: p.monthlyPriceCentavos,
                  annualBaseCentavos: p.annualPriceCentavos,
                  includedBranches: p.includedBranches,
                  extraBranchMonthlyCentavos: p.additionalBranchPriceCentavos,
                  extraBranchAnnualCentavos: p.additionalBranchAnnualCentavos,
                  billingPeriod: billingToggle,
                  branchCount: effectiveBranches,
                  currencyCode: p.currencyCode,
                });
                const isSamePlan = p.id === sub.plan.id;
                const isCurrent =
                  isSamePlan &&
                  billingToggle === sub.billingPeriod &&
                  effectiveBranches === sub.selectedBranchCount;
                const accent = resolvePlanAccent(p.code, p.badgeColor);
                const highlights = PLAN_HIGHLIGHTS[p.code] ?? [
                  `Included: ${p.includedBranches} branch(es)`,
                  `Storage: ${p.maxStorageMb ? `${p.maxStorageMb} MB` : 'Unlimited'}`,
                  `Analytics: ${p.analyticsTier}`,
                  `Support: ${p.supportSlaLabel ?? p.supportLevel}`,
                ];

                return (
                  <article
                    key={p.id}
                    className={`plan-tier-card plan-tier-card-accent ${isCurrent ? 'is-current' : ''}`}
                    style={{ '--plan-accent': accent.badgeBackground } as CSSProperties}
                  >
                    <div className="plan-card-header">
                      <div>
                        <div className="plan-card-eyebrow">{p.code.replace('_', ' ')}</div>
                        <h3 className="plan-card-title">{p.name}</h3>
                      </div>
                      <PlanBadge code={p.code} label={p.badgeLabel ?? p.name} color={p.badgeColor} />
                    </div>
                    <p className="plan-card-desc">{p.description || 'Full GYMPULSE Studio access.'}</p>

                    <div className="plan-price-row">
                      <div className="plan-price-main">
                        <span className="plan-price-amount">
                          {p.monthlyPriceCentavos !== null ? formatCentavos(quote.totalDueCentavos, p.currencyCode) : 'TBD'}
                        </span>
                        <span className="plan-price-unit">/ {billingToggle === 'annual' ? 'year' : 'month'}</span>
                      </div>
                      <div className="plan-price-sub">
                        {exceedsPlanMax
                          ? `Max ${p.maxBranches} location (single-branch plan)`
                          : billingToggle === 'annual' && p.monthlyPriceCentavos !== null
                            ? `Effective ${formatCentavos(quote.effectiveMonthlyCentavos, p.currencyCode)}/mo`
                            : `${p.includedBranches} included branch(es)${quote.extraBranchCount > 0 ? ` + ${quote.extraBranchCount} extra` : ''}`}
                      </div>
                      {billingToggle === 'annual' && quote.annualSavingsCentavos > 0 && (
                        <span className="plan-savings-note">
                          Save {formatCentavos(quote.annualSavingsCentavos, p.currencyCode)}/yr
                        </span>
                      )}
                    </div>

                    <ul className="plan-spec-list">
                      {highlights.map((item) => (
                        <li key={item} className="plan-spec-item">
                          <Check size={15} strokeWidth={2.5} style={{ color: accent.checkColor }} aria-hidden="true" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="plan-card-footer">
                      <button
                        type="button"
                        className={`btn ${isCurrent ? 'btn-secondary' : 'btn-primary'}`}
                        style={{
                          width: '100%',
                          ...(!isCurrent ? { background: accent.badgeBackground, borderColor: 'transparent' } : {}),
                        }}
                        disabled={busy || !isOwner || isCurrent}
                        onClick={() => void handleSelectPlan(p.code, effectiveBranches)}
                      >
                        {isCurrent
                          ? 'Active Selection'
                          : isSamePlan && (sub.status === 'preview' || sub.status === 'pending_payment' || sub.status === 'trialing')
                            ? `Update to ${effectiveBranches} Branch${effectiveBranches === 1 ? '' : 'es'} (${billingToggle})`
                            : sub.status === 'preview' || sub.status === 'pending_payment' || sub.status === 'trialing'
                              ? `Switch to ${p.name}`
                              : `Request ${p.name}`}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          {isOwner && (sub.status === 'preview' || sub.status === 'trialing' || sub.status === 'pending_payment') && (
            <form
              className="card"
              style={{ marginBottom: 18 }}
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (payRef.trim().length < 2) return;
                setConfirmPayOpen(true);
              }}
            >
              <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Submit Manual Payment Reference</h2>
              <p style={{ marginTop: 0, fontSize: '0.84rem', color: 'var(--slate-600)' }}>
                Launch billing uses manual confirmation. Paid entitlements activate only after Super Admin verifies your receipt.
              </p>
              <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr auto', alignItems: 'end' }}>
                <div className="field">
                  <label htmlFor="pay-ref">Payment Reference #</label>
                  <input id="pay-ref" value={payRef} onChange={(e) => setPayRef(e.target.value)} required placeholder="e.g. GCASH-2026-8831" />
                </div>
                <div className="field">
                  <label htmlFor="pay-notes">Notes (optional)</label>
                  <input id="pay-notes" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Bank / sender name" />
                </div>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  <Send size={14} aria-hidden="true" /> Submit Reference
                </button>
              </div>
            </form>
          )}

          {addons.length > 0 && (
            <div className="card" style={{ marginBottom: 18 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Available Add-Ons</h2>
              <div className="grid-2">
                {addons.map((a) => (
                  <div key={a.id} style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface-subtle)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong>{a.name}</strong>
                      <StatusChip tone="neutral" label={a.annualDiscountEligible ? 'Annual disc. ok' : 'Direct cost'} />
                    </div>
                    <p style={{ margin: '6px 0 0', fontSize: '0.82rem', color: 'var(--slate-600)' }}>
                      {a.description || a.addonType}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {sub.history && sub.history.length > 0 && (
            <div className="card" style={{ marginBottom: 18 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Subscription History</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Event</th>
                      <th>Plan Change</th>
                      <th>Status</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sub.history.map((h) => (
                      <tr key={h.id}>
                        <td className="tabular-nums">{new Date(h.createdAt).toLocaleString()}</td>
                        <td><code>{h.eventType}</code></td>
                        <td>{h.fromPlanCode ?? '—'} → <strong>{h.toPlanCode ?? '—'}</strong></td>
                        <td><StatusChip tone="neutral" label={h.toStatus ?? h.fromStatus ?? '—'} /></td>
                        <td style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>{h.reason ?? '—'}</td>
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
          <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 7 }}>
            <LifeBuoy size={17} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>Submit Support Ticket</span>
          </h2>
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label htmlFor="t-subj">Subject</label>
              <input id="t-subj" value={subject} onChange={(e) => setSubject(e.target.value)} required minLength={4} placeholder="Need help with plan upgrade" />
            </div>
            <div className="field">
              <label htmlFor="t-cat">Category</label>
              <select id="t-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="general">General</option>
                <option value="subscription">Subscription & Billing</option>
                <option value="qr">QR & Attendance</option>
                <option value="finance">Payments & Reports</option>
                <option value="sms">SMS Reminders</option>
              </select>
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="t-prio">Priority</label>
            <select id="t-prio" value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="t-desc">Description</label>
            <textarea id="t-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} required minLength={10} />
          </div>
          <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy}>
            <Send size={14} aria-hidden="true" /> Submit Ticket
          </button>
        </form>

        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Your Support Tickets ({tickets.length})</h2>
          {tickets.length === 0 ? (
            <EmptyState icon={LifeBuoy} title="No tickets yet" description="Billing and technical requests appear here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Status</th>
                    <th>Priority</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <strong>{t.subject}</strong>
                        <div style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>{t.category}</div>
                      </td>
                      <td>
                        <StatusChip
                          tone={t.status === 'resolved' || t.status === 'closed' ? 'success' : t.status === 'in_progress' ? 'info' : 'warning'}
                          label={t.status}
                        />
                      </td>
                      <td>{t.priority}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmPayOpen}
        title="Submit payment reference?"
        description={`Submit reference "${payRef}" for Super Admin review. Paid entitlements activate only once confirmed.`}
        confirmLabel="Submit Reference"
        busy={busy}
        onConfirm={() => void handleSubmitPayment()}
        onCancel={() => setConfirmPayOpen(false)}
      />

      <ConfirmDialog
        open={confirmTicketOpen}
        title="Submit support ticket?"
        description="Send this request to the GYMPULSE platform support team?"
        confirmLabel="Send Ticket"
        busy={busy}
        onConfirm={() => void executeTicket()}
        onCancel={() => setConfirmTicketOpen(false)}
      />
    </div>
  );
}
