import {
  formatCentavos,
  type OrganizationSubscriptionDto,
  type SubscriptionPlanDto,
  type SupportTicketDto,
} from '@gympulse/shared';
import { CreditCard, LifeBuoy, Send, ShieldCheck } from 'lucide-react';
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
  const [tickets, setTickets] = useState<SupportTicketDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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
          };
        }>('/subscription'),
        apiRequest<{ data: SupportTicketDto[] }>('/support/tickets'),
      ]);
      setSub(subRes.data.subscription);
      setPlans(subRes.data.availablePlans);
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

  const requestTicket = (e: FormEvent) => {
    e.preventDefault();
    setConfirmTicketOpen(true);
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
          {used}{unit} / {limit !== null ? `${limit}${unit}` : 'Configurable'}
        </div>
        {limit !== null ? (
          <div style={{ height: 6, background: 'var(--surface-muted)', borderRadius: 999, overflow: 'hidden' }}>
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                background: pct >= 90 ? 'var(--status-danger-ink)' : 'var(--primary-700)',
              }}
            />
          </div>
        ) : (
          <div className="stat-meta">No cap enforced on this tier yet</div>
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
            <span>Subscription & Support</span>
          </h1>
          <p className="page-subtitle">
            One subscription covers all same-owner branches. Zero automatic card charges during pilot.
          </p>
        </div>
        {sub && (
          <StatusChip
            tone={
              sub.status === 'active' || sub.status === 'trialing'
                ? 'success'
                : sub.status === 'grace' || sub.status === 'past_due'
                  ? 'warning'
                  : 'danger'
            }
            label={`${sub.plan.name} · ${sub.status}`}
          />
        )}
      </div>

      <ErrorBanner message={error} />

      {sub && (
        <>
          <div className="grid-3">
            {renderQuota('Active Branches', sub.usage.branches.used, sub.usage.branches.limit)}
            {renderQuota('Active Staff', sub.usage.staff.used, sub.usage.staff.limit)}
            {renderQuota('Storage Used', sub.usage.storageMb.used, sub.usage.storageMb.limit, ' MB')}
          </div>

          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <ShieldCheck size={17} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: '1.04rem' }}>Proposed Platform Plans (Configurable)</h2>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              Final commercial PHP prices and quotas are not finalized yet (D-009–D-015). Essential security, data access, and export are never locked behind paid tiers.
            </p>
            <div className="grid-4">
              {plans.map((p) => (
                <div
                  key={p.id}
                  style={{
                    border:
                      p.id === sub.plan.id
                        ? '2px solid var(--primary-700)'
                        : '1px solid var(--border)',
                    borderRadius: 10,
                    padding: 14,
                    background: p.id === sub.plan.id ? 'var(--primary-50)' : '#fff',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <strong>{p.name}</strong>
                    {p.id === sub.plan.id && <StatusChip tone="info" label="Current" />}
                  </div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 700, marginBottom: 4 }}>
                    {p.monthlyPriceCentavos !== null
                      ? `${formatCentavos(p.monthlyPriceCentavos, p.currencyCode)}/mo`
                      : 'TBD (Proposed)'}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--slate-600)' }}>
                    {p.description}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>SaaS Billing Records</h2>
            {sub.billingRecords.length === 0 ? (
              <EmptyState
                title="No SaaS billing records"
                description="Separate from gym-to-member payments. Pilot runs with zero automatic charges."
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Provider</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sub.billingRecords.map((b) => (
                      <tr key={b.id}>
                        <td style={{ fontSize: '0.82rem' }}>{new Date(b.recordedAt).toLocaleDateString()}</td>
                        <td style={{ textTransform: 'capitalize' }}>{b.recordType.replace(/_/g, ' ')}</td>
                        <td className="tabular-nums">{formatCentavos(b.amountCentavos, b.currencyCode)}</td>
                        <td><StatusChip tone={b.status === 'paid' ? 'success' : b.status === 'pending' ? 'warning' : 'danger'} label={b.status} /></td>
                        <td><code>{b.providerName}</code></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Support Tickets */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <LifeBuoy size={18} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
          <h2 style={{ margin: 0, fontSize: '1.04rem' }}>Support Requests</h2>
        </div>

        <form className="form-grid" style={{ marginBottom: 18 }} onSubmit={requestTicket}>
          <div className="grid-3">
            <div className="field">
              <label htmlFor="st-subj">Subject</label>
              <input id="st-subj" required minLength={4} value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="st-cat">Category</label>
              <select id="st-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="general">General</option>
                <option value="subscription">Subscription / Plan</option>
                <option value="attendance">Attendance & QR</option>
                <option value="finance">Payments & Reports</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="st-prio">Priority</label>
              <select
                id="st-prio"
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'low' | 'normal' | 'high' | 'urgent')}
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="st-desc">Description</label>
            <textarea
              id="st-desc"
              required
              minLength={10}
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!isOwner && auth?.role !== 'branch_manager'}>
              <Send size={14} aria-hidden="true" />
              <span>Submit Support Ticket</span>
            </button>
          </div>
        </form>

        {tickets.length === 0 ? (
          <EmptyState title="No tickets submitted" description="Contact platform support directly from here." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Resolution</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <tr key={t.id}>
                    <td><strong>{t.subject}</strong></td>
                    <td style={{ textTransform: 'capitalize' }}>{t.category}</td>
                    <td>
                      <StatusChip
                        tone={t.status === 'resolved' || t.status === 'closed' ? 'success' : 'warning'}
                        label={t.status.replace(/_/g, ' ')}
                      />
                    </td>
                    <td style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>
                      {t.resolutionNote ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmTicketOpen}
        title="Submit Support Ticket?"
        description={`Send "${subject.trim()}" (${priority}) to GYMPULSE Platform Support?`}
        confirmLabel="Submit Ticket"
        busy={busy}
        onConfirm={() => void executeTicket()}
        onCancel={() => setConfirmTicketOpen(false)}
      />
    </div>
  );
}
