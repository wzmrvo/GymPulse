import type { NotificationLogDto } from '@gympulse/shared';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState } from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

export function NotificationsPage() {
  const { auth } = useAuth();
  const [logs, setLogs] = useState<NotificationLogDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [confirmRunOpen, setConfirmRunOpen] = useState(false);
  const [running, setRunning] = useState(false);

  const isOwner = auth?.role === 'owner';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ data: NotificationLogDto[] }>('/notifications/logs');
      setLogs(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load SMS logs');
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

  if (loading) return <LoadingState label="Loading SMS reminder logs..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">SMS Reminders</h1>
          <p className="page-subtitle">Running on MockSmsProvider (₱0 spend). Zero Gym ID, amounts, or raw phone numbers in logs.</p>
        </div>
        {isOwner && (
          <button type="button" className="btn btn-primary" onClick={() => setConfirmRunOpen(true)}>
            Run Expiry Reminders
          </button>
        )}
      </div>

      <ErrorBanner message={error} />
      {result && <div className="alert alert-success">{result}</div>}

      <div className="card">
        {logs.length === 0 ? (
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
        )}
      </div>

      <ConfirmDialog
        open={confirmRunOpen}
        title="Run Expiry Reminders?"
        description="Dispatch expiry reminder checks for consenting active members using the configured SMS provider (currently MockSmsProvider — ₱0 spend). Duplicates are skipped automatically."
        confirmLabel="Run Reminders"
        busy={running}
        onConfirm={() => void runReminders()}
        onCancel={() => setConfirmRunOpen(false)}
      />
    </div>
  );
}
