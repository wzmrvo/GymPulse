import type { NotificationLogDto } from '@gympulse/shared';
import { AlertTriangle, FlaskConical, MessageSquare } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState } from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

interface SmsUsageSummary {
  periodKey: string;
  provider: string;
  isSimulated: boolean;
  monthlyCredits: number;
  purchasedPackCredits: number;
  usedCredits: number;
  remainingCredits: number;
  percentUsed: number;
  warningLevel: 'none' | '80' | '90' | '100';
  history: Array<{
    id: string;
    entryType: string;
    creditsDelta: number;
    sourceRef: string | null;
    notes: string | null;
    createdAt: string;
  }>;
}

interface NotificationQueueItem {
  id: string;
  memberId: string;
  memberName: string;
  eventType: string;
  eventDate: string;
  channel: string;
  status: string;
  bodyPreview: string;
  providerName: string;
  isSimulated: boolean;
  suppressedReason: string | null;
  errorCode: string | null;
  sentAt: string | null;
  createdAt: string;
}

const EVENT_LABELS: Record<string, string> = {
  payment_due: 'Payment Due',
  payment_overdue: 'Payment Overdue',
  membership_expiring: 'Membership Expiring',
  payment_received: 'Payment Received',
  inactive_member: 'Check-In Reminder',
};

function queueStatusBadge(status: string): string {
  if (status === 'sent') return 'badge-green';
  if (status === 'queued' || status === 'queued_quiet_hours' || status === 'suppressed') return 'badge-amber';
  return 'badge-red';
}

