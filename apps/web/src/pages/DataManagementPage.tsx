import { formatStorageGb } from '@gympulse/shared';
import {
  AlertTriangle,
  Database,
  FileWarning,
  HardDrive,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

interface GovernanceOverview {
  storage: {
    usedBytes: number;
    limitBytes: number | null;
    remainingBytes: number | null;
    usedGb: number;
    limitGb: number | null;
    remainingGb: number | null;
    usedPct: number;
    alertLevel: 'ok' | 'warning' | 'critical';
    byCategory: Array<{ category: string; bytes: number; fileCount: number }>;
  };
  deletedCounts: {
    members: number;
    files: number;
    attendance: number;
  };
  erasureRequests: Array<{
    id: string;
    memberId: string | null;
    requestedByName: string;
    reason: string | null;
    status: string;
    operationId: string | null;
    requestedAt: string;
  }>;
}

interface DeletedMemberRow {
  id: string;
  gym_id: string;
  full_name: string;
  deleted_at: string;
  delete_reason: string | null;
  anonymized_at: string | null;
}

interface DeletedFileRow {
  id: string;
  entity_type: string;
  mime_type: string;
  size_bytes: string;
  deleted_at: string;
}

interface DeletedAttendanceRow {
  id: string;
  member_id: string;
  check_in_at: string;
  deleted_at: string;
  delete_reason: string | null;
}

type DeletedTab = 'members' | 'files' | 'attendance';

export function DataManagementPage() {
  const { auth } = useAuth();
  const { showToast } = useToast();
  const isOwner = auth?.role === 'owner';

  const [overview, setOverview] = useState<GovernanceOverview | null>(null);
  const [deletedTab, setDeletedTab] = useState<DeletedTab>('members');
  const [deletedMembers, setDeletedMembers] = useState<DeletedMemberRow[]>([]);
  const [deletedFiles, setDeletedFiles] = useState<DeletedFileRow[]>([]);
  const [deletedAttendance, setDeletedAttendance] = useState<DeletedAttendanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Restore confirmation
  const [restoreTarget, setRestoreTarget] = useState<{ kind: DeletedTab; id: string; label: string } | null>(null);

  // Permanent member anonymization modal (5-second countdown + typed DELETE)
  const [anonTarget, setAnonTarget] = useState<DeletedMemberRow | null>(null);
  const [countdownStartedAt, setCountdownStartedAt] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [typedConfirm, setTypedConfirm] = useState('');
  const [anonReason, setAnonReason] = useState('');

  // Full DB + physical file permanent purge modal (members, files, attendance)
  const [purgeTarget, setPurgeTarget] = useState<{ kind: DeletedTab; id: string; label: string; ids?: string[] } | null>(null);
  const [selectedDeletedIds, setSelectedDeletedIds] = useState<string[]>([]);
  const [purgeStartedAt, setPurgeStartedAt] = useState('');
  const [purgeSeconds, setPurgeSeconds] = useState(5);
  const [purgeConfirm, setPurgeConfirm] = useState('');
  const [purgeReason, setPurgeReason] = useState('');

  // Erasure request form (NEEDS_LEGAL_REVIEW)
  const [erasureName, setErasureName] = useState('');
  const [erasureMemberId, setErasureMemberId] = useState('');
  const [erasureReason, setErasureReason] = useState('');

  // Org closure request (never deletes org!)
  const [closureOpen, setClosureOpen] = useState(false);
  const [closureReason, setClosureReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ov, del] = await Promise.all([
        apiRequest<{ data: GovernanceOverview }>('/data-governance/overview'),
        apiRequest<{
          data: {
            members: DeletedMemberRow[];
            files: DeletedFileRow[];
            attendance: DeletedAttendanceRow[];
          };
        }>('/data-governance/deleted-items'),
      ]);
      setOverview(ov.data);
      setDeletedMembers(del.data.members ?? []);
      setDeletedFiles(del.data.files ?? []);
      setDeletedAttendance(del.data.attendance ?? []);
      setSelectedDeletedIds([]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load data management overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Real 5-second countdown while permanent anonymization modal is open
  useEffect(() => {
    if (!anonTarget) return;
    if (secondsLeft <= 0) return;
    const t = window.setTimeout(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [anonTarget, secondsLeft]);

  useEffect(() => {
    if (!purgeTarget || purgeSeconds <= 0) return;
    const t = window.setTimeout(() => setPurgeSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [purgeTarget, purgeSeconds]);

  const openPurgeModal = (kind: DeletedTab, id: string, label: string) => {
    setPurgeTarget({ kind, id, label });
    setPurgeStartedAt(new Date().toISOString());
    setPurgeSeconds(5);
    setPurgeConfirm('');
    setPurgeReason('');
    setError('');
  };

  const openBulkPurgeModal = (kind: DeletedTab, ids: string[]) => {
    if (ids.length === 0) return;
    setPurgeTarget({
      kind,
      id: ids[0]!,
      ids,
      label: `${ids.length} selected ${kind} record${ids.length === 1 ? '' : 's'}`,
    });
    setPurgeStartedAt(new Date().toISOString());
    setPurgeSeconds(5);
    setPurgeConfirm('');
    setPurgeReason('');
    setError('');
  };

  const currentTabIds =
    deletedTab === 'members'
      ? deletedMembers.map((m) => m.id)
      : deletedTab === 'files'
        ? deletedFiles.map((f) => f.id)
        : deletedAttendance.map((a) => a.id);
  const allDeletedSelected =
    currentTabIds.length > 0 && currentTabIds.every((id) => selectedDeletedIds.includes(id));

  const toggleSelectAllDeleted = () => {
    setSelectedDeletedIds(allDeletedSelected ? [] : currentTabIds);
  };

  const toggleSelectDeletedOne = (id: string) => {
    setSelectedDeletedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const executePermanentPurge = async (e: FormEvent) => {
    e.preventDefault();
    if (!purgeTarget || purgeSeconds > 0 || purgeConfirm !== 'DELETE') return;
    setBusy(true);
    setError('');
    try {
      const seg = purgeTarget.kind;
      const targets = purgeTarget.ids && purgeTarget.ids.length > 0 ? purgeTarget.ids : [purgeTarget.id];
      let deletedCount = 0;
      let totalBytes = 0;
      let failedCount = 0;
      for (const id of targets) {
        try {
          const res = await apiRequest<{ data: { reclaimedBytes?: number } }>(
            `/data-governance/${seg}/${id}/permanent`,
            {
              method: 'DELETE',
              body: JSON.stringify({
                confirmation: 'DELETE',
                countdownStartedAt: purgeStartedAt,
                reason: purgeReason.trim(),
              }),
            },
          );
          deletedCount += 1;
          totalBytes += Number(res.data?.reclaimedBytes ?? 0);
        } catch (err) {
          if (targets.length === 1) throw err;
          failedCount += 1;
        }
      }
      showToast(
        targets.length === 1
          ? totalBytes > 0
            ? `Permanently deleted "${purgeTarget.label}" (${formatStorageGb(totalBytes)} reclaimed).`
            : `Permanently deleted "${purgeTarget.label}" from PostgreSQL.`
          : `Permanently deleted ${deletedCount} ${seg} record(s)${totalBytes > 0 ? ` (${formatStorageGb(totalBytes)} reclaimed)` : ''}${failedCount > 0 ? ` · ${failedCount} blocked/skipped` : ''}.`,
        'success',
      );
      setPurgeTarget(null);
      setSelectedDeletedIds([]);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to permanently delete record');
    } finally {
      setBusy(false);
    }
  };

  const openAnonModal = (m: DeletedMemberRow) => {
    setAnonTarget(m);
    setCountdownStartedAt(new Date().toISOString());
    setSecondsLeft(5);
    setTypedConfirm('');
    setAnonReason('');
    setError('');
  };

  const executeRestore = async () => {
    if (!restoreTarget) return;
    setBusy(true);
    setError('');
    try {
      const segment =
        restoreTarget.kind === 'members'
          ? 'members'
          : restoreTarget.kind === 'files'
            ? 'files'
            : 'attendance';
      await apiRequest(`/data-governance/${segment}/${restoreTarget.id}/restore`, {
        method: 'POST',
      });
      showToast(`Restored ${restoreTarget.label}.`, 'success');
      setRestoreTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to restore item');
      setRestoreTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const executePermanentAnonymize = async (e: FormEvent) => {
    e.preventDefault();
    if (!anonTarget || secondsLeft > 0 || typedConfirm !== 'DELETE') return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/data-governance/members/${anonTarget.id}/anonymize-permanent`, {
        method: 'POST',
        body: JSON.stringify({
          confirmation: 'DELETE',
          countdownStartedAt,
          reason: anonReason.trim(),
        }),
      });
      showToast('Member PII permanently anonymized. Financial & attendance records preserved.', 'success');
      setAnonTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to anonymize member');
    } finally {
      setBusy(false);
    }
  };

  const handleErasureSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiRequest('/data-governance/erasure-requests', {
        method: 'POST',
        body: JSON.stringify({
          requestedByName: erasureName.trim(),
          memberId: erasureMemberId.trim() || null,
          reason: erasureReason.trim() || undefined,
        }),
      });
      showToast('Erasure request logged for owner & legal review.', 'success');
      setErasureName('');
      setErasureMemberId('');
      setErasureReason('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to submit erasure request');
    } finally {
      setBusy(false);
    }
  };

  const handleOrgClosureRequest = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiRequest('/data-governance/organization-closure-request', {
        method: 'POST',
        body: JSON.stringify({ reason: closureReason.trim() }),
      });
      showToast('Organization closure request queued. No data was deleted.', 'success');
      setClosureOpen(false);
      setClosureReason('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to submit closure request');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !overview) return <LoadingState label="Loading storage & data governance..." />;

  const st = overview?.storage;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Database size={23} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>Data & Storage Management</span>
          </h1>
          <p className="page-subtitle">
            Stage A Data Governance: GB storage breakdown, soft-delete recovery, protected financial history, and audited anonymization.
          </p>
        </div>
        <StatusChip tone="info" label="Stage A Active" />
      </div>

      <ErrorBanner message={error} />

      {st && (
        <section className="card" style={{ marginBottom: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <HardDrive size={18} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: '1.06rem' }}>Storage Allowance (GB)</h2>
            </div>
            <StatusChip
              tone={st.alertLevel === 'critical' ? 'danger' : st.alertLevel === 'warning' ? 'warning' : 'success'}
              label={
                st.alertLevel === 'critical'
                  ? 'Upload Limit Reached'
                  : st.alertLevel === 'warning'
                    ? '80%+ Warning'
                    : 'Healthy'
              }
            />
          </div>

          <div className="grid-4" style={{ marginBottom: 14 }}>
            <div className="stat-card" style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)' }}>
              <div className="stat-label">Used</div>
              <div className="stat-value" style={{ fontSize: '1.35rem' }}>{formatStorageGb(st.usedBytes)}</div>
            </div>
            <div className="stat-card" style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)' }}>
              <div className="stat-label">Included Allowance</div>
              <div className="stat-value" style={{ fontSize: '1.35rem' }}>
                {st.limitBytes !== null ? formatStorageGb(st.limitBytes) : 'Configured'}
              </div>
            </div>
            <div className="stat-card" style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)' }}>
              <div className="stat-label">Remaining</div>
              <div className="stat-value" style={{ fontSize: '1.35rem' }}>
                {st.remainingBytes !== null ? formatStorageGb(st.remainingBytes) : '—'}
              </div>
            </div>
            <div className="stat-card" style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)' }}>
              <div className="stat-label">Utilization</div>
              <div className="stat-value" style={{ fontSize: '1.35rem' }}>{st.usedPct}%</div>
            </div>
          </div>

          <div style={{ height: 10, borderRadius: 999, background: 'var(--slate-100)', overflow: 'hidden', marginBottom: 14 }}>
            <div
              style={{
                width: `${Math.min(100, st.usedPct)}%`,
                height: '100%',
                background:
                  st.alertLevel === 'critical'
                    ? 'var(--status-danger-ink)'
                    : st.alertLevel === 'warning'
                      ? 'var(--status-warning-ink)'
                      : 'var(--primary-700)',
              }}
            />
          </div>

          {(st.byCategory ?? []).length > 0 ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Files</th>
                    <th>Size</th>
                  </tr>
                </thead>
                <tbody>
                  {(st.byCategory ?? []).map((row) => (
                    <tr key={row.category}>
                      <td><code>{row.category}</code></td>
                      <td>{row.fileCount}</td>
                      <td>{formatStorageGb(row.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--slate-500)' }}>
              No uploaded files yet. Member payments, attendance records, and receipts are never deleted when storage reaches 100%.
            </p>
          )}
        </section>
      )}

      <section className="card" style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: '1.06rem' }}>Deleted Items (Soft-Delete Recovery)</h2>
          <div className="segmented-control" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={deletedTab === 'members'}
              className={`segmented-btn ${deletedTab === 'members' ? 'is-active' : ''}`}
              onClick={() => { setDeletedTab('members'); setSelectedDeletedIds([]); }}
            >
              Members ({deletedMembers.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={deletedTab === 'files'}
              className={`segmented-btn ${deletedTab === 'files' ? 'is-active' : ''}`}
              onClick={() => { setDeletedTab('files'); setSelectedDeletedIds([]); }}
            >
              Files ({deletedFiles.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={deletedTab === 'attendance'}
              className={`segmented-btn ${deletedTab === 'attendance' ? 'is-active' : ''}`}
              onClick={() => { setDeletedTab('attendance'); setSelectedDeletedIds([]); }}
            >
              Attendance ({deletedAttendance.length})
            </button>
          </div>
        </div>

        {isOwner && selectedDeletedIds.length > 0 && (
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
              {selectedDeletedIds.length} {deletedTab} record{selectedDeletedIds.length === 1 ? '' : 's'} selected
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedDeletedIds([])}>
                Clear
              </button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => openBulkPurgeModal(deletedTab, selectedDeletedIds)}>
                <Trash2 size={13} aria-hidden="true" />
                <span>Delete Selected ({selectedDeletedIds.length})</span>
              </button>
            </div>
          </div>
        )}

        {deletedTab === 'members' &&
          (deletedMembers.length === 0 ? (
            <EmptyState title="No deleted members" description="Soft-deleted members appear here and can be restored anytime." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {isOwner && (
                      <th style={{ width: 34 }}>
                        <input type="checkbox" aria-label="Select all deleted members" checked={allDeletedSelected} onChange={toggleSelectAllDeleted} />
                      </th>
                    )}
                    <th>Gym ID</th>
                    <th>Member</th>
                    <th>Deleted</th>
                    <th>Reason</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {deletedMembers.map((m) => (
                    <tr key={m.id}>
                      {isOwner && (
                        <td>
                          <input type="checkbox" aria-label={`Select ${m.full_name}`} checked={selectedDeletedIds.includes(m.id)} onChange={() => toggleSelectDeletedOne(m.id)} />
                        </td>
                      )}
                      <td><code>{m.gym_id}</code></td>
                      <td>
                        <strong>{m.full_name}</strong>
                        {m.anonymized_at && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--status-warning-ink)' }}>
                            PII anonymized {new Date(m.anonymized_at).toLocaleDateString()}
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: '0.82rem' }}>{new Date(m.deleted_at).toLocaleString()}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>{m.delete_reason ?? '—'}</td>
                      <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {isOwner && !m.anonymized_at && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setRestoreTarget({ kind: 'members', id: m.id, label: m.full_name })}
                            >
                              <RotateCcw size={13} aria-hidden="true" /> Restore
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openAnonModal(m)}
                            >
                              Anonymize
                            </button>
                          </>
                        )}
                        {isOwner && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => openPurgeModal('members', m.id, `${m.full_name} (${m.gym_id})`)}
                          >
                            <Trash2 size={13} aria-hidden="true" /> Delete All Data
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {deletedTab === 'files' &&
          (deletedFiles.length === 0 ? (
            <EmptyState title="No deleted files" description="Soft-deleted logos and member photos appear here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {isOwner && (
                      <th style={{ width: 34 }}>
                        <input type="checkbox" aria-label="Select all deleted files" checked={allDeletedSelected} onChange={toggleSelectAllDeleted} />
                      </th>
                    )}
                    <th>Type</th>
                    <th>Size</th>
                    <th>Deleted</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {deletedFiles.map((f) => (
                    <tr key={f.id}>
                      {isOwner && (
                        <td>
                          <input type="checkbox" aria-label={`Select ${f.entity_type}`} checked={selectedDeletedIds.includes(f.id)} onChange={() => toggleSelectDeletedOne(f.id)} />
                        </td>
                      )}
                      <td><code>{f.entity_type}</code></td>
                      <td>{formatStorageGb(Number(f.size_bytes))}</td>
                      <td style={{ fontSize: '0.82rem' }}>{new Date(f.deleted_at).toLocaleString()}</td>
                      <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {isOwner && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setRestoreTarget({ kind: 'files', id: f.id, label: f.entity_type })}
                            >
                              <RotateCcw size={13} aria-hidden="true" /> Restore
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => openPurgeModal('files', f.id, `${f.entity_type} (${formatStorageGb(Number(f.size_bytes))})`)}
                            >
                              <Trash2 size={13} aria-hidden="true" /> Delete Permanently
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {deletedTab === 'attendance' &&
          (deletedAttendance.length === 0 ? (
            <EmptyState title="No deleted attendance entries" description="Soft-deleted attendance records remain auditable and restorable." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {isOwner && (
                      <th style={{ width: 34 }}>
                        <input type="checkbox" aria-label="Select all deleted attendance" checked={allDeletedSelected} onChange={toggleSelectAllDeleted} />
                      </th>
                    )}
                    <th>Check-In</th>
                    <th>Deleted</th>
                    <th>Reason</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {deletedAttendance.map((a) => (
                    <tr key={a.id}>
                      {isOwner && (
                        <td>
                          <input type="checkbox" aria-label="Select attendance entry" checked={selectedDeletedIds.includes(a.id)} onChange={() => toggleSelectDeletedOne(a.id)} />
                        </td>
                      )}
                      <td style={{ fontSize: '0.82rem' }}>{new Date(a.check_in_at).toLocaleString()}</td>
                      <td style={{ fontSize: '0.82rem' }}>{new Date(a.deleted_at).toLocaleString()}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>{a.delete_reason ?? '—'}</td>
                      <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {isOwner && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setRestoreTarget({ kind: 'attendance', id: a.id, label: 'attendance entry' })}
                            >
                              <RotateCcw size={13} aria-hidden="true" /> Restore
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => openPurgeModal('attendance', a.id, 'attendance entry')}
                            >
                              <Trash2 size={13} aria-hidden="true" /> Delete Permanently
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </section>

      <div className="grid-2">
        <form className="card" onSubmit={(e) => void handleErasureSubmit(e)}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <h2 style={{ margin: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 7 }}>
              <FileWarning size={17} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
              <span>Member Data Erasure Request</span>
            </h2>
            <StatusChip tone="warning" label="NEEDS_LEGAL_REVIEW" />
          </div>
          <p style={{ marginTop: 0, fontSize: '0.82rem', color: 'var(--slate-600)' }}>
            Log formal privacy/erasure requests. Payment records are preserved for accounting immutability; legal retention periods require counsel verification.
          </p>
          <div className="form-grid" style={{ gap: 10 }}>
            <div className="field">
              <label htmlFor="er-name">Requested By (Full Name)</label>
              <input id="er-name" required value={erasureName} onChange={(e) => setErasureName(e.target.value)} placeholder="Member or representative name" />
            </div>
            <div className="field">
              <label htmlFor="er-mid">Member UUID (optional)</label>
              <input id="er-mid" value={erasureMemberId} onChange={(e) => setErasureMemberId(e.target.value)} placeholder="Optional member ID" />
            </div>
            <div className="field">
              <label htmlFor="er-reason">Reason</label>
              <textarea id="er-reason" rows={2} value={erasureReason} onChange={(e) => setErasureReason(e.target.value)} placeholder="Details of erasure request" />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || !isOwner}>
              Log Erasure Request
            </button>
          </div>
          {(overview?.erasureRequests ?? []).length > 0 && (
            <div style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--slate-600)', marginBottom: 6 }}>
                Recent Requests ({(overview?.erasureRequests ?? []).length})
              </div>
              {(overview?.erasureRequests ?? []).slice(0, 5).map((r) => (
                <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', padding: '4px 0' }}>
                  <span>{r.requestedByName}</span>
                  <StatusChip tone="neutral" label={r.status} />
                </div>
              ))}
            </div>
          )}
        </form>

        <div className="card" style={{ borderLeft: '4px solid var(--status-danger-ink)' }}>
          <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 7, color: 'var(--status-danger-ink)' }}>
            <ShieldAlert size={17} aria-hidden="true" />
            <span>Organization Closure Request</span>
          </h2>
          <p style={{ marginTop: 0, fontSize: '0.84rem', color: 'var(--slate-600)' }}>
            Requesting closure sets your organization to <code>pending_deletion</code> for Super Admin review. It <strong>never</strong> automatically deletes member, attendance, or financial records.
          </p>
          <p style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>
            Note: Financial payments cannot be deleted via API (<code>403 PAYMENT_DELETE_FORBIDDEN</code>). Use refunds or financial adjustments for corrections.
          </p>
          <button
            type="button"
            className="btn btn-danger"
            disabled={!isOwner}
            onClick={() => setClosureOpen(true)}
          >
            Request Organization Closure
          </button>
        </div>
      </div>

      {/* Restore Confirmation */}
      <ConfirmDialog
        open={!!restoreTarget}
        title="Restore deleted item?"
        description={`Restore "${restoreTarget?.label ?? ''}" back into active workspace records?`}
        confirmLabel="Restore"
        busy={busy}
        onConfirm={() => void executeRestore()}
        onCancel={() => setRestoreTarget(null)}
      />

      {/* Permanent Anonymization Modal with 5s Countdown + Typed DELETE */}
      {anonTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="anon-modal-title">
          <div className="modal-card" style={{ maxWidth: 480 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--status-danger-ink)', marginBottom: 8 }}>
              <AlertTriangle size={20} aria-hidden="true" />
              <h3 id="anon-modal-title" style={{ margin: 0 }}>Permanently Anonymize Member?</h3>
            </div>
            <p style={{ fontSize: '0.86rem', color: 'var(--slate-600)', marginTop: 0 }}>
              This scrubs personal details for <strong>{anonTarget.full_name}</strong> ({anonTarget.gym_id}). Financial transactions and attendance counts remain intact for audit integrity.
            </p>
            <form onSubmit={(e) => void executePermanentAnonymize(e)} className="form-grid" style={{ gap: 10 }}>
              <div className="field">
                <label htmlFor="anon-reason">Audit Reason (min 10 chars)</label>
                <input
                  id="anon-reason"
                  required
                  minLength={10}
                  value={anonReason}
                  onChange={(e) => setAnonReason(e.target.value)}
                  placeholder="e.g., Verified member privacy request"
                />
              </div>
              <div className="field">
                <label htmlFor="anon-confirm">
                  Type <code>DELETE</code> to confirm
                </label>
                <input
                  id="anon-confirm"
                  required
                  value={typedConfirm}
                  onChange={(e) => setTypedConfirm(e.target.value)}
                  placeholder="DELETE"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setAnonTarget(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-danger"
                  disabled={busy || secondsLeft > 0 || typedConfirm !== 'DELETE' || anonReason.trim().length < 10}
                >
                  {secondsLeft > 0 ? `Wait ${secondsLeft}s…` : 'Anonymize Permanently'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full DB + Physical Storage Permanent Purge Modal */}
      {purgeTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="purge-modal-title">
          <div className="modal-card" style={{ maxWidth: 480 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--status-danger-ink)', marginBottom: 8 }}>
              <AlertTriangle size={20} aria-hidden="true" />
              <h3 id="purge-modal-title" style={{ margin: 0 }}>Delete Permanently from Database?</h3>
            </div>
            <p style={{ fontSize: '0.86rem', color: 'var(--slate-600)', marginTop: 0 }}>
              {purgeTarget.kind === 'members'
                ? <>Permanently deletes <strong>{purgeTarget.label}</strong> AND all check-in/out sessions, memberships, payments, refunds, QR tokens, notifications, and uploaded photo files from PostgreSQL & storage. Cannot be undone.</>
                : purgeTarget.kind === 'files'
                  ? <>Permanently deletes <strong>{purgeTarget.label}</strong> from PostgreSQL and physical storage to reclaim space. Cannot be undone.</>
                  : <>Permanently deletes <strong>{purgeTarget.label}</strong> and its corrections from PostgreSQL. Cannot be undone.</>}
            </p>
            <form onSubmit={(e) => void executePermanentPurge(e)} className="form-grid" style={{ gap: 10 }}>
              <div className="field">
                <label htmlFor="purge-reason">Audit Reason (min 10 chars)</label>
                <input
                  id="purge-reason"
                  required
                  minLength={10}
                  value={purgeReason}
                  onChange={(e) => setPurgeReason(e.target.value)}
                  placeholder="e.g., Permanent cleanup and storage reclamation"
                />
              </div>
              <div className="field">
                <label htmlFor="purge-confirm">Type <code>DELETE</code> to confirm</label>
                <input
                  id="purge-confirm"
                  required
                  value={purgeConfirm}
                  onChange={(e) => setPurgeConfirm(e.target.value)}
                  placeholder="DELETE"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setPurgeTarget(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-danger"
                  disabled={busy || purgeSeconds > 0 || purgeConfirm !== 'DELETE' || purgeReason.trim().length < 10}
                >
                  {busy ? 'Deleting...' : purgeSeconds > 0 ? `Wait ${purgeSeconds}s…` : 'Delete Permanently'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Org Closure Request Modal */}
      {closureOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="closure-modal-title">
          <div className="modal-card" style={{ maxWidth: 460 }}>
            <h3 id="closure-modal-title" style={{ marginTop: 0 }}>Request Organization Closure</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              Submitting this marks your workspace for review. No gym records are deleted by this action.
            </p>
            <form onSubmit={(e) => void handleOrgClosureRequest(e)} className="form-grid" style={{ gap: 10 }}>
              <div className="field">
                <label htmlFor="closure-reason">Reason (min 5 chars)</label>
                <textarea
                  id="closure-reason"
                  rows={3}
                  required
                  minLength={5}
                  value={closureReason}
                  onChange={(e) => setClosureReason(e.target.value)}
                  placeholder="Why are you closing this workspace?"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setClosureOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-danger" disabled={busy || closureReason.trim().length < 5}>
                  Submit Closure Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
