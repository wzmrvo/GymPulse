import {
  formatCentavos,
  type BranchDto,
  type MemberProfileDto,
} from '@gympulse/shared';
import {
  CalendarClock,
  CreditCard,
  History,
  ImagePlus,
  KeyRound,
  QrCode,
  Save,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { ApiClientError, apiRequest } from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';
import { EmptyState, ErrorBanner, InitialsAvatar, LoadingState, StatusChip } from './StateViews';
import { useToast } from './Toast';

type ProfileTab = 'profile' | 'plans' | 'attendance' | 'payments' | 'history';

interface MemberProfileModalProps {
  memberId: string;
  branches: BranchDto[];
  canEdit: boolean;
  onClose: () => void;
  onUpdated: () => void;
}

export function MemberProfileModal({
  memberId,
  branches,
  canEdit,
  onClose,
  onUpdated,
}: MemberProfileModalProps) {
  const { showToast } = useToast();
  const [profile, setProfile] = useState<MemberProfileDto | null>(null);
  const [tab, setTab] = useState<ProfileTab>('profile');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoBust, setPhotoBust] = useState(0);

  const [fullName, setFullName] = useState('');
  const [homeBranchId, setHomeBranchId] = useState('');
  const [phoneE164, setPhoneE164] = useState('');
  const [notes, setNotes] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [quickCashPeso, setQuickCashPeso] = useState('');
  const [quickCashPurpose, setQuickCashPurpose] = useState<'walk_in' | 'membership' | 'renewal'>('walk_in');
  const [recordingCash, setRecordingCash] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteStartedAt, setDeleteStartedAt] = useState('');
  const [deleteSeconds, setDeleteSeconds] = useState(5);
  const [deletingMember, setDeletingMember] = useState(false);
  const [portalCodeInfo, setPortalCodeInfo] = useState<{ code: string; expiresAt: string; portalPath: string } | null>(null);
  const [issuingPortalCode, setIssuingPortalCode] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ data: MemberProfileDto }>(`/members/${memberId}/profile`);
      setProfile(res.data);
      setFullName(res.data.member.fullName);
      setHomeBranchId(res.data.member.homeBranchId);
      setNotes(res.data.member.notes ?? '');
      setPhoneE164('');
      setChangeReason('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load member profile');
    } finally {
      setLoading(false);
    }
  }, [memberId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!deleteOpen || deleteSeconds <= 0) return;
    const t = window.setTimeout(() => setDeleteSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [deleteOpen, deleteSeconds]);

  const executePermanentDeleteMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile || deleteSeconds > 0 || deleteConfirm !== 'DELETE') return;
    setError('');
    setDeletingMember(true);
    try {
      await apiRequest(`/data-governance/members/${profile.member.id}/permanent`, {
        method: 'DELETE',
        body: JSON.stringify({
          confirmation: 'DELETE',
          countdownStartedAt: deleteStartedAt,
          reason: deleteReason.trim(),
        }),
      });
      showToast(`Permanently deleted ${profile.member.fullName} and all linked data.`, 'success');
      setDeleteOpen(false);
      onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to permanently delete member');
    } finally {
      setDeletingMember(false);
    }
  };

  const issuePortalCode = async () => {
    if (!profile) return;
    setIssuingPortalCode(true);
    setError('');
    try {
      const res = await apiRequest<{ data: { code: string; expiresAt: string; portalPath: string } }>(
        `/members/${profile.member.id}/portal-code`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setPortalCodeInfo(res.data);
      showToast('Member portal code generated (expires in 15 min).', 'success');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to generate portal code');
    } finally {
      setIssuingPortalCode(false);
    }
  };

  const requestSaveConfirm = (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setConfirmSaveOpen(true);
  };

  const executeSave = async () => {
    if (!profile) return;
    setError('');
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        fullName: fullName.trim(),
        homeBranchId,
        notes: notes.trim() || null,
      };
      if (phoneE164.trim()) {
        payload.phoneE164 = phoneE164.trim();
      }
      if (changeReason.trim()) {
        payload.changeReason = changeReason.trim();
      }
      await apiRequest(`/members/${memberId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showToast('Member profile updated (Gym ID kept unchanged)', 'success');
      setConfirmSaveOpen(false);
      await load();
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update member profile');
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploadingPhoto(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      await apiRequest(`/members/${memberId}/photo`, {
        method: 'POST',
        body: formData,
      });
      setPhotoBust(Date.now());
      showToast('Member photo uploaded', 'success');
      await load();
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to upload photo');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleQuickCashPayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const num = Number(quickCashPeso);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a valid cash amount greater than 0.');
      return;
    }
    setError('');
    setRecordingCash(true);
    try {
      await apiRequest('/finance/payments', {
        method: 'POST',
        body: JSON.stringify({
          branchId: profile.member.homeBranchId,
          memberId: profile.member.id,
          purpose: quickCashPurpose,
          paymentMethod: 'cash',
          amountCentavos: Math.round(num * 100),
          currencyCode: 'PHP',
          confirmNow: true,
        }),
      });
      showToast(`Recorded PHP ${num.toFixed(2)} cash payment.`, 'success');
      setQuickCashPeso('');
      await load();
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to record cash payment');
    } finally {
      setRecordingCash(false);
    }
  };

  const photoUrl = profile?.member.photoFileId
    ? `/api/v1/files/${profile.member.photoFileId}${photoBust ? `?v=${photoBust}` : ''}`
    : null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Member Profile">
      <div
        className="modal-card"
        style={{ maxWidth: 740, maxHeight: '90vh', overflowY: 'auto', padding: 24 }}
      >
        <div className="page-header" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {photoUrl ? (
              <img
                src={photoUrl}
                alt={profile?.member.fullName ?? 'Member'}
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: 999,
                  objectFit: 'cover',
                  border: '1px solid var(--border)',
                }}
              />
            ) : (
              <InitialsAvatar name={profile?.member.fullName ?? '?'} size={50} />
            )}
            <div>
              <h2 style={{ margin: 0, fontSize: '1.22rem' }}>
                {profile?.member.fullName ?? 'Member Profile'}
              </h2>
              {profile && (
                <div className="actions-row" style={{ gap: 6, marginTop: 3 }}>
                  <code title="Immutable Gym ID">{profile.member.gymId}</code>
                  <StatusChip
                    tone={profile.member.status === 'active' ? 'success' : 'neutral'}
                    label={profile.member.status}
                  />
                  {profile.member.hasActiveQr && (
                    <StatusChip tone="success" icon={QrCode} label="QR Active" />
                  )}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            aria-label="Close member profile"
          >
            <X size={15} />
          </button>
        </div>

        <ErrorBanner message={error} />

        {loading && !profile ? (
          <LoadingState label="Loading member profile..." />
        ) : profile ? (
          <>
            <div className="filter-chips" role="tablist" aria-label="Member profile sections">
              {(
                [
                  ['profile', 'Profile & Edit', User],
                  ['plans', `Plans (${profile.memberships.length})`, CalendarClock],
                  ['attendance', `Attendance (${profile.recentAttendance.length})`, QrCode],
                  ['payments', `Payments (${profile.recentPayments.length})`, CreditCard],
                  ['history', `Edit History (${profile.changeHistory.length})`, History],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  className={`filter-chip ${tab === key ? 'active' : ''}`}
                  onClick={() => setTab(key)}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {tab === 'profile' && (
              <form className="form-grid" onSubmit={requestSaveConfirm}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <div style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>
                    Registered {new Date(profile.member.registeredAt).toLocaleDateString()} · Current phone:{' '}
                    <strong>{profile.member.phoneMasked ?? 'None'}</strong>
                  </div>
                  {canEdit && (
                    <label
                      className="btn btn-secondary btn-sm"
                      style={{ cursor: uploadingPhoto ? 'not-allowed' : 'pointer' }}
                    >
                      <ImagePlus size={14} aria-hidden="true" />
                      <span>{uploadingPhoto ? 'Uploading...' : 'Upload Photo'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        style={{ display: 'none' }}
                        disabled={uploadingPhoto}
                        onChange={handlePhotoUpload}
                      />
                    </label>
                  )}
                </div>

                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="mp-name">Full Name (editable on request)</label>
                    <input
                      id="mp-name"
                      required
                      minLength={2}
                      disabled={!canEdit}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="mp-branch">Home Branch</label>
                    <select
                      id="mp-branch"
                      disabled={!canEdit}
                      value={homeBranchId}
                      onChange={(e) => setHomeBranchId(e.target.value)}
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="mp-phone">Replace Phone (optional, E.164)</label>
                    <input
                      id="mp-phone"
                      disabled={!canEdit}
                      placeholder={profile.member.phoneMasked ?? '+639171234567'}
                      value={phoneE164}
                      onChange={(e) => setPhoneE164(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="mp-reason">Reason for Change (audit log)</label>
                    <input
                      id="mp-reason"
                      disabled={!canEdit}
                      placeholder="e.g., Member requested legal name correction"
                      value={changeReason}
                      onChange={(e) => setChangeReason(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="mp-notes">Notes</label>
                  <textarea
                    id="mp-notes"
                    rows={2}
                    disabled={!canEdit}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>

                <div className="actions-row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>
                    Gym ID <code>{profile.member.gymId}</code> never changes when updating a member&apos;s name.
                  </span>
                  {canEdit && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => {
                          setDeleteReason('');
                          setDeleteConfirm('');
                          setDeleteStartedAt(new Date().toISOString());
                          setDeleteSeconds(5);
                          setDeleteOpen(true);
                        }}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        <span>Delete Member</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={issuingPortalCode}
                        onClick={() => void issuePortalCode()}
                      >
                        <KeyRound size={14} aria-hidden="true" />
                        <span>{issuingPortalCode ? 'Issuing...' : 'Portal Code'}</span>
                      </button>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                        <Save size={14} aria-hidden="true" />
                        <span>{saving ? 'Saving...' : 'Save Changes'}</span>
                      </button>
                    </div>
                  )}
                </div>
                {portalCodeInfo && (
                  <div className="alert alert-success" style={{ marginTop: 10, fontSize: '0.82rem' }}>
                    <strong>One-Time Portal Code:</strong>{' '}
                    <code style={{ fontSize: '0.95rem', fontWeight: 700, letterSpacing: '0.06em' }}>{portalCodeInfo.code}</code>
                    {' · '}Expires {new Date(portalCodeInfo.expiresAt).toLocaleTimeString()}
                    {' · '}
                    <a href={portalCodeInfo.portalPath} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
                      Open /portal
                    </a>
                  </div>
                )}
              </form>
            )}

            {tab === 'plans' && (
              profile.memberships.length === 0 ? (
                <EmptyState
                  icon={CalendarClock}
                  title="No memberships assigned"
                  description="Assign a plan from Plans & Freezes or let the member select one via the Branch Entrance QR."
                />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Plan</th>
                        <th>Dates</th>
                        <th>Scope</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profile.memberships.map((mm) => (
                        <tr key={mm.id}>
                          <td><strong>{mm.planName}</strong></td>
                          <td style={{ fontSize: '0.82rem' }}>
                            {mm.startDate} → {mm.currentEndDate}
                          </td>
                          <td style={{ textTransform: 'capitalize' }}>{mm.branchAccessScope}</td>
                          <td>
                            <StatusChip
                              tone={
                                mm.status === 'active'
                                  ? 'success'
                                  : mm.status === 'frozen' || mm.status === 'grace'
                                    ? 'warning'
                                    : 'danger'
                              }
                              label={mm.status}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {tab === 'attendance' && (
              profile.recentAttendance.length === 0 ? (
                <EmptyState
                  icon={QrCode}
                  title="No attendance yet"
                  description="Check-ins from front desk or kiosk QR appear here."
                />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Check-In</th>
                        <th>Check-Out</th>
                        <th>Method</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profile.recentAttendance.map((s) => (
                        <tr key={s.id}>
                          <td style={{ fontSize: '0.82rem' }}>{new Date(s.checkInAt).toLocaleString()}</td>
                          <td style={{ fontSize: '0.82rem' }}>
                            {s.checkOutAt ? new Date(s.checkOutAt).toLocaleString() : '—'}
                          </td>
                          <td style={{ textTransform: 'capitalize' }}>{s.entryMethod.replace(/_/g, ' ')}</td>
                          <td>
                            <StatusChip
                              tone={s.status === 'checked_in' ? 'success' : s.status === 'unfinished' ? 'warning' : 'neutral'}
                              label={s.status.replace(/_/g, ' ')}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {tab === 'payments' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {canEdit && (
                  <form
                    onSubmit={(e) => void handleQuickCashPayment(e)}
                    style={{
                      display: 'flex',
                      gap: 8,
                      flexWrap: 'wrap',
                      alignItems: 'end',
                      padding: 12,
                      borderRadius: 10,
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="field" style={{ flex: 1, minWidth: 120 }}>
                      <label htmlFor="qc-amt">Quick Cash (PHP)</label>
                      <input
                        id="qc-amt"
                        type="number"
                        step="0.01"
                        min="1"
                        required
                        placeholder="e.g. 150"
                        value={quickCashPeso}
                        onChange={(e) => setQuickCashPeso(e.target.value)}
                      />
                    </div>
                    <div className="field" style={{ minWidth: 120 }}>
                      <label htmlFor="qc-purpose">Purpose</label>
                      <select
                        id="qc-purpose"
                        value={quickCashPurpose}
                        onChange={(e) => setQuickCashPurpose(e.target.value as 'walk_in' | 'membership' | 'renewal')}
                      >
                        <option value="walk_in">Walk-In</option>
                        <option value="membership">Membership</option>
                        <option value="renewal">Renewal</option>
                      </select>
                    </div>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={recordingCash}>
                      <CreditCard size={14} aria-hidden="true" />
                      <span>{recordingCash ? 'Saving...' : 'Record Cash'}</span>
                    </button>
                  </form>
                )}
                {profile.recentPayments.length === 0 ? (
                  <EmptyState
                    icon={CreditCard}
                    title="No payments recorded"
                    description="Payments confirmed or pending front-desk collection appear here."
                  />
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Purpose</th>
                          <th>Method</th>
                          <th>Amount</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profile.recentPayments.map((p) => (
                          <tr key={p.id}>
                            <td style={{ fontSize: '0.82rem' }}>{new Date(p.createdAt).toLocaleDateString()}</td>
                            <td style={{ textTransform: 'capitalize' }}>{p.purpose.replace(/_/g, ' ')}</td>
                            <td style={{ textTransform: 'capitalize' }}>{p.paymentMethod.replace(/_/g, ' ')}</td>
                            <td className="tabular-nums"><strong>{formatCentavos(p.amountCentavos, p.currencyCode)}</strong></td>
                            <td>
                              <StatusChip
                                tone={p.status === 'confirmed' ? 'success' : p.status === 'pending' ? 'warning' : 'danger'}
                                label={p.status}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {tab === 'history' && (
              profile.changeHistory.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="No edits recorded"
                  description="Name changes and profile edits are permanently logged here."
                />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Action</th>
                        <th>Role</th>
                        <th>Reason / Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profile.changeHistory.map((h) => {
                        const prevName = typeof h.beforeJson?.fullName === 'string' ? h.beforeJson.fullName : null;
                        const nextName = typeof h.afterJson?.fullName === 'string' ? h.afterJson.fullName : null;
                        return (
                          <tr key={h.id}>
                            <td style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                              {new Date(h.createdAt).toLocaleString()}
                            </td>
                            <td><code>{h.action}</code></td>
                            <td style={{ textTransform: 'capitalize', fontSize: '0.82rem' }}>
                              {h.actorRole.replace(/_/g, ' ')}
                            </td>
                            <td style={{ fontSize: '0.82rem' }}>
                              {h.reason && <div>{h.reason}</div>}
                              {prevName && nextName && prevName !== nextName && (
                                <div style={{ color: 'var(--slate-500)' }}>
                                  Name: {prevName} → <strong>{nextName}</strong>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmSaveOpen}
        title="Save Member Profile Changes?"
        description={
          profile
            ? `Update "${profile.member.fullName}" to "${fullName.trim()}"? Their immutable Gym ID (${profile.member.gymId}) will remain unchanged and this edit will be logged in audit history.`
            : ''
        }
        confirmLabel="Save Changes"
        busy={saving}
        onConfirm={() => void executeSave()}
        onCancel={() => setConfirmSaveOpen(false)}
      />
      {deleteOpen && profile && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Permanently delete member and all data"
          style={{ zIndex: 100 }}
        >
          <form className="modal-card form-grid" onSubmit={(e) => void executePermanentDeleteMember(e)} style={{ maxWidth: 460 }}>
            <h3 style={{ margin: 0, color: 'var(--status-danger-ink)' }}>
              Delete {profile.member.fullName} &amp; All Data?
            </h3>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              Permanently deletes this member (<code>{profile.member.gymId}</code>), all check-in/out sessions, memberships, payment transactions, refunds, QR tokens, notifications, and uploaded photo file from PostgreSQL &amp; storage. An immutable audit log is kept.
            </p>
            <div className="field">
              <label htmlFor="mp-del-reason">Audit Reason (min 10 chars)</label>
              <input
                id="mp-del-reason"
                required
                minLength={10}
                placeholder="e.g., Member requested permanent deletion of all records"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="mp-del-confirm">Type <code>DELETE</code> to confirm</label>
              <input
                id="mp-del-confirm"
                required
                placeholder="DELETE"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
              />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary btn-sm" disabled={deletingMember} onClick={() => setDeleteOpen(false)}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-danger btn-sm"
                disabled={deletingMember || deleteSeconds > 0 || deleteConfirm !== 'DELETE' || deleteReason.trim().length < 10}
              >
                {deletingMember ? 'Deleting...' : deleteSeconds > 0 ? `Wait ${deleteSeconds}s…` : 'Delete Permanently'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
