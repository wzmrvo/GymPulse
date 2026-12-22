import type {
  AdminOrganizationRowDto,
  AdminStorageOrgRowDto,
  CursorPage,
  DeletionRequestDto,
  DeletionTargetType,
  LegalHoldDto,
  StorageBreakdownRowDto,
  StorageHealthDto,
} from '@gympulse/shared';
import { Building2, CheckCircle2, HardDrive, Lock, PauseCircle, ShieldAlert, Trash2, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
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

function deletionTone(status: DeletionRequestDto['status']): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  if (status === 'executed') return 'success';
  if (status === 'approved') return 'info';
  if (status === 'analyzed' || status === 'identified') return 'warning';
  if (status === 'blocked_retention' || status === 'rejected') return 'danger';
  return 'neutral';
}

export function AdminStorageDeletionPage() {
  const { showToast } = useToast();
  const [orgs, setOrgs] = useState<AdminStorageOrgRowDto[]>([]);
  const [dirOrgs, setDirOrgs] = useState<AdminOrganizationRowDto[]>([]);
  const [breakdown, setBreakdown] = useState<StorageBreakdownRowDto[]>([]);
  const [deletions, setDeletions] = useState<DeletionRequestDto[]>([]);
  const [health, setHealth] = useState<StorageHealthDto | null>(null);
  const [holds, setHolds] = useState<LegalHoldDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Direct permanent org deletion modal
  const [deleteOrgTarget, setDeleteOrgTarget] = useState<AdminOrganizationRowDto | null>(null);
  const [deleteOrgConfirm, setDeleteOrgConfirm] = useState('');
  const [deleteOrgReason, setDeleteOrgReason] = useState('');
  const [deleteOrgStartedAt, setDeleteOrgStartedAt] = useState('');
  const [deleteOrgSeconds, setDeleteOrgSeconds] = useState(5);

  // Create deletion analysis form
  const [orgFilter, setOrgFilter] = useState('');
  const [targetType, setTargetType] = useState<DeletionTargetType>('safe_temp_files');
  const [reason, setReason] = useState('');
  const [confirmAnalyze, setConfirmAnalyze] = useState(false);

  // Legal hold form
  const [holdOrgId, setHoldOrgId] = useState('');
  const [holdReason, setHoldReason] = useState('');
  const [releaseHoldTarget, setReleaseHoldTarget] = useState<LegalHoldDto | null>(null);
  const [releaseReason, setReleaseReason] = useState('Legal/audit review completed');
  const [releasePw, setReleasePw] = useState('');

  // Action modal on existing deletion request
  const [pendingAction, setPendingAction] = useState<{
    id: string;
    action: 'approve' | 'execute' | 'reject';
    targetType: string;
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [typedConfirm, setTypedConfirm] = useState('');
  const [execPassword, setExecPassword] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [orgsRes, dirRes, brkRes, delRes, hRes, lhRes] = await Promise.all([
        apiRequest<{ data: AdminStorageOrgRowDto[] }>('/admin/storage'),
        apiRequest<CursorPage<AdminOrganizationRowDto>>('/admin/organizations'),
        apiRequest<{ data: StorageBreakdownRowDto[] }>('/admin/storage/breakdown'),
        apiRequest<{ data: DeletionRequestDto[] }>('/admin/deletions'),
        apiRequest<{ data: StorageHealthDto }>('/admin/storage/health'),
        apiRequest<{ data: LegalHoldDto[] }>('/admin/legal-holds'),
      ]);
      setOrgs(orgsRes.data);
      setDirOrgs(dirRes.data);
      setBreakdown(brkRes.data);
      setDeletions(delRes.data);
      setHealth(hRes.data);
      setHolds(lhRes.data);
      if (orgsRes.data.length > 0 && !holdOrgId) {
        setHoldOrgId(orgsRes.data[0]!.organizationId);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load storage control center');
    } finally {
      setLoading(false);
    }
  }, [holdOrgId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!deleteOrgTarget || deleteOrgSeconds <= 0) return;
    const t = window.setTimeout(() => setDeleteOrgSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [deleteOrgTarget, deleteOrgSeconds]);

  const openDeleteOrgModal = (org: AdminOrganizationRowDto) => {
    setDeleteOrgTarget(org);
    setDeleteOrgConfirm('');
    setDeleteOrgReason('');
    setDeleteOrgStartedAt(new Date().toISOString());
    setDeleteOrgSeconds(5);
    setError('');
  };

  const handleSuspendForDelete = async (org: AdminOrganizationRowDto) => {
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/organizations/${org.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'suspended', reason: 'Suspended by Super Admin prior to permanent deletion' }),
      });
      showToast(`${org.name} suspended. You can now permanently delete it.`, 'success');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to suspend organization');
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDeleteOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!deleteOrgTarget || deleteOrgSeconds > 0 || deleteOrgConfirm !== 'DELETE') return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/platform-monitor/organizations/${deleteOrgTarget.id}`, {
        method: 'DELETE',
        body: JSON.stringify({
          confirmation: 'DELETE',
          countdownStartedAt: deleteOrgStartedAt,
          reason: deleteOrgReason.trim(),
        }),
      });
      showToast(`Permanently deleted "${deleteOrgTarget.name}" from PostgreSQL.`, 'success');
      setDeleteOrgTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to permanently delete organization');
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyze = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/deletions', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: orgFilter || null,
          targetType,
          reason: reason.trim(),
        }),
      });
      showToast(
        targetType === 'protected_ledger_blocked'
          ? 'Blocked by retention policy and recorded in audit log.'
          : 'Candidate analysis created and recorded in audit log.',
        targetType === 'protected_ledger_blocked' ? 'info' : 'success',
      );
      setReason('');
      setConfirmAnalyze(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to analyze deletion request');
      setConfirmAnalyze(false);
    } finally {
      setBusy(false);
    }
  };

  const handleTransition = async () => {
    if (!pendingAction) return;
    setBusy(true);
    setError('');
    try {
      const payload =
        pendingAction.action === 'execute'
          ? {
              reason: actionReason.trim(),
              typedConfirmation: typedConfirm,
              reauthPassword: execPassword,
            }
          : { reason: actionReason.trim() };

      await apiRequest(`/admin/deletions/${pendingAction.id}/${pendingAction.action}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast(`Deletion request ${pendingAction.action}d. Audit trail updated.`, 'success');
      setPendingAction(null);
      setActionReason('');
      setTypedConfirm('');
      setExecPassword('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : `Unable to ${pendingAction.action} request`);
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceHold = async (e: FormEvent) => {
    e.preventDefault();
    if (!holdOrgId || holdReason.trim().length < 10) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/legal-holds', {
        method: 'POST',
        body: JSON.stringify({ organizationId: holdOrgId, scope: 'all_records', reason: holdReason.trim() }),
      });
      showToast('Legal hold placed. Deletions for this organization are blocked.', 'success');
      setHoldReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to place legal hold');
    } finally {
      setBusy(false);
    }
  };

  const handleReleaseHold = async () => {
    if (!releaseHoldTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/legal-holds/${releaseHoldTarget.id}/release`, {
        method: 'POST',
        body: JSON.stringify({ reason: releaseReason.trim(), reauthPassword: releasePw }),
      });
      showToast('Legal hold released.', 'success');
      setReleaseHoldTarget(null);
      setReleasePw('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to release legal hold');
    } finally {
      setBusy(false);
    }
  };

  if (loading && orgs.length === 0) return <LoadingState label="Loading storage control center..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Storage Control & Deletion Center</h1>
          <p className="page-subtitle">
            Monitor database, object, and backup storage separately. Enforce Category A/B/C rules, legal holds, typed confirmation, and password-reauthenticated permanent deletion.
          </p>
        </div>
        <StatusChip tone="warning" icon={ShieldAlert} label="Legal Hold & Retention Guarded" />
      </div>

      <ErrorBanner message={error} />

      {health && (
        <div className="grid-4" style={{ marginBottom: 18 }}>
          <div className="card stat-card">
            <div className="stat-label">PostgreSQL Database</div>
            <div className="stat-value">{formatBytes(health.databaseSizeBytes)}</div>
            <div className="stat-meta">Not counted in tenant quota</div>
          </div>
          <div className="card stat-card">
            <div className="stat-label">Tenant Object Storage</div>
            <div className="stat-value">{formatBytes(health.objectStorageBytes)}</div>
            <div className="stat-meta">Warn {health.thresholds.warningPct}% · Crit {health.thresholds.criticalPct}%</div>
          </div>
          <div className="card stat-card">
            <div className="stat-label">Backup Storage</div>
            <div className="stat-value">{formatBytes(health.backupStorageBytes)}</div>
            <div className="stat-meta">Protected & separate from quotas</div>
          </div>
          <div className="card stat-card">
            <div className="stat-label">Reclaimable (Cat A)</div>
            <div className="stat-value">{formatBytes(health.reclaimableSafeTempBytes)}</div>
            <div className="stat-meta">Safe temporary files only</div>
          </div>
        </div>
      )}

      <div className="grid-2" style={{ marginBottom: 18 }}>
        <form className="card" onSubmit={(e) => void handlePlaceHold(e)}>
          <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Lock size={16} aria-hidden="true" /> Legal Holds (Blocks All Deletions)
          </h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="lh-org">Organization</label>
              <select id="lh-org" value={holdOrgId} onChange={(e) => setHoldOrgId(e.target.value)}>
                {orgs.map((o) => (
                  <option key={o.organizationId} value={o.organizationId}>{o.organizationName}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="lh-reason">Hold Reason (min 10 chars)</label>
              <input id="lh-reason" value={holdReason} onChange={(e) => setHoldReason(e.target.value)} minLength={10} required placeholder="e.g. Pending compliance audit" />
            </div>
          </div>
          <button type="submit" className="btn btn-secondary" style={{ marginTop: 10 }} disabled={busy || !holdOrgId}>
            Place Legal Hold
          </button>
          {holds.length > 0 && (
            <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
              {holds.slice(0, 6).map((h) => (
                <div key={h.id} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--slate-200)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontSize: '0.82rem' }}>
                    <strong>{h.organizationName ?? h.organizationId.slice(0, 8)}</strong> — {h.reason}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <StatusChip tone={h.status === 'active' ? 'danger' : 'neutral'} label={h.status} />
                    {h.status === 'active' && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReleaseHoldTarget(h)}>
                        Release
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </form>

        <form
          className="card"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (reason.trim().length < 10) {
              setError('Please provide at least 10 characters explaining this deletion analysis.');
              return;
            }
            setConfirmAnalyze(true);
          }}
        >
          <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Trash2 size={16} aria-hidden="true" /> Identify & Analyze Deletion Candidates
          </h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="del-org">Organization Scope</label>
              <select id="del-org" value={orgFilter} onChange={(e) => setOrgFilter(e.target.value)}>
                <option value="">All Organizations</option>
                {orgs.map((o) => (
                  <option key={o.organizationId} value={o.organizationId}>
                    {o.organizationName} ({formatBytes(o.totalBytes)})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="del-target">Target Category</label>
              <select id="del-target" value={targetType} onChange={(e) => setTargetType(e.target.value as DeletionTargetType)}>
                <option value="safe_temp_files">Cat A: Safe Temp Files</option>
                <option value="orphaned_files">Cat A: Orphaned Files (safe_temp)</option>
                <option value="expired_exports">Cat B: Expired Exports (conditional)</option>
                <option value="protected_ledger_blocked">Cat C: Protected Ledgers (blocked)</option>
              </select>
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="del-reason">Reason / Ticket Reference (min 10 chars)</label>
            <input id="del-reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={10} placeholder="e.g. Monthly safe_temp cleanup review" />
          </div>
          <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy}>
            Analyze Candidates
          </button>
        </form>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Storage Breakdown by Organization, Branch & Type</h2>
        {breakdown.length === 0 ? (
          <EmptyState icon={HardDrive} title="No stored files yet" description="Uploaded logos, member photos, and safe temp files will appear here." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Branch</th>
                  <th>Entity Type</th>
                  <th>Files</th>
                  <th>Total Size</th>
                  <th>Reclaimable</th>
                </tr>
              </thead>
              <tbody>
                {breakdown.map((b, i) => (
                  <tr key={`${b.organizationId}-${b.branchId ?? 'org'}-${b.entityType}-${i}`}>
                    <td><strong>{b.organizationName}</strong></td>
                    <td>{b.branchName ?? 'Org-level'}</td>
                    <td><code>{b.entityType}</code></td>
                    <td>{b.fileCount}</td>
                    <td>{formatBytes(b.totalBytes)}</td>
                    <td>{formatBytes(b.reclaimableSafeTempBytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <CheckCircle2 size={16} aria-hidden="true" /> Controlled Deletion Requests ({deletions.length})
        </h2>
        {deletions.length === 0 ? (
          <EmptyState icon={Trash2} title="No deletion requests" description="Run a candidate analysis above to initiate a retention-checked workflow." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Scope</th>
                  <th>Category / Target</th>
                  <th>Impact</th>
                  <th>Status</th>
                  <th>Reason</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {deletions.map((d) => (
                  <tr key={d.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>{new Date(d.createdAt).toLocaleString()}</td>
                    <td>{d.organizationName ?? 'All Orgs'}</td>
                    <td>
                      <code style={{ fontSize: '0.78rem' }}>{d.targetType}</code>
                      <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>{d.dataCategory}</div>
                    </td>
                    <td style={{ fontSize: '0.82rem' }}>
                      {d.candidateCount} file(s) · {formatBytes(d.reclaimableBytes)}
                    </td>
                    <td><StatusChip tone={deletionTone(d.status)} label={d.status} /></td>
                    <td style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>{d.reason}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {d.status === 'analyzed' && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              setActionReason('Approved after verifying retention & legal hold checks');
                              setPendingAction({ id: d.id, action: 'approve', targetType: d.targetType });
                            }}
                          >
                            Approve
                          </button>
                        )}
                        {d.status === 'approved' && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => {
                              setActionReason('Executing approved safe_temp deletion workflow');
                              setTypedConfirm('');
                              setExecPassword('');
                              setPendingAction({ id: d.id, action: 'execute', targetType: d.targetType });
                            }}
                          >
                            Execute
                          </button>
                        )}
                        {(d.status === 'analyzed' || d.status === 'approved') && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setActionReason('Rejected pending additional retention review');
                              setPendingAction({ id: d.id, action: 'reject', targetType: d.targetType });
                            }}
                          >
                            <XCircle size={14} aria-hidden="true" /> Reject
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

      {/* Direct Permanent Organization Deletion (Connected to PostgreSQL) */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 7 }}>
              <Building2 size={17} style={{ color: 'var(--status-danger-ink)' }} aria-hidden="true" />
              <span>Organizations — Permanent Deletion ({dirOrgs.length})</span>
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: 'var(--slate-600)' }}>
              Active organizations must be suspended or archived first. Deleting executes atomically in PostgreSQL with an immutable platform audit log.
            </p>
          </div>
          <StatusChip tone="danger" label="DB-Connected" />
        </div>
        {dirOrgs.length === 0 ? (
          <EmptyState icon={Building2} title="No organizations found" description="Organizations appear here when registered." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Status</th>
                  <th>Branches / Staff</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {dirOrgs.map((org) => (
                  <tr key={org.id}>
                    <td>
                      <strong>{org.name}</strong>
                      <div style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}><code>{org.slug}</code></div>
                    </td>
                    <td>
                      <StatusChip
                        tone={org.status === 'active' ? 'success' : org.status === 'suspended' ? 'warning' : 'neutral'}
                        label={org.status}
                      />
                    </td>
                    <td className="tabular-nums">{org.branchCount} br. · {org.staffCount} staff</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {org.status === 'active' ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() => void handleSuspendForDelete(org)}
                        >
                          <PauseCircle size={13} aria-hidden="true" /> Suspend First
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={busy}
                          onClick={() => openDeleteOrgModal(org)}
                        >
                          <Trash2 size={13} aria-hidden="true" /> Delete Permanently
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {deleteOrgTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Permanently delete organization">
          <form className="modal-card form-grid" onSubmit={(e) => void handlePermanentDeleteOrg(e)} style={{ maxWidth: 480 }}>
            <h3 style={{ margin: 0, color: 'var(--status-danger-ink)' }}>
              Permanently Delete: {deleteOrgTarget.name}
            </h3>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              Removes <strong>{deleteOrgTarget.name}</strong> (<code>{deleteOrgTarget.slug}</code>) and all its branches, members, attendance, payments, files, and subscriptions directly from Neon PostgreSQL. An immutable platform audit record is kept.
            </p>
            <div className="field">
              <label htmlFor="sd-del-reason">Audit Reason (min 10 chars)</label>
              <textarea
                id="sd-del-reason"
                required
                minLength={10}
                placeholder="e.g., Cleanup archived test organization per owner request"
                value={deleteOrgReason}
                onChange={(e) => setDeleteOrgReason(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="sd-del-confirm">Type <code>DELETE</code> to confirm</label>
              <input
                id="sd-del-confirm"
                required
                placeholder="DELETE"
                value={deleteOrgConfirm}
                onChange={(e) => setDeleteOrgConfirm(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setDeleteOrgTarget(null)}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-danger btn-sm"
                disabled={busy || deleteOrgSeconds > 0 || deleteOrgConfirm !== 'DELETE' || deleteOrgReason.trim().length < 10}
              >
                {busy
                  ? 'Deleting...'
                  : deleteOrgSeconds > 0
                    ? `Wait ${deleteOrgSeconds}s…`
                    : 'Delete Organization Permanently'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmAnalyze}
        title="Run deletion candidate analysis?"
        description="Checks Category A/B/C retention rules and active legal holds without deleting any files."
        confirmLabel="Analyze"
        busy={busy}
        onConfirm={() => void handleAnalyze()}
        onCancel={() => setConfirmAnalyze(false)}
      />

      {pendingAction && pendingAction.action !== 'execute' && (
        <ConfirmDialog
          open
          title={`${pendingAction.action === 'approve' ? 'Approve' : 'Reject'} deletion request?`}
          description={`Proceed to ${pendingAction.action} this deletion request with audit reason: "${actionReason}"?`}
          confirmLabel="Confirm"
          busy={busy}
          onConfirm={() => void handleTransition()}
          onCancel={() => setPendingAction(null)}
        />
      )}

      {pendingAction && pendingAction.action === 'execute' && (
        <div className="modal-backdrop" onClick={() => setPendingAction(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <h3 style={{ marginTop: 0, color: 'var(--status-danger-ink)' }}>Permanent Deletion Confirmation</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              This runs a tracked background job deleting approved <code>safe_temp</code> files only. Type <strong>PERMANENTLY DELETE</strong> and confirm your password.
            </p>
            <div className="field">
              <label htmlFor="ex-confirm">Type PERMANENTLY DELETE</label>
              <input id="ex-confirm" value={typedConfirm} onChange={(e) => setTypedConfirm(e.target.value)} placeholder="PERMANENTLY DELETE" />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="ex-pw">Admin Password Confirmation</label>
              <PasswordInput id="ex-pw" value={execPassword} onChange={(e) => setExecPassword(e.target.value)} />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="ex-reason">Audit Reason (min 10 chars)</label>
              <input id="ex-reason" value={actionReason} onChange={(e) => setActionReason(e.target.value)} minLength={10} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setPendingAction(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy || typedConfirm !== 'PERMANENTLY DELETE' || execPassword.length < 8 || actionReason.trim().length < 10}
                onClick={() => void handleTransition()}
              >
                Execute Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {releaseHoldTarget && (
        <div className="modal-backdrop" onClick={() => setReleaseHoldTarget(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <h3 style={{ marginTop: 0 }}>Release Legal Hold</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              Password confirmation is required to lift the legal hold on <strong>{releaseHoldTarget.organizationName}</strong>.
            </p>
            <div className="field">
              <label htmlFor="rl-reason">Reason (min 10 chars)</label>
              <input id="rl-reason" value={releaseReason} onChange={(e) => setReleaseReason(e.target.value)} minLength={10} />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="rl-pw">Admin Password Confirmation</label>
              <PasswordInput id="rl-pw" value={releasePw} onChange={(e) => setReleasePw(e.target.value)} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setReleaseHoldTarget(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || releaseReason.trim().length < 10 || releasePw.length < 8}
                onClick={() => void handleReleaseHold()}
              >
                Release Hold
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
