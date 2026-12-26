import {
  formatCentavos,
  type OrganizationRelationshipDto,
  type ParentChildAggregateReportDto,
  type RelationshipType,
  type ReportingScope,
} from '@gympulse/shared';
import {
  BarChart3,
  CheckCircle2,
  GitMerge,
  Link2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { UpgradeGateCard } from '../components/UpgradeGateCard';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

const SCOPE_LABELS: Array<[ReportingScope, string]> = [
  ['attendance_aggregate', 'Attendance Aggregates'],
  ['member_counts', 'Active Member Count'],
  ['finance_summary', 'Financial Summary (no individual txns)'],
  ['kpis', 'Approved KPIs'],
];

export function RelationshipsPage() {
  const { auth } = useAuth();
  const { showToast } = useToast();
  const [relationships, setRelationships] = useState<OrganizationRelationshipDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [report, setReport] = useState<ParentChildAggregateReportDto | null>(null);

  const [childOrgSlug, setChildOrgSlug] = useState('');
  const [relationshipType, setRelationshipType] = useState<RelationshipType>('franchise');
  const [notes, setNotes] = useState('');

  const [confirmProposeOpen, setConfirmProposeOpen] = useState(false);
  const [approveTarget, setApproveTarget] = useState<OrganizationRelationshipDto | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<OrganizationRelationshipDto | null>(null);
  const [permTarget, setPermTarget] = useState<OrganizationRelationshipDto | null>(null);
  const [draftScopes, setDraftScopes] = useState<ReportingScope[]>([]);
  const [busy, setBusy] = useState(false);

  const isOwner = auth?.role === 'owner';
  const hasBrandGovernance =
    !auth?.subscription || Boolean(auth.subscription.entitlements.brand_governance);

  const load = useCallback(async () => {
    if (!hasBrandGovernance) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ data: OrganizationRelationshipDto[] }>('/relationships');
      setRelationships(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load relationships');
    } finally {
      setLoading(false);
    }
  }, [hasBrandGovernance]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!hasBrandGovernance) {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <GitMerge size={23} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
              <span>Brand & Franchise Governance</span>
            </h1>
            <p className="page-subtitle">
              Manage parent/franchise relationships and scoped aggregate-only reporting agreements.
            </p>
          </div>
        </div>
        <UpgradeGateCard
          requiredPlan="enterprise"
          currentPlanName={auth?.subscription?.planName}
          title="Franchise & Brand Governance"
          description="Connect independent franchise organizations, corporate-owned networks, and brand-level aggregate reporting with Enterprise."
          features={[
            'Explicit parent / franchisee relationship requests & approvals',
            'Scoped, revocable aggregate-only KPI sharing (zero member PII)',
            'Multi-brand organizational governance & cross-branch memberships',
            'Unlimited audit log retention, API access & priority support',
          ]}
        />
      </div>
    );
  }

  const requestPropose = (e: FormEvent) => {
    e.preventDefault();
    setConfirmProposeOpen(true);
  };

  const executePropose = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/relationships', {
        method: 'POST',
        body: JSON.stringify({
          childOrgSlug: childOrgSlug.trim().toLowerCase(),
          relationshipType,
          notes: notes.trim() || null,
        }),
      });
      showToast('Relationship request sent (pending child org approval)', 'success');
      setChildOrgSlug('');
      setNotes('');
      setConfirmProposeOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to send request');
      setConfirmProposeOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const executeApprove = async () => {
    if (!approveTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/relationships/${approveTarget.id}/approve`, { method: 'POST' });
      showToast('Relationship approved with aggregate-only defaults', 'success');
      setApproveTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to approve relationship');
      setApproveTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const executeRevoke = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/relationships/${revokeTarget.id}/revoke`, { method: 'POST' });
      showToast('Relationship & reporting permission revoked immediately', 'info');
      setRevokeTarget(null);
      setReport(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to revoke relationship');
      setRevokeTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const openPermissions = (rel: OrganizationRelationshipDto) => {
    setPermTarget(rel);
    setDraftScopes(rel.allowedScopes ?? []);
  };

  const savePermissions = async (e: FormEvent) => {
    e.preventDefault();
    if (!permTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/relationships/${permTarget.id}/reporting-permission`, {
        method: 'PATCH',
        body: JSON.stringify({
          allowedScopes: draftScopes,
          status: draftScopes.length > 0 ? 'active' : 'revoked',
        }),
      });
      showToast('Reporting permissions updated', 'success');
      setPermTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update permissions');
    } finally {
      setBusy(false);
    }
  };

  const viewReport = async (rel: OrganizationRelationshipDto) => {
    setError('');
    setReport(null);
    try {
      const res = await apiRequest<{ data: ParentChildAggregateReportDto }>(
        `/relationships/${rel.id}/report`,
      );
      setReport(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to fetch aggregate report');
    }
  };

  if (loading && relationships.length === 0) return <LoadingState label="Loading relationships..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <GitMerge size={23} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>Franchise & Scoped Reporting</span>
          </h1>
          <p className="page-subtitle">
            Explicit, revocable, summary-only reporting between independent businesses. Each business stays completely separate and no personal member details are shared.
          </p>
        </div>
        <StatusChip tone="info" icon={ShieldCheck} label="Consent Required" />
      </div>

      <ErrorBanner message={error} />

      {isOwner && (
        <form className="card form-grid" onSubmit={requestPropose}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Link2 size={17} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <h2 style={{ margin: 0, fontSize: '1.04rem' }}>Request Organization Relationship</h2>
          </div>
          <div className="grid-3">
            <div className="field">
              <label htmlFor="rel-slug">Partner Organization Slug</label>
              <input
                id="rel-slug"
                required
                placeholder="e.g., partner-gym-abc123"
                value={childOrgSlug}
                onChange={(e) => setChildOrgSlug(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="rel-type">Relationship Type</label>
              <select
                id="rel-type"
                value={relationshipType}
                onChange={(e) => setRelationshipType(e.target.value as RelationshipType)}
              >
                <option value="franchise">Franchise</option>
                <option value="independent_franchise">Independent Franchise</option>
                <option value="brand_affiliation">Brand Affiliation</option>
                <option value="company_owned">Company-Owned</option>
                <option value="management">Management Relationship</option>
                <option value="reporting">Authorized Reporting Only</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="rel-notes">Notes (optional)</label>
              <input
                id="rel-notes"
                placeholder="Purpose of reporting request"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
          <div>
            <button type="submit" className="btn btn-primary btn-sm">
              Send Relationship Request
            </button>
          </div>
        </form>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Active & Pending Relationships</h2>
        {relationships.length === 0 ? (
          <EmptyState
            icon={GitMerge}
            title="No relationships yet"
            description="Independent organizations remain completely isolated unless explicitly linked and approved."
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Partner</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Shared Scopes</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {relationships.map((rel) => (
                  <tr key={rel.id}>
                    <td>
                      <StatusChip
                        tone={rel.direction === 'parent' ? 'info' : 'neutral'}
                        label={rel.direction === 'parent' ? 'Parent' : 'Child'}
                      />
                    </td>
                    <td>
                      <strong>{rel.direction === 'parent' ? rel.childOrgName : rel.parentOrgName}</strong>
                      <div style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>
                        <code>{rel.direction === 'parent' ? rel.childOrgSlug : rel.parentOrgSlug}</code>
                      </div>
                    </td>
                    <td style={{ textTransform: 'capitalize' }}>
                      {rel.relationshipType.replace(/_/g, ' ')}
                    </td>
                    <td>
                      <StatusChip
                        tone={
                          rel.status === 'active'
                            ? 'success'
                            : rel.status === 'pending'
                              ? 'warning'
                              : 'danger'
                        }
                        label={rel.status}
                      />
                    </td>
                    <td style={{ fontSize: '0.78rem' }}>
                      {rel.permissionStatus === 'active' && rel.allowedScopes.length > 0
                        ? rel.allowedScopes.join(', ')
                        : 'None'}
                    </td>
                    <td>
                      <div className="actions-row" style={{ gap: 6 }}>
                        {isOwner && rel.direction === 'child' && rel.status === 'pending' && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => setApproveTarget(rel)}
                          >
                            <CheckCircle2 size={13} aria-hidden="true" />
                            <span>Approve</span>
                          </button>
                        )}
                        {isOwner && rel.direction === 'child' && rel.status === 'active' && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openPermissions(rel)}
                          >
                            Scopes
                          </button>
                        )}
                        {isOwner && rel.direction === 'parent' && rel.status === 'active' && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => void viewReport(rel)}
                          >
                            <BarChart3 size={13} aria-hidden="true" />
                            <span>View Report</span>
                          </button>
                        )}
                        {isOwner && rel.status !== 'revoked' && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setRevokeTarget(rel)}
                          >
                            <XCircle size={13} aria-hidden="true" />
                            <span>Revoke</span>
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

      {report && (
        <div className="card" style={{ borderLeft: '4px solid var(--primary-700)' }}>
          <div className="page-header" style={{ marginBottom: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.08rem' }}>
                Authorized Aggregate Report: {report.childOrgName}
              </h2>
              <p className="page-subtitle">
                {report.fromDate} → {report.toDate} · Scopes: {report.allowedScopes.join(', ')}
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReport(null)}>
              Close
            </button>
          </div>
          <div className="grid-4">
            <div className="stat-card">
              <div className="stat-label">Active Members</div>
              <div className="stat-value">{report.activeMembers ?? 'Restricted'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Unique Visitors</div>
              <div className="stat-value">{report.uniqueVisitors ?? 'Restricted'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Valid Visits</div>
              <div className="stat-value">{report.validVisits ?? 'Restricted'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Net Revenue</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>
                {report.netRevenueCentavos !== null
                  ? formatCentavos(report.netRevenueCentavos, report.currencyCode)
                  : 'Restricted'}
              </div>
            </div>
          </div>
          <p style={{ margin: '10px 0 0', fontSize: '0.78rem', color: 'var(--slate-500)' }}>
            This read was logged in immutable audit history. Individual member profiles, phone numbers, and transaction rows are never exposed.
          </p>
        </div>
      )}

      {permTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Manage reporting permissions">
          <form className="modal-card form-grid" onSubmit={savePermissions}>
            <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
              Reporting Scopes for {permTarget.parentOrgName}
            </h2>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              Choose which aggregate metrics this parent organization may view. Unchecking all revokes sharing immediately.
            </p>
            {SCOPE_LABELS.map(([key, label]) => (
              <label
                key={key}
                className="checkbox-item"
                style={{
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                }}
              >
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={draftScopes.includes(key)}
                  onChange={() =>
                    setDraftScopes((prev) =>
                      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key],
                    )
                  }
                />
              </label>
            ))}
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPermTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                Save Scopes
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmProposeOpen}
        title="Send Relationship Request?"
        description={`Send a "${relationshipType.replace(/_/g, ' ')}" request to "${childOrgSlug.trim()}"? They must explicitly approve before any aggregate reporting is enabled.`}
        confirmLabel="Send Request"
        busy={busy}
        onConfirm={() => void executePropose()}
        onCancel={() => setConfirmProposeOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(approveTarget)}
        title="Approve Organization Relationship?"
        description={`Approve relationship with "${approveTarget?.parentOrgName ?? ''}"? Initial sharing defaults to aggregate attendance and member counts only (no finances, no PII).`}
        confirmLabel="Approve"
        busy={busy}
        onConfirm={() => void executeApprove()}
        onCancel={() => setApproveTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Relationship & Sharing?"
        description={`Immediately revoke access for "${revokeTarget?.direction === 'parent' ? revokeTarget?.childOrgName : revokeTarget?.parentOrgName}"? No gym records will be deleted.`}
        confirmLabel="Revoke Access"
        danger
        busy={busy}
        onConfirm={() => void executeRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
