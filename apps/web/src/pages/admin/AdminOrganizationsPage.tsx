import type { AdminOrganizationRowDto, CursorPage, RecordStatus } from '@gympulse/shared';
import {
  BadgeCheck,
  Building2,
  Flag,
  PauseCircle,
  PlayCircle,
  Search,
  ShieldAlert,
  Trash2,
  Trophy,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

const PRESET_FLAGS = [
  'sms_reminders_pilot',
  'offline_sync_beta',
  'multi_branch_beta',
  'custom_branding',
] as const;

export function AdminOrganizationsPage() {
  const { showToast } = useToast();
  const [orgs, setOrgs] = useState<AdminOrganizationRowDto[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | RecordStatus>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [statusModalOrg, setStatusModalOrg] = useState<AdminOrganizationRowDto | null>(null);
  const [nextStatus, setNextStatus] = useState<RecordStatus>('suspended');
  const [statusReason, setStatusReason] = useState('');
  const [submittingStatus, setSubmittingStatus] = useState(false);

  const [flagsModalOrg, setFlagsModalOrg] = useState<AdminOrganizationRowDto | null>(null);
  const [draftFlags, setDraftFlags] = useState<Record<string, boolean>>({});
  const [newFlagKey, setNewFlagKey] = useState('');
  const [flagsReason, setFlagsReason] = useState('');
  const [submittingFlags, setSubmittingFlags] = useState(false);

  const [gymRankModalOrg, setGymRankModalOrg] = useState<AdminOrganizationRowDto | null>(null);
  const [draftVerified, setDraftVerified] = useState(false);
  const [draftDisqualified, setDraftDisqualified] = useState(false);
  const [gymRankReason, setGymRankReason] = useState('');
  const [submittingGymRank, setSubmittingGymRank] = useState(false);

  const [deleteModalOrg, setDeleteModalOrg] = useState<AdminOrganizationRowDto | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteCountdownStartedAt, setDeleteCountdownStartedAt] = useState('');
  const [deleteSecondsLeft, setDeleteSecondsLeft] = useState(5);
  const [submittingDelete, setSubmittingDelete] = useState(false);

  const load = useCallback(async (q = '', st: 'all' | RecordStatus = 'all') => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (st !== 'all') params.set('status', st);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await apiRequest<CursorPage<AdminOrganizationRowDto>>(`/admin/organizations${qs}`);
      setOrgs(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load organizations');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load('', statusFilter);
  }, [load, statusFilter]);

  useEffect(() => {
    if (!deleteModalOrg || deleteSecondsLeft <= 0) return;
    const t = window.setTimeout(() => setDeleteSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [deleteModalOrg, deleteSecondsLeft]);

  const openDeleteModal = (org: AdminOrganizationRowDto) => {
    setDeleteModalOrg(org);
    setDeleteConfirmText('');
    setDeleteReason('');
    setDeleteCountdownStartedAt(new Date().toISOString());
    setDeleteSecondsLeft(5);
    setError('');
  };

  const handlePermanentDelete = async (e: FormEvent) => {
    e.preventDefault();
    if (!deleteModalOrg || deleteSecondsLeft > 0 || deleteConfirmText !== 'DELETE') return;
    setSubmittingDelete(true);
    setError('');
    try {
      await apiRequest(`/admin/platform-monitor/organizations/${deleteModalOrg.id}`, {
        method: 'DELETE',
        body: JSON.stringify({
          confirmation: 'DELETE',
          countdownStartedAt: deleteCountdownStartedAt,
          reason: deleteReason.trim(),
        }),
      });
      showToast(`Permanently deleted "${deleteModalOrg.name}" from the database.`, 'success');
      setDeleteModalOrg(null);
      await load(search, statusFilter);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to delete organization');
    } finally {
      setSubmittingDelete(false);
    }
  };

  const openStatusModal = (org: AdminOrganizationRowDto, target: RecordStatus) => {
    setStatusModalOrg(org);
    setNextStatus(target);
    setStatusReason('');
  };

  const handleStatusSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!statusModalOrg) return;
    setSubmittingStatus(true);
    setError('');
    try {
      await apiRequest(`/admin/organizations/${statusModalOrg.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, reason: statusReason }),
      });
      showToast(`${statusModalOrg.name} marked ${nextStatus}`, 'success');
      setStatusModalOrg(null);
      await load(search, statusFilter);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update status');
    } finally {
      setSubmittingStatus(false);
    }
  };

  const openFlagsModal = (org: AdminOrganizationRowDto) => {
    const merged: Record<string, boolean> = {};
    for (const key of PRESET_FLAGS) {
      merged[key] = Boolean(org.featureFlags[key]);
    }
    for (const [k, v] of Object.entries(org.featureFlags)) {
      merged[k] = Boolean(v);
    }
    setFlagsModalOrg(org);
    setDraftFlags(merged);
    setNewFlagKey('');
    setFlagsReason('');
  };

  const addCustomFlag = () => {
    const cleaned = newFlagKey
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_');
    if (!cleaned) return;
    setDraftFlags((prev) => ({ ...prev, [cleaned]: prev[cleaned] ?? true }));
    setNewFlagKey('');
  };

  const handleFlagsSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!flagsModalOrg) return;
    setSubmittingFlags(true);
    setError('');
    try {
      await apiRequest(`/admin/organizations/${flagsModalOrg.id}/feature-flags`, {
        method: 'PATCH',
        body: JSON.stringify({ featureFlags: draftFlags, reason: flagsReason }),
      });
      showToast(`Updated feature flags for ${flagsModalOrg.name}`, 'success');
      setFlagsModalOrg(null);
      await load(search, statusFilter);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update feature flags');
    } finally {
      setSubmittingFlags(false);
    }
  };

  const openGymRankModal = (org: AdminOrganizationRowDto) => {
    setGymRankModalOrg(org);
    setDraftVerified(org.gymrankVerified);
    setDraftDisqualified(org.gymrankDisqualified);
    setGymRankReason('');
  };

  const handleGymRankSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!gymRankModalOrg) return;
    setSubmittingGymRank(true);
    setError('');
    try {
      await apiRequest(`/admin/organizations/${gymRankModalOrg.id}/gymrank`, {
        method: 'PATCH',
        body: JSON.stringify({
          gymrankVerified: draftVerified,
          gymrankDisqualified: draftDisqualified,
          reason: gymRankReason,
        }),
      });
      showToast(`Updated GymRank eligibility for ${gymRankModalOrg.name}`, 'success');
      setGymRankModalOrg(null);
      await load(search, statusFilter);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update GymRank settings');
    } finally {
      setSubmittingGymRank(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Organizations Directory</h1>
          <p className="page-subtitle">
            Manage tenant status and feature flags without deleting tenant data or reading PII.
          </p>
        </div>
        <StatusChip tone="neutral" icon={Building2} label={`${orgs.length} shown`} />
      </div>

      <ErrorBanner message={error} />

      <div className="card">
        <div className="actions-row" style={{ marginBottom: 12 }}>
          <div className="field" style={{ flex: 1, minWidth: 220, flexDirection: 'row', alignItems: 'center', position: 'relative' }}>
            <Search
              size={16}
              style={{ position: 'absolute', left: 12, color: 'var(--slate-500)', pointerEvents: 'none' }}
              aria-hidden="true"
            />
            <input
              placeholder="Search organization name, slug, or owner..."
              aria-label="Search organizations"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void load(search, statusFilter);
                }
              }}
              style={{ width: '100%', paddingLeft: 36 }}
            />
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => load(search, statusFilter)}>
            Search
          </button>
        </div>

        <div className="filter-chips" role="tablist" aria-label="Filter by organization status">
          {(['all', 'active', 'suspended', 'archived'] as const).map((st) => (
            <button
              key={st}
              type="button"
              role="tab"
              aria-selected={statusFilter === st}
              className={`filter-chip ${statusFilter === st ? 'active' : ''}`}
              style={{ textTransform: 'capitalize' }}
              onClick={() => setStatusFilter(st)}
            >
              {st}
            </button>
          ))}
        </div>

        {loading && orgs.length === 0 ? (
          <LoadingState label="Loading organizations..." />
        ) : orgs.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No organizations found"
            description="Adjust your search query or status filter."
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Owner</th>
                  <th>Status</th>
                  <th>Branches / Staff</th>
                  <th>GymRank</th>
                  <th>Flags</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {orgs.map((org) => {
                  const enabledFlags = Object.entries(org.featureFlags)
                    .filter(([, v]) => v)
                    .map(([k]) => k);
                  return (
                    <tr key={org.id}>
                      <td>
                        <strong>{org.name}</strong>
                        <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>
                          <code>{org.slug}</code> · {org.currencyCode} · {org.defaultTimezone}
                        </div>
                      </td>
                      <td>{org.ownerDisplayName}</td>
                      <td>
                        <StatusChip
                          tone={
                            org.status === 'active'
                              ? 'success'
                              : org.status === 'suspended'
                                ? 'warning'
                                : 'neutral'
                          }
                          label={org.status}
                        />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {org.branchCount} branch · {org.staffCount} staff
                      </td>
                      <td>
                        <div className="actions-row" style={{ gap: 4 }}>
                          {org.gymrankDisqualified ? (
                            <StatusChip tone="danger" label="Disqualified" />
                          ) : org.gymrankVerified ? (
                            <StatusChip tone="success" icon={BadgeCheck} label="Verified" />
                          ) : (
                            <StatusChip
                              tone={org.gymrankOptIn ? 'info' : 'neutral'}
                              label={org.gymrankOptIn ? 'Opted In' : 'Hidden'}
                            />
                          )}
                        </div>
                      </td>
                      <td>
                        {enabledFlags.length === 0 ? (
                          <span style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>Default</span>
                        ) : (
                          <div className="actions-row" style={{ gap: 4 }}>
                            {enabledFlags.map((flag) => (
                              <code key={flag} style={{ fontSize: '0.72rem' }}>
                                {flag}
                              </code>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="actions-row" style={{ gap: 6 }}>
                          {org.status === 'active' ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openStatusModal(org, 'suspended')}
                            >
                              <PauseCircle size={13} aria-hidden="true" />
                              <span>Suspend</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openStatusModal(org, 'active')}
                            >
                              <PlayCircle size={13} aria-hidden="true" />
                              <span>Reactivate</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openFlagsModal(org)}
                          >
                            <Flag size={13} aria-hidden="true" />
                            <span>Flags</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openGymRankModal(org)}
                          >
                            <Trophy size={13} aria-hidden="true" />
                            <span>GymRank</span>
                          </button>
                          <Link
                            to={`/admin/inspect?orgId=${encodeURIComponent(org.id)}`}
                            className="btn btn-secondary btn-sm"
                          >
                            <ShieldAlert size={13} aria-hidden="true" />
                            <span>Inspect</span>
                          </Link>
                          {org.status !== 'active' && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => openDeleteModal(org)}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Status Modal */}
      {statusModalOrg && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Change organization status">
          <form className="modal-card form-grid" onSubmit={handleStatusSubmit}>
            <h2 style={{ margin: 0, fontSize: '1.12rem' }}>
              Change Status: {statusModalOrg.name}
            </h2>
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--slate-600)' }}>
              Data is never deleted. This transition writes an immutable platform audit record.
            </p>
            <div className="field">
              <label htmlFor="st-select">Target Status</label>
              <select
                id="st-select"
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value as RecordStatus)}
              >
                <option value="active">active</option>
                <option value="suspended">suspended</option>
                <option value="archived">archived</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="st-reason">Audit Reason (min 10 characters)</label>
              <textarea
                id="st-reason"
                required
                minLength={10}
                placeholder="e.g., Ticket #SUP-204: owner requested temporary pause"
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
              />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setStatusModalOrg(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={`btn btn-sm ${nextStatus === 'suspended' ? 'btn-danger' : 'btn-primary'}`}
                disabled={submittingStatus}
              >
                {submittingStatus ? 'Saving...' : `Set ${nextStatus}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Feature Flags Modal */}
      {flagsModalOrg && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Manage feature flags">
          <form className="modal-card form-grid" onSubmit={handleFlagsSubmit}>
            <h2 style={{ margin: 0, fontSize: '1.12rem' }}>
              Feature Flags: {flagsModalOrg.name}
            </h2>
            <div style={{ display: 'grid', gap: 8 }}>
              {Object.entries(draftFlags).map(([flag, enabled]) => (
                <label
                  key={flag}
                  className="checkbox-item"
                  style={{
                    justifyContent: 'space-between',
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--border)',
                  }}
                >
                  <code>{flag}</code>
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) =>
                      setDraftFlags((prev) => ({ ...prev, [flag]: e.target.checked }))
                    }
                  />
                </label>
              ))}
            </div>
            <div className="actions-row">
              <input
                placeholder="Add custom flag key..."
                value={newFlagKey}
                onChange={(e) => setNewFlagKey(e.target.value)}
                style={{
                  flex: 1,
                  minHeight: 38,
                  padding: '0 10px',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 8,
                  fontFamily: 'inherit',
                  fontSize: '0.86rem',
                }}
              />
              <button type="button" className="btn btn-secondary btn-sm" onClick={addCustomFlag}>
                Add
              </button>
            </div>
            <div className="field">
              <label htmlFor="fl-reason">Audit Reason (min 10 characters)</label>
              <textarea
                id="fl-reason"
                required
                minLength={10}
                placeholder="e.g., Pilot cohort enrollment per owner approval"
                value={flagsReason}
                onChange={(e) => setFlagsReason(e.target.value)}
              />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setFlagsModalOrg(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={submittingFlags}>
                {submittingFlags ? 'Saving...' : 'Save Flags'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* GymRank Verification Modal */}
      {gymRankModalOrg && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Manage GymRank status">
          <form className="modal-card form-grid" onSubmit={handleGymRankSubmit}>
            <h2 style={{ margin: 0, fontSize: '1.12rem' }}>
              GymRank Control: {gymRankModalOrg.name}
            </h2>
            <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--slate-600)' }}>
              Control verified badge and disqualification status for platform-wide competition.
            </p>
            <label
              className="checkbox-item"
              style={{
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--border)',
              }}
            >
              <span>Verified Gym Badge</span>
              <input
                type="checkbox"
                checked={draftVerified}
                onChange={(e) => setDraftVerified(e.target.checked)}
              />
            </label>
            <label
              className="checkbox-item"
              style={{
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--border)',
              }}
            >
              <span>Disqualified from Leaderboard</span>
              <input
                type="checkbox"
                checked={draftDisqualified}
                onChange={(e) => setDraftDisqualified(e.target.checked)}
              />
            </label>
            <div className="field">
              <label htmlFor="gr-reason">Audit Reason (min 10 characters)</label>
              <textarea
                id="gr-reason"
                required
                minLength={10}
                placeholder="e.g., Business registration verified by platform ops team"
                value={gymRankReason}
                onChange={(e) => setGymRankReason(e.target.value)}
              />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setGymRankModalOrg(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={submittingGymRank}>
                {submittingGymRank ? 'Saving...' : 'Save GymRank Status'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Permanent Organization Delete Modal (Super Admin Authority) */}
      {deleteModalOrg && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Permanently delete organization">
          <form className="modal-card form-grid" onSubmit={(e) => void handlePermanentDelete(e)}>
            <h2 style={{ margin: 0, fontSize: '1.12rem', color: 'var(--status-danger-ink)' }}>
              Permanently Delete: {deleteModalOrg.name}
            </h2>
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--slate-600)' }}>
              This permanently removes <strong>{deleteModalOrg.name}</strong> (<code>{deleteModalOrg.slug}</code>) and all its branches, members, attendance, payments, files, and subscription history from PostgreSQL. An immutable platform audit event is preserved. This cannot be undone.
            </p>
            <div className="field">
              <label htmlFor="del-reason">Audit Reason (min 10 characters)</label>
              <textarea
                id="del-reason"
                required
                minLength={10}
                placeholder="e.g., Archived test organization cleanup requested by platform owner"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="del-confirm">
                Type <code>DELETE</code> to confirm
              </label>
              <input
                id="del-confirm"
                required
                placeholder="DELETE"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
              />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={submittingDelete}
                onClick={() => setDeleteModalOrg(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-danger btn-sm"
                disabled={
                  submittingDelete ||
                  deleteSecondsLeft > 0 ||
                  deleteConfirmText !== 'DELETE' ||
                  deleteReason.trim().length < 10
                }
              >
                {submittingDelete
                  ? 'Deleting...'
                  : deleteSecondsLeft > 0
                    ? `Wait ${deleteSecondsLeft}s…`
                    : 'Delete Organization Permanently'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