export function NotificationsPage() {
  const { auth } = useAuth();
  const [logs, setLogs] = useState<NotificationLogDto[]>([]);
  const [usage, setUsage] = useState<SmsUsageSummary | null>(null);
  const [queue, setQueue] = useState<NotificationQueueItem[]>([]);
  const [activeTab, setActiveTab] = useState<'queue' | 'logs' | 'ledger'>('queue');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [confirmRunOpen, setConfirmRunOpen] = useState(false);
  const [running, setRunning] = useState(false);

  const isOwner = auth?.role === 'owner';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [logsRes, usageRes, queueRes] = await Promise.all([
        apiRequest<{ data: NotificationLogDto[] }>('/notifications/logs'),
        apiRequest<{ data: SmsUsageSummary }>('/notifications/sms/usage').catch(() => null),
        apiRequest<{ data: NotificationQueueItem[] }>('/notifications/queue').catch(() => null),
      ]);
      setLogs(logsRes.data);
      if (usageRes) setUsage(usageRes.data);
      if (queueRes) setQueue(queueRes.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load SMS reminders');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runReminders = async () => {
    setError('');
    setResult('');
    setRunning(true);
    try {
      const res = await apiRequest<{
        data: { provider: string; sent: number; suppressed: number; skippedDuplicate: number; failed: number };
      }>('/notifications/run-expiry-reminders', { method: 'POST', body: JSON.stringify({}) });
      const d = res.data;
      setResult(`Provider "${d.provider}": ${d.sent} sent, ${d.suppressed} suppressed, ${d.skippedDuplicate} duplicate skipped, ${d.failed} failed.`);
      setConfirmRunOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Reminder run failed');
    } finally {
      setRunning(false);
    }
  };

  if (loading) return <LoadingState label="Loading SMS credits and queue..." />;

  const barColor =
    usage?.warningLevel === '100'
      ? 'var(--status-danger-ink)'
      : usage?.warningLevel === '90' || usage?.warningLevel === '80'
        ? 'var(--status-warning-ink)'
        : 'var(--brand-cyan-dark, #0284c7)';

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">SMS Reminders & Spend</h1>
          <p className="page-subtitle">
            Track monthly SMS credits, delivery queue, and quiet-hours scheduling (21:00–07:00 Asia/Manila).
            {usage?.isSimulated !== false && ' Messages run in simulated mode (₱0 spend).'}
          </p>
        </div>
        {isOwner && (
          <button type="button" className="btn btn-primary" onClick={() => setConfirmRunOpen(true)}>
            Run Expiry Reminders
          </button>
        )}
      </div>

      <ErrorBanner message={error} />
      {result && <div className="alert alert-success">{result}</div>}

      {usage && (
        <div className="card" style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <MessageSquare size={17} aria-hidden="true" />
              <strong style={{ fontSize: '0.96rem' }}>SMS Credits — {usage.periodKey}</strong>
              {usage.isSimulated && (
                <span className="badge badge-amber" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <FlaskConical size={12} aria-hidden="true" />
                  Simulated ({usage.provider})
                </span>
              )}
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--slate-600)' }}>
              Running out of SMS credits never blocks check-in or payments.
            </span>
          </div>

          {usage.warningLevel !== 'none' && (
            <div
              className={`alert ${usage.warningLevel === '100' ? 'alert-error' : 'alert-warning'}`}
              style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}
            >
              <AlertTriangle size={16} aria-hidden="true" />
              <span>
                {usage.warningLevel === '100'
                  ? 'SMS credit balance is exhausted (100%). New SMS reminders will queue as insufficient credits until topped up or next monthly grant.'
                  : `You have used ${usage.percentUsed}% of this month's SMS credits (${usage.warningLevel}% threshold). Consider an SMS credit pack.`}
              </span>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
            <div>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Monthly Included</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{usage.monthlyCredits}</div>
            </div>
            <div>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Purchased Packs</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{usage.purchasedPackCredits}</div>
            </div>
            <div>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Used This Month</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{usage.usedCredits}</div>
            </div>
            <div>
              <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Remaining</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{usage.remainingCredits}</div>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 4 }}>
            <div style={{ height: 8, borderRadius: 999, background: 'var(--surface-muted)', overflow: 'hidden' }}>
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  background: barColor,
                  transformOrigin: 'left center',
                  transform: `scaleX(${Math.min(100, Math.max(0, usage.percentUsed)) / 100})`,
                  transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              />
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--slate-500)' }}>{usage.percentUsed}% used</div>
          </div>
        </div>
      )}

      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'queue' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setActiveTab('queue')}
          >
            Notification Queue ({queue.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'logs' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setActiveTab('logs')}
          >
            Delivery Logs ({logs.length})
          </button>
          {usage && (
            <button
              type="button"
              className={`btn btn-sm ${activeTab === 'ledger' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveTab('ledger')}
            >
              Credit History ({usage.history.length})
            </button>
          )}
        </div>

        {activeTab === 'queue' && (
          <div key="queue" className="tab-panel-enter">
          {queue.length === 0 ? (
            <EmptyState
              title="No queued notifications yet"
              description="Reminders triggered from Retention & Recovery or payment events appear here with idempotency protection."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Event</th>
                    <th>Channel</th>
                    <th>Status</th>
                    <th>Mode</th>
                    <th>Reason</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.map((q) => (
                    <tr key={q.id}>
                      <td>{q.memberName}</td>
                      <td>{EVENT_LABELS[q.eventType] ?? q.eventType}</td>
                      <td style={{ textTransform: 'uppercase', fontSize: '0.76rem' }}>{q.channel}</td>
                      <td>
                        <span className={`badge ${queueStatusBadge(q.status)}`}>
                          {q.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td>
                        <span className="badge badge-slate">
                          {q.isSimulated ? 'Simulated' : 'Live'}
                        </span>
                      </td>
                      <td>{q.suppressedReason ?? q.errorCode ?? '—'}</td>
                      <td style={{ fontSize: '0.82rem' }}>{q.eventDate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </div>
        )}

        {activeTab === 'logs' && (
          logs.length === 0 ? (
            <EmptyState title="No SMS events yet" description="Assign memberships and trigger expiry reminders to see masked logs." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Template</th><th>Phone (Masked)</th><th>Provider</th><th>Status</th><th>Reason</th><th>Time</th></tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td><code>{l.templateKey}</code></td>
                      <td>{l.phoneMasked}</td>
                      <td>{l.providerName}</td>
                      <td>
                        <span className={`badge ${l.status === 'sent' ? 'badge-green' : l.status === 'suppressed' ? 'badge-amber' : 'badge-red'}`}>
                          {l.status}
                        </span>
                      </td>
                      <td>{l.suppressedReason ?? l.errorCode ?? '—'}</td>
                      <td style={{ fontSize: '0.82rem' }}>{new Date(l.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {activeTab === 'ledger' && usage && (
          usage.history.length === 0 ? (
            <EmptyState title="No credit history yet" description="Monthly credit grants, pack purchases, and debits appear here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Type</th><th>Delta</th><th>Reference</th><th>Notes</th><th>Time</th></tr>
                </thead>
                <tbody>
                  {usage.history.map((h) => (
                    <tr key={h.id}>
                      <td><code>{h.entryType}</code></td>
                      <td style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: h.creditsDelta >= 0 ? 'var(--status-success-ink)' : 'var(--status-danger-ink)' }}>
                        {h.creditsDelta >= 0 ? `+${h.creditsDelta}` : h.creditsDelta}
                      </td>
                      <td>{h.sourceRef ?? '—'}</td>
                      <td>{h.notes ?? '—'}</td>
                      <td style={{ fontSize: '0.82rem' }}>{new Date(h.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      <ConfirmDialog
        open={confirmRunOpen}
        title="Run Expiry Reminders?"
        description="Dispatch expiry reminder checks for consenting active members using the configured SMS provider (currently simulated — ₱0 spend). Duplicates are skipped automatically."
        confirmLabel="Run Reminders"
        busy={running}
        onConfirm={() => void runReminders()}
        onCancel={() => setConfirmRunOpen(false)}
      />
    </div>
  );
}
