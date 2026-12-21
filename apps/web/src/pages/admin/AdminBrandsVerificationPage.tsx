import type {
  BrandAffiliationDto,
  BrandDto,
  VerificationApplicationDto,
  VerificationBadgeType,
  VerificationStatus,
} from '@gympulse/shared';
import { BadgeCheck, Building2, Plus, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

function verTone(status: string): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  if (status === 'verified') return 'success';
  if (status === 'pending_review') return 'warning';
  if (status === 'info_required') return 'info';
  if (status === 'rejected' || status === 'suspended' || status === 'revoked') return 'danger';
  return 'neutral';
}

export function AdminBrandsVerificationPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'verifications' | 'brands'>('verifications');
  const [apps, setApps] = useState<VerificationApplicationDto[]>([]);
  const [brands, setBrands] = useState<BrandDto[]>([]);
  const [affiliations, setAffiliations] = useState<BrandAffiliationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Create Brand form
  const [brandName, setBrandName] = useState('');
  const [brandScope, setBrandScope] = useState<BrandDto['brandScope']>('national');
  const [brandWebsite, setBrandWebsite] = useState('');
  const [brandVerified, setBrandVerified] = useState(true);
  const [confirmBrand, setConfirmBrand] = useState(false);

  // Decide verification modal
  const [activeApp, setActiveApp] = useState<VerificationApplicationDto | null>(null);
  const [decisionStatus, setDecisionStatus] = useState<Exclude<VerificationStatus, 'unverified' | 'pending_review'>>('verified');
  const [decisionBadge, setDecisionBadge] = useState<VerificationBadgeType>('verified_independent_gym');
  const [decisionNotes, setDecisionNotes] = useState('');
  const [decisionReason, setDecisionReason] = useState('');

  // Review affiliation modal
  const [activeAff, setActiveAff] = useState<BrandAffiliationDto | null>(null);
  const [affStatus, setAffStatus] = useState<'verified' | 'rejected' | 'revoked'>('verified');
  const [affReason, setAffReason] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [vRes, bRes, aRes] = await Promise.all([
        apiRequest<{ data: VerificationApplicationDto[] }>('/admin/verifications'),
        apiRequest<{ data: BrandDto[] }>('/admin/brands'),
        apiRequest<{ data: BrandAffiliationDto[] }>('/admin/brand-affiliations'),
      ]);
      setApps(vRes.data);
      setBrands(bRes.data);
      setAffiliations(aRes.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load verification & brand queue');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateBrand = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/brands', {
        method: 'POST',
        body: JSON.stringify({
          name: brandName.trim(),
          brandScope,
          websiteUrl: brandWebsite.trim() || null,
          isVerifiedBrand: brandVerified,
          status: 'active',
        }),
      });
      showToast(`Brand "${brandName}" created.`, 'success');
      setBrandName('');
      setBrandWebsite('');
      setConfirmBrand(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to create brand');
      setConfirmBrand(false);
    } finally {
      setBusy(false);
    }
  };

  const handleDecideVerification = async () => {
    if (!activeApp) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/verifications/${activeApp.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          status: decisionStatus,
          badgeType: decisionStatus === 'verified' ? decisionBadge : undefined,
          verifyAffiliation: true,
          reviewerNotes: decisionNotes.trim() || null,
          reason: decisionReason.trim(),
        }),
      });
      showToast(`Verification updated to ${decisionStatus}.`, 'success');
      setActiveApp(null);
      setDecisionReason('');
      setDecisionNotes('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Decision failed');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewAffiliation = async () => {
    if (!activeAff) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/brand-affiliations/${activeAff.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: affStatus, reason: affReason.trim() }),
      });
      showToast(`Brand affiliation marked ${affStatus}.`, 'success');
      setActiveAff(null);
      setAffReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update affiliation');
    } finally {
      setBusy(false);
    }
  };

  if (loading && apps.length === 0 && brands.length === 0) {
    return <LoadingState label="Loading Brands & Verification Console..." />;
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Brands & GYMPULSE Verified</h1>
          <p className="page-subtitle">
            Review business verification applications, prevent brand impersonation, and manage brand affiliations separately from tenant ownership.
          </p>
        </div>
        <StatusChip tone="info" icon={ShieldCheck} label="Super Admin Review" />
      </div>

      <div className="quick-actions" style={{ marginBottom: 18 }}>
        <button type="button" className={`quick-action-btn ${tab === 'verifications' ? 'quick-action-btn-primary' : ''}`} onClick={() => setTab('verifications')}>
          <BadgeCheck size={15} aria-hidden="true" />
          <span>Verification Queue ({apps.filter((a) => a.status === 'pending_review').length} pending)</span>
        </button>
        <button type="button" className={`quick-action-btn ${tab === 'brands' ? 'quick-action-btn-primary' : ''}`} onClick={() => setTab('brands')}>
          <Building2 size={15} aria-hidden="true" />
          <span>Brands & Affiliations ({brands.length})</span>
        </button>
      </div>

      <ErrorBanner message={error} />

      {tab === 'verifications' && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Verification Applications</h2>
          {apps.length === 0 ? (
            <EmptyState icon={BadgeCheck} title="No verification applications" description="Gym owners can submit verification applications from Studio → Gym Profile." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Gym</th>
                    <th>Ownership / Brand</th>
                    <th>Requested Badge</th>
                    <th>Evidence</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {apps.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.organizationName ?? a.organizationId.slice(0, 8)}</strong>
                        <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>{a.businessLegalName}</div>
                      </td>
                      <td style={{ fontSize: '0.82rem' }}>
                        {a.claimedOwnershipType} · {a.claimedAffiliationType}
                        {a.claimedBrandName && <div>Brand: <strong>{a.claimedBrandName}</strong></div>}
                      </td>
                      <td><code>{a.requestedBadgeType}</code></td>
                      <td style={{ fontSize: '0.8rem', color: 'var(--slate-600)' }}>
                        {a.evidenceSummary}
                        {a.evidenceFileIds.length > 0 && <div>({a.evidenceFileIds.length} private file(s))</div>}
                      </td>
                      <td><StatusChip tone={verTone(a.status)} label={a.status} /></td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActiveApp(a);
                            setDecisionStatus('verified');
                            setDecisionBadge(a.requestedBadgeType);
                            setDecisionNotes(a.reviewerNotes ?? '');
                            setDecisionReason('');
                          }}
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'brands' && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <form
            className="card"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              setConfirmBrand(true);
            }}
          >
            <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Plus size={16} aria-hidden="true" /> Register Brand
            </h2>
            <div className="field">
              <label htmlFor="br-name">Brand Name</label>
              <input id="br-name" value={brandName} onChange={(e) => setBrandName(e.target.value)} required minLength={2} />
            </div>
            <div className="form-grid" style={{ marginTop: 10 }}>
              <div className="field">
                <label htmlFor="br-scope">Scope</label>
                <select id="br-scope" value={brandScope} onChange={(e) => setBrandScope(e.target.value as BrandDto['brandScope'])}>
                  <option value="independent">Independent</option>
                  <option value="local">Local</option>
                  <option value="national">National</option>
                  <option value="international">International</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="br-web">Website URL (optional)</label>
                <input id="br-web" value={brandWebsite} onChange={(e) => setBrandWebsite(e.target.value)} placeholder="https://..." />
              </div>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.86rem' }}>
              <input type="checkbox" checked={brandVerified} onChange={(e) => setBrandVerified(e.target.checked)} />
              <span>Mark as established/verified brand (claims require review)</span>
            </label>
            <div style={{ marginTop: 12 }}>
              <button type="submit" className="btn btn-primary" disabled={busy}>Create Brand</button>
            </div>

            <div style={{ marginTop: 18, display: 'grid', gap: 8 }}>
              {brands.map((b) => (
                <div key={b.id} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--slate-200)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong>{b.name}</strong> <span style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>({b.brandScope})</span>
                  </div>
                  <StatusChip tone={b.isVerifiedBrand ? 'success' : 'neutral'} label={b.isVerifiedBrand ? 'Verified Brand' : 'Unverified'} />
                </div>
              ))}
            </div>
          </form>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Brand Affiliation Claims ({affiliations.length})</h2>
            {affiliations.length === 0 ? (
              <EmptyState icon={Building2} title="No affiliation claims" description="Organization brand claims appear here for review." />
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                {affiliations.map((aff) => (
                  <div key={aff.id} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--slate-200)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <strong>{aff.organizationName ?? aff.organizationId.slice(0, 8)}</strong> → <strong>{aff.brandName}</strong>
                        <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>{aff.affiliationType}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <StatusChip tone={verTone(aff.status)} label={aff.status} />
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActiveAff(aff);
                            setAffStatus('verified');
                            setAffReason('');
                          }}
                        >
                          Decide
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmBrand}
        title="Register brand?"
        description={`Create brand "${brandName}" (${brandScope}). Verified brands require Super Admin review before any gym can display verified affiliation.`}
        confirmLabel="Create Brand"
        busy={busy}
        onConfirm={() => void handleCreateBrand()}
        onCancel={() => setConfirmBrand(false)}
      />

      {activeApp && (
        <div className="modal-backdrop" onClick={() => setActiveApp(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
            <h3 style={{ marginTop: 0 }}>Review Verification: {activeApp.organizationName}</h3>
            <div className="field">
              <label htmlFor="dec-status">Decision</label>
              <select id="dec-status" value={decisionStatus} onChange={(e) => setDecisionStatus(e.target.value as typeof decisionStatus)}>
                <option value="verified">Approve (Verified)</option>
                <option value="info_required">Additional Info Required</option>
                <option value="rejected">Reject</option>
                <option value="suspended">Suspend Badge</option>
                <option value="revoked">Revoke Badge</option>
              </select>
            </div>
            {decisionStatus === 'verified' && (
              <div className="field" style={{ marginTop: 10 }}>
                <label htmlFor="dec-badge">Badge Type</label>
                <select id="dec-badge" value={decisionBadge} onChange={(e) => setDecisionBadge(e.target.value as VerificationBadgeType)}>
                  <option value="verified_independent_gym">Verified Independent Gym</option>
                  <option value="verified_branded_gym">Verified Branded Gym</option>
                  <option value="verified_franchise_location">Verified Franchise Location</option>
                  <option value="verified_corporate_location">Verified Corporate Location</option>
                </select>
              </div>
            )}
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="dec-notes">Internal Review Notes (optional)</label>
              <textarea id="dec-notes" rows={2} value={decisionNotes} onChange={(e) => setDecisionNotes(e.target.value)} />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="dec-reason">Audit Decision Reason (min 10 chars)</label>
              <input id="dec-reason" value={decisionReason} onChange={(e) => setDecisionReason(e.target.value)} minLength={10} placeholder="e.g. Verified business permit and franchise authorization" />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setActiveApp(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={busy || decisionReason.trim().length < 10} onClick={() => void handleDecideVerification()}>
                Submit Decision
              </button>
            </div>
          </div>
        </div>
      )}

      {activeAff && (
        <div className="modal-backdrop" onClick={() => setActiveAff(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <h3 style={{ marginTop: 0 }}>Review Brand Affiliation</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              <strong>{activeAff.organizationName}</strong> claiming <strong>{activeAff.brandName}</strong> ({activeAff.affiliationType}).
            </p>
            <div className="field">
              <label htmlFor="aff-status">Status</label>
              <select id="aff-status" value={affStatus} onChange={(e) => setAffStatus(e.target.value as typeof affStatus)}>
                <option value="verified">Verify Affiliation</option>
                <option value="rejected">Reject Claim</option>
                <option value="revoked">Revoke Affiliation</option>
              </select>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="aff-reason">Audit Reason (min 10 chars)</label>
              <input id="aff-reason" value={affReason} onChange={(e) => setAffReason(e.target.value)} minLength={10} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setActiveAff(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={busy || affReason.trim().length < 10} onClick={() => void handleReviewAffiliation()}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
