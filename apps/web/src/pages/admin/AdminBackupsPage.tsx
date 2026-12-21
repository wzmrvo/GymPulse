import type { BackupRecordDto, RestoreOperationDto } from '@gympulse/shared';
import { CheckCircle2, DatabaseBackup, FlaskConical, Plus, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { PasswordInput } from '../../components/PasswordInput';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminBackupsPage() {
  const { showToast } = useToast();
  const [backups, setBackups] = useState<BackupRecordDto[]>([]);
  const [restores, setRestores] = useState<RestoreOperationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRecord, setConfirmRecord] = useState(false);

  // Restore test modal
  const [restoreTarget, setRestoreTarget] = useState<BackupRecordDto | null>(null);
  const [recoveryPlan, setRecoveryPlan] = useState('Verify manifest checksum and table count match live Neon schema');
  const [reauthPassword, setReauthPassword] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [bRes, rRes] = await Promise.all([
        apiRequest<{ data: BackupRecordDto[] }>('/admin/backups'),
        apiRequest<{ data: RestoreOperationDto[] }>('/admin/backups/restores'),
      ]);
      setBackups(bRes.data);
      setRestores(rRes.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load backup inventory');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRecordSnapshot = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/backups/record', {
        method: 'POST',
        body: JSON.stringify({
          backupType: 'database',
          note: 'Recorded from Super Admin Backup & Recovery Center',
        }),
      });
      showToast('Backup inventory manifest recorded with SHA-256 checksum.', 'success');
      setConfirmRecord(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to record backup manifest');
      setConfirmRecord(false);
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/backups/${id}/verify`, { method: 'POST' });
      showToast('Backup checksum & table inventory verified.', 'success');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreTest = async () => {
    if (!restoreTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/backups/${restoreTarget.id}/restore-test`, {
        method: 'POST',
        body: JSON.stringify({
          targetScope: 'isolated_verification_check',
          mode: 'dry_run_test',
          recoveryPlan: recoveryPlan.trim(),
          reauthPassword,
        }),
      });
      showToast('Audited dry-run restore test completed.', 'success');
      setRestoreTarget(null);
      setReauthPassword('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Restore test failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading && backups.length === 0) return <LoadingState label="Loading backup center..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Backup & Recovery Center</h1>
          <p className="page-subtitle">
            Protected snapshot inventory, SHA-256 integrity verification, and audited dry-run restore testing. Backups are shielded from ordinary cleanup.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setConfirmRecord(true)} disabled={busy}>
          <Plus size={15} aria-hidden="true" /> Record Manifest Snapshot
        </button>
      </div>

      <ErrorBanner message={error} />

      <div className="card" style={{ marginBottom: 18 }}>
        <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <DatabaseBackup size={16} aria-hidden="true" /> Restore-Point Inventory ({backups.length})
        </h2>
        {backups.length === 0 ? (
          <EmptyState icon={DatabaseBackup} title="No manifests yet" description="Record a database inventory manifest to verify checksums and run dry-run restore tests." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Type</th>
                  <th>Tables</th>
                  <th>DB Size</th>
                  <th>Checksum</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>{new Date(b.createdAt).toLocaleString()}</td>
                    <td><code>{b.backupType}</code></td>
                    <td>{b.tableCount}</td>
                    <td>{formatBytes(b.sizeBytes)}</td>
                    <td><code>{b.checksumSha256.slice(0, 12)}…</code></td>
                    <td>
                      <StatusChip
                        tone={b.status === 'verified' ? 'success' : b.status === 'failed' ? 'danger' : 'warning'}
                        label={b.status}
                      />
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {b.status !== 'verified' && (
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleVerify(b.id)}>
                            <ShieldCheck size={13} aria-hidden="true" /> Verify
                          </button>
                        )}
                        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setRestoreTarget(b)}>
                          <FlaskConical size={13} aria-hidden="true" /> Dry-Run Test
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <CheckCircle2 size={16} aria-hidden="true" /> Restore Operations & Test Log ({restores.length})
        </h2>
        {restores.length === 0 ? (
          <EmptyState icon={FlaskConical} title="No restore tests yet" description="Execute a dry-run test on any backup manifest above." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Executed</th>
                  <th>Backup</th>
                  <th>Mode</th>
                  <th>Status</th>
                  <th>Recovery Plan</th>
                </tr>
              </thead>
              <tbody>
                {restores.map((r) => (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>{new Date(r.createdAt).toLocaleString()}</td>
                    <td><code>{r.backupId.slice(0, 8)}…</code></td>
                    <td><code>{r.mode}</code></td>
                    <td><StatusChip tone={r.status === 'completed' ? 'success' : 'info'} label={r.status} /></td>
                    <td style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>{r.recoveryPlan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmRecord}
        title="Record backup inventory manifest?"
        description="Generates a SHA-256 metadata manifest of all public tables and current database size without invoking paid external backup infrastructure."
        confirmLabel="Record Snapshot"
        busy={busy}
        onConfirm={() => void handleRecordSnapshot()}
        onCancel={() => setConfirmRecord(false)}
      />

      {restoreTarget && (
        <div className="modal-backdrop" onClick={() => setRestoreTarget(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <h3 style={{ marginTop: 0 }}>Audited Dry-Run Restore Test</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              Validates checksum integrity and compares table count against the live database without mutating production data.
            </p>
            <div className="field">
              <label htmlFor="rst-plan">Recovery Plan (min 10 chars)</label>
              <textarea id="rst-plan" rows={3} value={recoveryPlan} onChange={(e) => setRecoveryPlan(e.target.value)} />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="rst-pw">Admin Password Confirmation</label>
              <PasswordInput id="rst-pw" value={reauthPassword} onChange={(e) => setReauthPassword(e.target.value)} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setRestoreTarget(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || recoveryPlan.trim().length < 10 || reauthPassword.length < 8}
                onClick={() => void handleRestoreTest()}
              >
                Run Dry-Run Test
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
