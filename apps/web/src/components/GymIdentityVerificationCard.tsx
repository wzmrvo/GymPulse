import type {
  BrandAffiliationDto,
  BrandDto,
  OrganizationDto,
  OwnershipType,
  VerificationApplicationDto,
  VerificationBadgeType,
} from '@gympulse/shared';
import { BadgeCheck, Building2, ExternalLink, Globe, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ErrorBanner, StatusChip } from './StateViews';
import { useToast } from './Toast';
import { ApiClientError, apiRequest } from '../lib/api';

const BADGE_LABELS: Record<string, string> = {
  verified_independent_gym: 'Verified Independent Gym',
  verified_branded_gym: 'Verified Branded Gym',
  verified_franchise_location: 'Verified Franchise Location',
  verified_corporate_location: 'Verified Corporate Location',
};

export function GymIdentityVerificationCard({
  org,
  isOwner,
  onUpdated,
}: {
  org: OrganizationDto;
  isOwner: boolean;
  onUpdated: (next: OrganizationDto) => void;
}) {
  const { showToast } = useToast();
  const [ownershipType, setOwnershipType] = useState<OwnershipType>(org.ownershipType ?? 'locally_owned');
  const [publicEnabled, setPublicEnabled] = useState(Boolean(org.publicProfileEnabled));
  const [description, setDescription] = useState(org.profile?.description ?? '');
  const [category, setCategory] = useState(org.profile?.category ?? '');
  const [operatingHours, setOperatingHours] = useState(org.profile?.operatingHours ?? '');
  const [showPublicPlans, setShowPublicPlans] = useState(Boolean(org.profile?.showPublicPlans));

  const [brands, setBrands] = useState<BrandDto[]>([]);
  const [affiliation, setAffiliation] = useState<BrandAffiliationDto | null>(null);
  const [selectedBrandId, setSelectedBrandId] = useState('');
  const [newBrandName, setNewBrandName] = useState('');
  const [affiliationType, setAffiliationType] = useState<BrandAffiliationDto['affiliationType']>('independent');

  const [verStatus, setVerStatus] = useState(org.verificationStatus ?? 'unverified');
  const [verBadge, setVerBadge] = useState<VerificationBadgeType | null>(org.verificationBadgeType ?? null);
  const [verApps, setVerApps] = useState<VerificationApplicationDto[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [legalName, setLegalName] = useState(org.name);
  const [legalAddress, setLegalAddress] = useState(org.addressText ?? '');
  const [evidenceSummary, setEvidenceSummary] = useState('');
  const [requestedBadge, setRequestedBadge] = useState<VerificationBadgeType>('verified_independent_gym');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadMeta = useCallback(async () => {
    try {
      const [bRes, affRes, vRes] = await Promise.all([
        apiRequest<{ data: BrandDto[] }>('/verification/brands'),
        apiRequest<{ data: BrandAffiliationDto | null }>('/organization/brand-affiliation'),
        apiRequest<{
          data: {
            verificationStatus: typeof verStatus;
            verificationBadgeType: VerificationBadgeType | null;
            applications: VerificationApplicationDto[];
          };
        }>('/verification/status'),
      ]);
      setBrands(bRes.data);
      setAffiliation(affRes.data);
      if (affRes.data) {
        setSelectedBrandId(affRes.data.brandId);
        setAffiliationType(affRes.data.affiliationType);
      }
      setVerStatus(vRes.data.verificationStatus);
      setVerBadge(vRes.data.verificationBadgeType);
      setVerApps(vRes.data.applications);
    } catch {
      // Non-fatal metadata load
    }
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const handleSavePublicProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ data: OrganizationDto }>('/organization/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          ownershipType,
          publicProfileEnabled: publicEnabled,
          profile: {
            description: description.trim() || null,
            category: category.trim() || null,
            operatingHours: operatingHours.trim() || null,
            showPublicPlans,
          },
        }),
      });
      onUpdated(res.data);
      showToast('Public GYMPULSE Profile & ownership saved.', 'success');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save public profile');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimBrand = async (e: FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest('/organization/brand-affiliation', {
        method: 'POST',
        body: JSON.stringify({
          brandId: selectedBrandId || undefined,
          newBrandName: !selectedBrandId ? newBrandName.trim() : undefined,
          affiliationType,
        }),
      });
      showToast('Brand affiliation updated.', 'success');
      setNewBrandName('');
      await loadMeta();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save brand affiliation');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitVerification = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/verification/applications', {
        method: 'POST',
        body: JSON.stringify({
          claimedOwnershipType: ownershipType,
          claimedBrandId: selectedBrandId || null,
          claimedAffiliationType: affiliationType,
          requestedBadgeType: requestedBadge,
          businessLegalName: legalName.trim(),
          businessAddress: legalAddress.trim(),
          evidenceSummary: evidenceSummary.trim(),
        }),
      });
      showToast('Verification application submitted for Super Admin review.', 'success');
      setModalOpen(false);
      setEvidenceSummary('');
      await loadMeta();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Submission failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 18, marginTop: 20 }}>
      <ErrorBanner message={error} />

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <form className="card" onSubmit={(e) => void handleSavePublicProfile(e)}>
          <div className="page-header" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Globe size={16} aria-hidden="true" /> Public GYMPULSE Profile & Ownership
            </h2>
            <Link to="/gyms" style={{ fontSize: '0.8rem', fontWeight: 600 }}>Directory →</Link>
          </div>
          <div className="field">
            <label htmlFor="own-type">Business Ownership Structure</label>
            <select id="own-type" value={ownershipType} disabled={!isOwner} onChange={(e) => setOwnershipType(e.target.value as OwnershipType)}>
              <option value="locally_owned">Locally Owned Operator</option>
              <option value="company_owned">Company-Owned Operator</option>
            </select>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.88rem' }}>
            <input type="checkbox" checked={publicEnabled} disabled={!isOwner} onChange={(e) => setPublicEnabled(e.target.checked)} />
            <span>Enable public profile page</span>
          </label>
          {publicEnabled && (
            <div style={{ marginTop: 6 }}>
              <Link to={`/gyms/${encodeURIComponent(org.slug)}`} target="_blank" style={{ fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ExternalLink size={13} aria-hidden="true" /> View public page (/gyms/{org.slug})
              </Link>
            </div>
          )}
          <div className="form-grid" style={{ marginTop: 10 }}>
            <div className="field">
              <label htmlFor="pub-cat">Category</label>
              <input id="pub-cat" value={category} disabled={!isOwner} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Strength & Conditioning" />
            </div>
            <div className="field">
              <label htmlFor="pub-hrs">Operating Hours</label>
              <input id="pub-hrs" value={operatingHours} disabled={!isOwner} onChange={(e) => setOperatingHours(e.target.value)} placeholder="e.g. Mon–Sun 6am–10pm" />
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="pub-desc">Public Description</label>
            <textarea id="pub-desc" rows={3} value={description} disabled={!isOwner} onChange={(e) => setDescription(e.target.value)} placeholder="Describe your gym facilities and community..." />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.86rem' }}>
            <input type="checkbox" checked={showPublicPlans} disabled={!isOwner} onChange={(e) => setShowPublicPlans(e.target.checked)} />
            <span>Show active membership plans publicly</span>
          </label>
          {isOwner && (
            <div style={{ marginTop: 12 }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Save Public Profile</button>
            </div>
          )}
        </form>

        <div style={{ display: 'grid', gap: 18 }}>
          <form className="card" onSubmit={(e) => void handleClaimBrand(e)}>
            <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Building2 size={16} aria-hidden="true" /> Brand Identity & Affiliation
            </h2>
            {affiliation && (
              <div style={{ marginBottom: 10, fontSize: '0.84rem' }}>
                Current: <strong>{affiliation.brandName}</strong> ({affiliation.affiliationType}) ·{' '}
                <StatusChip tone={affiliation.status === 'verified' ? 'success' : affiliation.status === 'pending_review' ? 'warning' : 'neutral'} label={affiliation.status} />
              </div>
            )}
            <div className="field">
              <label htmlFor="br-sel">Existing Brand (or leave blank to create independent brand)</label>
              <select id="br-sel" value={selectedBrandId} disabled={!isOwner} onChange={(e) => setSelectedBrandId(e.target.value)}>
                <option value="">— New Independent / Local Brand —</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.brandScope}{b.isVerifiedBrand ? ' · Verified' : ''})</option>
                ))}
              </select>
            </div>
            {!selectedBrandId && (
              <div className="field" style={{ marginTop: 8 }}>
                <label htmlFor="br-new">New Brand Name</label>
                <input id="br-new" value={newBrandName} disabled={!isOwner} onChange={(e) => setNewBrandName(e.target.value)} placeholder="e.g. Bakal Barbell" />
              </div>
            )}
            <div className="field" style={{ marginTop: 8 }}>
              <label htmlFor="br-aff">Affiliation Type</label>
              <select id="br-aff" value={affiliationType} disabled={!isOwner} onChange={(e) => setAffiliationType(e.target.value as BrandAffiliationDto['affiliationType'])}>
                <option value="independent">Independent</option>
                <option value="local_brand">Local Brand</option>
                <option value="franchise">Franchise Location (requires review)</option>
                <option value="licensed">Licensed Brand (requires review)</option>
                <option value="corporate_owned">Corporate-Owned (requires review)</option>
              </select>
            </div>
            <p style={{ fontSize: '0.76rem', color: 'var(--slate-500)', margin: '8px 0 10px' }}>
              Brand affiliation establishes public identity only — it never merges tenants or grants cross-organization access.
            </p>
            {isOwner && (
              <button type="submit" className="btn btn-secondary btn-sm" disabled={busy}>Save Affiliation</button>
            )}
          </form>

          <div className="card">
            <div className="page-header" style={{ marginBottom: 8 }}>
              <h2 style={{ margin: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                <BadgeCheck size={16} aria-hidden="true" /> GYMPULSE Verified
              </h2>
              <StatusChip
                tone={verStatus === 'verified' ? 'success' : verStatus === 'pending_review' ? 'warning' : 'neutral'}
                icon={ShieldCheck}
                label={verStatus === 'verified' && verBadge ? (BADGE_LABELS[verBadge] ?? 'Verified') : verStatus}
              />
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--slate-600)', marginTop: 0 }}>
              Verify your business identity, location, and brand affiliation to display a reviewed badge on your public profile and GymRank.
            </p>
            {verApps.length > 0 && (
              <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)', marginBottom: 10 }}>
                Latest application: <strong>{verApps[0]!.status}</strong> ({verApps[0]!.requestedBadgeType})
                {verApps[0]!.decisionReason && <div>Note: {verApps[0]!.decisionReason}</div>}
              </div>
            )}
            {isOwner && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setModalOpen(true)}>
                Apply for Verification
              </button>
            )}
          </div>
        </div>
      </div>

      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 500 }}>
            <h3 style={{ marginTop: 0 }}>Apply for GYMPULSE Verified</h3>
            <div className="field">
              <label htmlFor="va-badge">Badge Type</label>
              <select id="va-badge" value={requestedBadge} onChange={(e) => setRequestedBadge(e.target.value as VerificationBadgeType)}>
                <option value="verified_independent_gym">Verified Independent Gym</option>
                <option value="verified_branded_gym">Verified Branded Gym</option>
                <option value="verified_franchise_location">Verified Franchise Location</option>
                <option value="verified_corporate_location">Verified Corporate Location</option>
              </select>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="va-name">Registered Legal Business Name</label>
              <input id="va-name" value={legalName} onChange={(e) => setLegalName(e.target.value)} required />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="va-addr">Verified Physical Address</label>
              <input id="va-addr" value={legalAddress} onChange={(e) => setLegalAddress(e.target.value)} required />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="va-ev">Supporting Evidence Summary (min 10 chars)</label>
              <textarea id="va-ev" rows={3} value={evidenceSummary} onChange={(e) => setEvidenceSummary(e.target.value)} placeholder="Describe business permit, lease, or franchise authorization..." />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || legalName.trim().length < 2 || legalAddress.trim().length < 5 || evidenceSummary.trim().length < 10}
                onClick={() => void handleSubmitVerification()}
              >
                Submit Application
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
