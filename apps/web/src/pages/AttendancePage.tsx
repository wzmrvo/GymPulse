import type {
  AttendanceSessionDto,
  BranchDto,
  CursorPage,
  OfflineSyncItemResult,
} from '@gympulse/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Hash,
  LogIn,
  LogOut,
  Printer,
  QrCode,
  RefreshCw,
  RotateCw,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, LoadingState, StatusChip } from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';
import {
  clearSyncedKeys,
  enqueueOfflineEvent,
  loadOfflineQueue,
  type OfflineAttendanceEvent,
} from '../lib/offline-queue';

interface CheckInBanner {
  tone: 'success' | 'warning' | 'danger';
  title: string;
  subtitle: string;
}

export function AttendancePage() {
  const { auth } = useAuth();
  const { showToast } = useToast();
  const [branches, setBranches] = useState<BranchDto[]>([]);
  const [branchId, setBranchId] = useState('');
  const [sessions, setSessions] = useState<AttendanceSessionDto[]>([]);
  const [identifier, setIdentifier] = useState('');
  const [useQrMode, setUseQrMode] = useState(false);
  const [offlineMode, setOfflineMode] = useState(!navigator.onLine);
  const [queue, setQueue] = useState<OfflineAttendanceEvent[]>(loadOfflineQueue());
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<CheckInBanner | null>(null);
  const [kioskQrDataUrl, setKioskQrDataUrl] = useState('');
  const [showEntranceQr, setShowEntranceQr] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [confirmRotateOpen, setConfirmRotateOpen] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<{
    session: AttendanceSessionDto;
    decision: 'accepted' | 'rejected';
  } | null>(null);
  const [busyReview, setBusyReview] = useState(false);

  const isManagerOrOwner = auth?.role === 'owner' || auth?.role === 'branch_manager';
  const selectedBranch = branches.find((b) => b.id === branchId) ?? null;
  const kioskUrl = selectedBranch
    ? `${window.location.origin}/kiosk/${selectedBranch.kioskToken}`
    : '';

  useEffect(() => {
    if (!kioskUrl) {
      setKioskQrDataUrl('');
      return;
    }
    QRCode.toDataURL(kioskUrl, { width: 220, margin: 1 })
      .then((url) => setKioskQrDataUrl(url))
      .catch(() => setKioskQrDataUrl(''));
  }, [kioskUrl]);

  const handleRotateKioskToken = async () => {
    if (!selectedBranch) return;
    setRotatingToken(true);
    try {
      const res = await apiRequest<{ data: BranchDto }>(
        `/branches/${selectedBranch.id}/kiosk-token/rotate`,
        { method: 'POST' },
      );
      setBranches((prev) => prev.map((b) => (b.id === res.data.id ? res.data : b)));
      showToast('Branch entrance QR link rotated (old poster deactivated)', 'info');
      setConfirmRotateOpen(false);
    } catch (err) {
      setBanner({
        tone: 'danger',
        title: 'Unable to rotate QR link',
        subtitle: err instanceof ApiClientError ? err.message : 'Please try again.',
      });
    } finally {
      setRotatingToken(false);
    }
  };

  const handleCopyKioskUrl = async () => {
    if (!kioskUrl) return;
    await navigator.clipboard?.writeText(kioskUrl).catch(() => undefined);
    showToast('Member kiosk QR link copied', 'success');
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, aRes] = await Promise.all([
        apiRequest<{ data: BranchDto[] }>('/branches?status=active'),
        apiRequest<CursorPage<AttendanceSessionDto>>('/attendance?limit=50'),
      ]);
      setBranches(bRes.data);
      setSessions(aRes.data);
      if (bRes.data[0]) setBranchId((prev) => prev || bRes.data[0]!.id);
    } catch (err) {
      setBanner({
        tone: 'danger',
        title: 'Unable to load attendance',
        subtitle: err instanceof ApiClientError ? err.message : 'Please check connection and retry.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onOnline = () => setOfflineMode(false);
    const onOffline = () => setOfflineMode(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [load]);

  const submitAction = async (action: 'check_in' | 'check_out') => {
    if (!identifier.trim() || !branchId) return;
    setBanner(null);

    const payload = useQrMode ? { qrToken: identifier.trim() } : { gymId: identifier.trim() };

    if (offlineMode) {
      const updated = enqueueOfflineEvent({
        action,
        branchId,
        ...payload,
        label: `${action === 'check_in' ? 'IN' : 'OUT'}: ${identifier.trim().slice(0, 18)}`,
      });
      setQueue(updated);
      setIdentifier('');
      setBanner({
        tone: 'warning',
        title: 'Recorded offline — pending sync',
        subtitle: `Saved to device queue (${updated.length} pending server verification).`,
      });
      showToast('Queued offline attendance event', 'info');
      return;
    }

    try {
      const path = action === 'check_in' ? '/attendance/check-in' : '/attendance/check-out';
      const res = await apiRequest<{ data: AttendanceSessionDto }>(path, {
        method: 'POST',
        body: JSON.stringify({ branchId, ...payload }),
      });
      const title =
        action === 'check_in'
          ? `Checked IN: ${res.data.memberName}`
          : `Checked OUT: ${res.data.memberName}`;
      const subtitle =
        action === 'check_in'
          ? `Gym ID ${res.data.memberGymId} · ${new Date(res.data.checkInAt).toLocaleTimeString()}`
          : `Gym ID ${res.data.memberGymId} · Duration ${res.data.durationMinutes ?? 0} min`;
      setBanner({ tone: 'success', title, subtitle });
      showToast(title, 'success');
      setIdentifier('');
      await load();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Action rejected';
      setBanner({
        tone: 'danger',
        title: action === 'check_in' ? 'Check-In Rejected' : 'Check-Out Rejected',
        subtitle: msg,
      });
    }
  };

  const syncQueue = async () => {
    if (queue.length === 0) return;
    setBanner(null);
    try {
      const res = await apiRequest<{ data: OfflineSyncItemResult[] }>('/attendance/sync', {
        method: 'POST',
        body: JSON.stringify({
          items: queue.slice(0, 50).map((q) => ({
            idempotencyKey: q.idempotencyKey,
            action: q.action,
            branchId: q.branchId,
            qrToken: q.qrToken,
            gymId: q.gymId,
            deviceCapturedAt: q.deviceCapturedAt,
          })),
        }),
      });
      const syncedKeys = new Set(res.data.map((r) => r.idempotencyKey));
      setQueue(clearSyncedKeys(syncedKeys));
      const acc = res.data.filter((r) => r.disposition === 'accepted').length;
      const rev = res.data.filter((r) => r.disposition === 'needs_review').length;
      const rej = res.data.filter((r) => r.disposition === 'rejected').length;
      setBanner({
        tone: rev > 0 || rej > 0 ? 'warning' : 'success',
        title: 'Offline queue synced',
        subtitle: `${acc} accepted · ${rev} needs review · ${rej} rejected`,
      });
      await load();
    } catch (err) {
      setBanner({
        tone: 'danger',
        title: 'Sync failed',
        subtitle: err instanceof ApiClientError ? err.message : 'Unable to sync offline queue.',
      });
    }
  };

  const reviewItem = async (id: string, decision: 'accepted' | 'rejected') => {
    setBanner(null);
    setBusyReview(true);
    try {
      await apiRequest(`/attendance/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason: `manager_${decision}` }),
      });
      showToast(`Marked session ${decision}`, decision === 'accepted' ? 'success' : 'info');
      setReviewTarget(null);
      await load();
    } catch (err) {
      setBanner({
        tone: 'danger',
        title: 'Review failed',
        subtitle: err instanceof ApiClientError ? err.message : 'Unable to save review decision.',
      });
    } finally {
      setBusyReview(false);
    }
  };

  if (loading && sessions.length === 0) return <LoadingState label="Loading attendance..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Attendance & QR Scanner</h1>
          <p className="page-subtitle">
            Explicit check-in & check-out (never a toggle). Manual Gym ID fallback always available.
          </p>
        </div>
        <label className="checkbox-item">
          <input
            type="checkbox"
            checked={offlineMode}
            onChange={(e) => setOfflineMode(e.target.checked)}
          />
          <StatusChip
            tone={offlineMode ? 'warning' : 'success'}
            icon={offlineMode ? WifiOff : Wifi}
            label={offlineMode ? 'Offline Mode' : 'Online'}
          />
        </label>
      </div>

      {/* Standardized Check-In Result Banner (Design System Spec §5) */}
      <div aria-live="polite" aria-atomic="true">
        {banner && (
          <div className={`checkin-result-banner checkin-result-${banner.tone}`} role="status">
            {banner.tone === 'success' && <CheckCircle2 size={28} style={{ flexShrink: 0 }} aria-hidden="true" />}
            {banner.tone === 'warning' && <AlertTriangle size={28} style={{ flexShrink: 0 }} aria-hidden="true" />}
            {banner.tone === 'danger' && <XCircle size={28} style={{ flexShrink: 0 }} aria-hidden="true" />}
            <div>
              <strong>{banner.title}</strong>
              <span>{banner.subtitle}</span>
            </div>
          </div>
        )}
      </div>

      {/* Branch Entrance QR (Member Self-Check-In Portal) */}
      {selectedBranch && (
        <div className="card" style={{ borderLeft: '4px solid var(--primary-700)' }}>
          <div className="actions-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <QrCode size={18} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
                <strong style={{ fontSize: '1rem' }}>
                  Branch Entrance QR — Member Self-Check-In ({selectedBranch.code})
                </strong>
              </div>
              <p style={{ margin: '3px 0 0', fontSize: '0.84rem', color: 'var(--slate-600)' }}>
                Print or display this QR so walk-ins and members can check in, pick a daily pass or plan, and check out.
              </p>
            </div>
            <div className="actions-row">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowEntranceQr(true)}
              >
                <QrCode size={14} aria-hidden="true" />
                <span>Show Entrance QR</span>
              </button>
              <a
                href={kioskUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-sm"
              >
                <ExternalLink size={14} aria-hidden="true" />
                <span>Open Member Kiosk</span>
              </a>
            </div>
          </div>
        </div>
      )}

      <div className="card form-grid">
        <div className="grid-2">
          <div className="field">
            <label htmlFor="att-branch">Branch</label>
            <select id="att-branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Lookup Mode</label>
            <div className="actions-row">
              <button
                type="button"
                className={`btn ${!useQrMode ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setUseQrMode(false)}
              >
                <Hash size={15} aria-hidden="true" />
                <span>Manual Gym ID</span>
              </button>
              <button
                type="button"
                className={`btn ${useQrMode ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setUseQrMode(true)}
              >
                <QrCode size={15} aria-hidden="true" />
                <span>QR Token</span>
              </button>
            </div>
          </div>
        </div>
        <div className="field">
          <label htmlFor="att-id">
            {useQrMode ? 'Scanned / Pasted QR Token' : 'Member Gym ID (e.g., GYM-000001)'}
          </label>
          <input
            id="att-id"
            placeholder={useQrMode ? 'Paste QR token string...' : 'GYM-000001'}
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
        </div>
        <div className="actions-row">
          <button
            type="button"
            className="btn btn-primary btn-frontdesk"
            style={{ flex: 1 }}
            disabled={!identifier.trim() || !branchId}
            onClick={() => submitAction('check_in')}
          >
            <LogIn size={18} aria-hidden="true" />
            <span>CHECK IN</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-frontdesk"
            style={{ flex: 1 }}
            disabled={!identifier.trim() || !branchId}
            onClick={() => submitAction('check_out')}
          >
            <LogOut size={18} aria-hidden="true" />
            <span>CHECK OUT</span>
          </button>
        </div>
      </div>

      {queue.length > 0 && (
        <div className="card">
          <div className="actions-row" style={{ justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <StatusChip tone="warning" icon={WifiOff} label={`${queue.length} Queued`} />
              <strong>Pending server verification on sync</strong>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={syncQueue}
              disabled={offlineMode}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Sync Now</span>
            </button>
          </div>
        </div>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.04rem', fontWeight: 700 }}>
          Recent Sessions & Review Queue
        </h2>
        {sessions.length === 0 ? (
          <EmptyState
            icon={QrCode}
            title="No sessions yet"
            description="Check in a member above to start recording attendance."
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Method</th>
                  <th>Check-In</th>
                  <th>Check-Out</th>
                  <th>Status</th>
                  <th>Sync</th>
                  {isManagerOrOwner && <th>Review</th>}
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.memberName}</strong>
                      <div>
                        <code style={{ fontSize: '0.74rem' }}>{s.memberGymId}</code>
                      </div>
                    </td>
                    <td style={{ textTransform: 'capitalize' }}>
                      {s.entryMethod.replace(/_/g, ' ')}
                      {s.isOffline ? ' (offline)' : ''}
                    </td>
                    <td style={{ fontSize: '0.82rem' }}>{new Date(s.checkInAt).toLocaleString()}</td>
                    <td style={{ fontSize: '0.82rem' }}>
                      {s.checkOutAt ? new Date(s.checkOutAt).toLocaleString() : '—'}
                    </td>
                    <td>
                      <StatusChip
                        tone={
                          s.status === 'checked_in'
                            ? 'success'
                            : s.status === 'unfinished'
                              ? 'warning'
                              : s.status === 'cancelled'
                                ? 'danger'
                                : 'neutral'
                        }
                        label={s.status.replace(/_/g, ' ')}
                      />
                    </td>
                    <td>
                      <StatusChip
                        tone={
                          s.syncStatus === 'accepted'
                            ? 'success'
                            : s.syncStatus === 'needs_review'
                              ? 'warning'
                              : 'danger'
                        }
                        label={`${s.syncStatus.replace(/_/g, ' ')}${s.syncReasonCode ? ` (${s.syncReasonCode})` : ''}`}
                      />
                    </td>
                    {isManagerOrOwner && (
                      <td>
                        {s.syncStatus === 'needs_review' && (
                          <div className="actions-row">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => setReviewTarget({ session: s, decision: 'accepted' })}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => setReviewTarget({ session: s, decision: 'rejected' })}
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showEntranceQr && selectedBranch && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Branch Entrance QR Poster">
          <div className="modal-card" style={{ maxWidth: 460, textAlign: 'center' }}>
            <div className="id-card-preview" style={{ padding: 26 }}>
              <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--primary-700)', fontWeight: 700, marginBottom: 4 }}>
                Scan to Check In / Check Out
              </div>
              <div style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--ink-900)' }}>
                {auth?.organization?.name}
              </div>
              <div style={{ fontSize: '0.86rem', color: 'var(--slate-600)', marginBottom: 14 }}>
                {selectedBranch.name} ({selectedBranch.code})
              </div>
              {kioskQrDataUrl && (
                <div style={{ background: '#fff', display: 'inline-block', padding: 12, borderRadius: 12, border: '1px solid var(--border)' }}>
                  <img
                    src={kioskQrDataUrl}
                    alt={`Entrance check-in QR for ${selectedBranch.name}`}
                    style={{ width: 210, height: 210, display: 'block' }}
                  />
                </div>
              )}
              <div style={{ fontSize: '0.72rem', color: 'var(--slate-500)', wordBreak: 'break-all', marginTop: 10 }}>
                {kioskUrl}
              </div>
            </div>

            <div className="actions-row no-print" style={{ justifyContent: 'center', marginTop: 16 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyKioskUrl}>
                <Copy size={14} aria-hidden="true" />
                <span>Copy Link</span>
              </button>
              {kioskQrDataUrl && (
                <a
                  href={kioskQrDataUrl}
                  download={`${selectedBranch.code}-entrance-qr.png`}
                  className="btn btn-secondary btn-sm"
                >
                  <Download size={14} aria-hidden="true" />
                  <span>PNG</span>
                </a>
              )}
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
                <Printer size={14} aria-hidden="true" />
                <span>Print</span>
              </button>
              {isManagerOrOwner && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={rotatingToken}
                  onClick={() => setConfirmRotateOpen(true)}
                >
                  <RotateCw size={14} aria-hidden="true" />
                  <span>{rotatingToken ? 'Rotating...' : 'Rotate Token'}</span>
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowEntranceQr(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmRotateOpen}
        title="Rotate Branch Entrance QR Token?"
        description={`This immediately invalidates any previously printed Entrance QR posters for ${selectedBranch?.name ?? 'this branch'}. You will need to print or share the new link.`}
        confirmLabel="Rotate Token"
        danger
        busy={rotatingToken}
        onConfirm={() => void handleRotateKioskToken()}
        onCancel={() => setConfirmRotateOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(reviewTarget)}
        title={reviewTarget?.decision === 'accepted' ? 'Approve Offline Session?' : 'Reject Offline Session?'}
        description={
          reviewTarget
            ? `${reviewTarget.decision === 'accepted' ? 'Approve' : 'Reject and cancel'} the flagged session for ${reviewTarget.session.memberName} (${reviewTarget.session.memberGymId})?`
            : ''
        }
        confirmLabel={reviewTarget?.decision === 'accepted' ? 'Approve' : 'Reject'}
        danger={reviewTarget?.decision === 'rejected'}
        busy={busyReview}
        onConfirm={() => reviewTarget && void reviewItem(reviewTarget.session.id, reviewTarget.decision)}
        onCancel={() => setReviewTarget(null)}
      />
    </div>
  );
}
