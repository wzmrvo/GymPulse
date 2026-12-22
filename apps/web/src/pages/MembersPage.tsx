import type {
  BranchDto,
  CursorPage,
  DuplicateMemberWarning,
  MemberDto,
  QrTokenIssuedDto,
} from '@gympulse/shared';
import {
  AlertTriangle,
  Download,
  Printer,
  QrCode,
  Search,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MemberProfileModal } from '../components/MemberProfileModal';
import {
  EmptyState,
  ErrorBanner,
  InitialsAvatar,
  LoadingState,
  StatusChip,
} from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

type MemberFilter = 'all' | 'active' | 'no_plan' | 'no_qr';

export function MembersPage() {
  const { auth } = useAuth();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';

  const [members, setMembers] = useState<MemberDto[]>([]);
  const [branches, setBranches] = useState<BranchDto[]>([]);
  const [search, setSearch] = useState(urlQuery);
  const [filter, setFilter] = useState<MemberFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dupWarnings, setDupWarnings] = useState<DuplicateMemberWarning[]>([]);

  const [form, setForm] = useState({
    fullName: '',
    homeBranchId: '',
    phoneE164: '',
    smsConsent: false,
    smsConsentSource: 'front_desk_form',
  });

  const [selectedIdMember, setSelectedIdMember] = useState<MemberDto | null>(null);
  const [profileMemberId, setProfileMemberId] = useState<string | null>(null);
  const [issuedQr, setIssuedQr] = useState<QrTokenIssuedDto | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [confirmRegenOpen, setConfirmRegenOpen] = useState(false);
  const [confirmRevokeOpen, setConfirmRevokeOpen] = useState(false);
  const [smsToggleTarget, setSmsToggleTarget] = useState<MemberDto | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const canRegister = auth?.role !== 'staff' || !!auth?.capabilities.can_register_member;
  const canGenId = auth?.role !== 'staff' || !!auth?.capabilities.can_generate_id;
  const isManagerOrOwner = auth?.role === 'owner' || auth?.role === 'branch_manager';

  const load = useCallback(async (q = '') => {
    setLoading(true);
    try {
      const qs = q.trim().length >= 2 ? `?q=${encodeURIComponent(q.trim())}` : '';
      const [mRes, bRes] = await Promise.all([
        apiRequest<CursorPage<MemberDto>>(`/members${qs}`),
        apiRequest<{ data: BranchDto[] }>('/branches?status=active'),
      ]);
      setMembers(mRes.data);
      setBranches(bRes.data);
      if (bRes.data[0]) {
        setForm((prev) => ({ ...prev, homeBranchId: prev.homeBranchId || bRes.data[0]!.id }));
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load members');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setSearch(urlQuery);
    void load(urlQuery);
  }, [load, urlQuery]);

  const filteredMembers = useMemo(() => {
    if (filter === 'active') return members.filter((m) => m.activeMembershipStatus === 'active');
    if (filter === 'no_plan') return members.filter((m) => !m.activeMembershipStatus);
    if (filter === 'no_qr') return members.filter((m) => !m.hasActiveQr);
    return members;
  }, [members, filter]);

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setDupWarnings([]);
    try {
      const res = await apiRequest<{ data: MemberDto; duplicateWarnings: DuplicateMemberWarning[] }>('/members', {
        method: 'POST',
        body: JSON.stringify({
          fullName: form.fullName,
          homeBranchId: form.homeBranchId,
          phoneE164: form.phoneE164.trim() || null,
          smsConsent: form.smsConsent,
          smsConsentSource: form.smsConsent ? form.smsConsentSource : null,
        }),
      });
      showToast(`Registered ${res.data.fullName} (${res.data.gymId})`, 'success');
      setDupWarnings(res.duplicateWarnings ?? []);
      setForm((prev) => ({ ...prev, fullName: '', phoneE164: '', smsConsent: false }));
      await load(search);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to register member');
    }
  };

  const openIdCard = (m: MemberDto) => {
    setSelectedIdMember(m);
    setIssuedQr(null);
    setQrDataUrl('');
  };

  const handleIssueOrRegen = async (mode: 'issue' | 'regenerate') => {
    if (!selectedIdMember) return;
    setError('');
    setBusyAction(true);
    try {
      const res = await apiRequest<{ data: QrTokenIssuedDto }>(
        `/members/${selectedIdMember.id}/qr/${mode}`,
        {
          method: 'POST',
          body: mode === 'regenerate' ? JSON.stringify({ reason: 'card_reissue' }) : undefined,
        },
      );
      setIssuedQr(res.data);
      const url = await QRCode.toDataURL(res.data.rawToken, { width: 220, margin: 1 });
      setQrDataUrl(url);
      showToast(
        `QR token ${mode === 'issue' ? 'issued' : 'regenerated'} — save or print now.`,
        'success',
      );
      setConfirmRegenOpen(false);
      await load(search);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'QR action failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeQr = async () => {
    if (!selectedIdMember) return;
    setError('');
    setBusyAction(true);
    try {
      await apiRequest(`/members/${selectedIdMember.id}/qr/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'revoked_by_manager' }),
      });
      setIssuedQr(null);
      setQrDataUrl('');
      showToast('QR token revoked. Old card can no longer check in.', 'info');
      setConfirmRevokeOpen(false);
      await load(search);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to revoke QR');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleOptOut = async (m: MemberDto) => {
    setError('');
    setBusyAction(true);
    try {
      await apiRequest(`/members/${m.id}/sms-consent`, {
        method: 'POST',
        body: JSON.stringify({ consent: !m.smsConsent, optOut: m.smsConsent, source: 'studio_toggle' }),
      });
      showToast(`SMS reminders ${m.smsConsent ? 'opted out' : 'enabled'} for ${m.fullName}`, 'info');
      setSmsToggleTarget(null);
      await load(search);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update SMS consent');
    } finally {
      setBusyAction(false);
    }
  };

  if (loading && members.length === 0) return <LoadingState label="Loading members..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Members & Digital Gym ID</h1>
          <p className="page-subtitle">
            No member logins required. Gym ID stays stable across edits and QR reissues.
          </p>
        </div>
        <StatusChip tone="neutral" icon={Users} label={`${members.length} total`} />
      </div>

      <ErrorBanner message={error} />
      {dupWarnings.length > 0 && (
        <div className="alert alert-info" role="status">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
          <div>
            <strong>Duplicate Name Warning:</strong> Similar name(s) already exist (not auto-merged):{' '}
            {dupWarnings.map((d) => `${d.fullName} (${d.gymId})`).join(', ')}
          </div>
        </div>
      )}

      {canRegister && (
        <form className="card form-grid" onSubmit={handleRegister}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <UserPlus size={18} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <h2 style={{ margin: 0, fontSize: '1.04rem', fontWeight: 700 }}>Register New Member</h2>
          </div>
          <div className="grid-3">
            <div className="field">
              <label htmlFor="m-name">Full Name</label>
              <input
                id="m-name"
                required
                placeholder="e.g., Juan Dela Cruz"
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="m-br">Home Branch</label>
              <select
                id="m-br"
                required
                value={form.homeBranchId}
                onChange={(e) => setForm({ ...form, homeBranchId: e.target.value })}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="m-phone">Phone (optional, +639...)</label>
              <input
                id="m-phone"
                placeholder="+639171234567"
                value={form.phoneE164}
                onChange={(e) => setForm({ ...form, phoneE164: e.target.value })}
              />
            </div>
          </div>
          <div className="actions-row" style={{ justifyContent: 'space-between' }}>
            <label className="checkbox-item">
              <input
                type="checkbox"
                checked={form.smsConsent}
                onChange={(e) => setForm({ ...form, smsConsent: e.target.checked })}
              />
              Member consented to SMS expiry reminders
            </label>
            <button type="submit" className="btn btn-primary">
              <UserPlus size={16} aria-hidden="true" />
              <span>Register Member</span>
            </button>
          </div>
        </form>
      )}

      <div className="card">
        <div className="actions-row" style={{ marginBottom: 12 }}>
          <div className="field" style={{ flex: 1, minWidth: 220, flexDirection: 'row', alignItems: 'center', position: 'relative' }}>
            <Search
              size={16}
              style={{ position: 'absolute', left: 12, color: 'var(--slate-500)', pointerEvents: 'none' }}
              aria-hidden="true"
            />
            <input
              placeholder="Search name or Gym ID..."
              aria-label="Search members"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void load(search);
                }
              }}
              style={{ width: '100%', paddingLeft: 36 }}
            />
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => load(search)}>
            Search
          </button>
        </div>

        <div className="filter-chips" role="tablist" aria-label="Filter members">
          {(
            [
              ['all', 'All'],
              ['active', 'Active Plan'],
              ['no_plan', 'No Plan'],
              ['no_qr', 'Missing QR'],
            ] as Array<[MemberFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`filter-chip ${filter === key ? 'active' : ''}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredMembers.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No matching members"
            description={
              members.length === 0
                ? 'Register your first member above to generate a stable Gym ID.'
                : 'Try adjusting your search or filter chips.'
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Gym ID</th>
                  <th>Member</th>
                  <th>Membership</th>
                  <th>QR</th>
                  <th>SMS</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredMembers.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <code>{m.gymId}</code>
                    </td>
                    <td>
                      <div className="member-cell">
                        <InitialsAvatar name={m.fullName} />
                        <div>
                          <button
                            type="button"
                            onClick={() => setProfileMemberId(m.id)}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              color: 'var(--ink-900)',
                              fontWeight: 600,
                              fontFamily: 'inherit',
                              fontSize: 'inherit',
                              cursor: 'pointer',
                              textAlign: 'left',
                              textDecoration: 'underline',
                              textDecorationColor: 'var(--border-strong)',
                              textUnderlineOffset: 3,
                            }}
                          >
                            {m.fullName}
                          </button>
                          {m.phoneMasked && (
                            <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>
                              {m.phoneMasked}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      {m.activeMembershipStatus ? (
                        <StatusChip
                          tone={
                            m.activeMembershipStatus === 'active'
                              ? 'success'
                              : m.activeMembershipStatus === 'frozen'
                                ? 'warning'
                                : 'danger'
                          }
                          label={`${m.activeMembershipStatus} · ${m.activeMembershipEndDate}`}
                        />
                      ) : (
                        <StatusChip tone="neutral" label="No plan" />
                      )}
                    </td>
                    <td>
                      <StatusChip
                        tone={m.hasActiveQr ? 'success' : 'warning'}
                        label={m.hasActiveQr ? 'Active' : 'Missing'}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setSmsToggleTarget(m)}
                      >
                        {m.smsOptedOutAt ? 'Opted Out' : m.smsConsent ? 'Consented' : 'No Consent'}
                      </button>
                    </td>
                    <td>
                      <div className="actions-row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setProfileMemberId(m.id)}
                        >
                          <User size={14} aria-hidden="true" />
                          <span>Profile</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openIdCard(m)}
                        >
                          <QrCode size={14} aria-hidden="true" />
                          <span>ID</span>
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

      {selectedIdMember && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Member Digital ID Card">
          <div className="modal-card" style={{ maxWidth: 480 }}>
            <div className="id-card-preview">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 12,
                }}
              >
                <strong style={{ fontSize: '1.02rem' }}>{auth?.organization?.name}</strong>
                <StatusChip tone="success" label="Digital ID" />
              </div>
              <div className="member-cell" style={{ marginBottom: 12 }}>
                <InitialsAvatar name={selectedIdMember.fullName} size={42} />
                <div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                    {selectedIdMember.fullName}
                  </div>
                  <code style={{ fontSize: '0.8rem' }}>{selectedIdMember.gymId}</code>
                </div>
              </div>
              <div style={{ fontSize: '0.84rem', marginBottom: 12, color: 'rgba(226, 232, 240, 0.92)' }}>
                Status: <strong style={{ color: '#ffffff' }}>{selectedIdMember.activeMembershipStatus ?? 'No plan'}</strong>
                {selectedIdMember.activeMembershipEndDate &&
                  ` (exp ${selectedIdMember.activeMembershipEndDate})`}
              </div>
              {qrDataUrl && (
                <div style={{ textAlign: 'center', background: '#fff', padding: 12, borderRadius: 10, border: '1px solid var(--border)' }}>
                  <img src={qrDataUrl} alt="Member QR code" style={{ width: 180, height: 180 }} />
                  {issuedQr && (
                    <div
                      style={{
                        fontSize: '0.68rem',
                        color: 'var(--slate-500)',
                        wordBreak: 'break-all',
                        marginTop: 6,
                      }}
                    >
                      Token (shown once — copy for scanner test): {issuedQr.rawToken}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="actions-row no-print" style={{ marginTop: 16, justifyContent: 'center' }}>
              {canGenId && !selectedIdMember.hasActiveQr && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => handleIssueOrRegen('issue')}
                >
                  <QrCode size={14} aria-hidden="true" />
                  <span>Issue QR</span>
                </button>
              )}
              {canGenId && selectedIdMember.hasActiveQr && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setConfirmRegenOpen(true)}
                >
                  <QrCode size={14} aria-hidden="true" />
                  <span>Regenerate QR</span>
                </button>
              )}
              {isManagerOrOwner && selectedIdMember.hasActiveQr && (
                <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmRevokeOpen(true)}>
                  Revoke QR
                </button>
              )}
              {qrDataUrl && (
                <>
                  <a
                    href={qrDataUrl}
                    download={`${selectedIdMember.gymId}-qr.png`}
                    className="btn btn-secondary btn-sm"
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>PNG</span>
                  </a>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => window.print()}
                  >
                    <Printer size={14} aria-hidden="true" />
                    <span>Print</span>
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedIdMember(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {profileMemberId && (
        <MemberProfileModal
          memberId={profileMemberId}
          branches={branches}
          canEdit={canRegister}
          onClose={() => setProfileMemberId(null)}
          onUpdated={() => void load(search)}
        />
      )}

      <ConfirmDialog
        open={confirmRegenOpen}
        title="Regenerate Member QR?"
        description={`This immediately invalidates ${selectedIdMember?.fullName ?? 'this member'}'s old QR card and issues a new one.`}
        confirmLabel="Regenerate QR"
        danger
        busy={busyAction}
        onConfirm={() => void handleIssueOrRegen('regenerate')}
        onCancel={() => setConfirmRegenOpen(false)}
      />

      <ConfirmDialog
        open={confirmRevokeOpen}
        title="Revoke Member QR?"
        description={`Revoke ${selectedIdMember?.fullName ?? 'this member'}'s active QR card? They will not be able to scan in until reissued.`}
        confirmLabel="Revoke QR"
        danger
        busy={busyAction}
        onConfirm={() => void handleRevokeQr()}
        onCancel={() => setConfirmRevokeOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(smsToggleTarget)}
        title={smsToggleTarget?.smsConsent ? 'Opt Out SMS Reminders?' : 'Enable SMS Reminders?'}
        description={
          smsToggleTarget
            ? smsToggleTarget.smsConsent
              ? `Stop sending expiry reminder SMS to ${smsToggleTarget.fullName}?`
              : `Record SMS reminder consent for ${smsToggleTarget.fullName}?`
            : ''
        }
        confirmLabel={smsToggleTarget?.smsConsent ? 'Opt Out' : 'Enable SMS'}
        danger={Boolean(smsToggleTarget?.smsConsent)}
        busy={busyAction}
        onConfirm={() => smsToggleTarget && void handleToggleOptOut(smsToggleTarget)}
        onCancel={() => setSmsToggleTarget(null)}
      />
    </div>
  );
}
