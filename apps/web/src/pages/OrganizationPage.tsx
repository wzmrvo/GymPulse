import type { OrganizationBrandingDto, OrganizationDto } from '@gympulse/shared';
import {
  BadgeCheck,
  Building2,
  Eye,
  ImagePlus,
  MapPin,
  Save,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { GymIdentityVerificationCard } from '../components/GymIdentityVerificationCard';
import { ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest, setCsrfToken } from '../lib/api';

const AMENITY_PRESETS = [
  'Free Weights',
  'Squat Racks',
  'Cardio Zone',
  'Air-Conditioned',
  'Showers & Lockers',
  'Personal Training',
  'Group Classes',
  '24/7 Access',
  'Parking',
  'Supplements Bar',
] as const;

const ACCENT_SWATCHES = ['#0066FF', '#0B132B', '#0F766E', '#FF5A4E', '#7C3AED', '#B45309'] as const;

export function OrganizationPage() {
  const { auth, refresh } = useAuth();
  const { showToast } = useToast();
  const [org, setOrg] = useState<OrganizationDto | null>(null);
  const [name, setName] = useState('');
  const [ownerDisplayName, setOwnerDisplayName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [addressText, setAddressText] = useState('');
  const [walkInPesos, setWalkInPesos] = useState('');
  const [defaultTimezone, setDefaultTimezone] = useState('Asia/Manila');

  // Public GymRank profile / branding
  const [tagline, setTagline] = useState('');
  const [city, setCity] = useState('');
  const [bio, setBio] = useState('');
  const [accentColor, setAccentColor] = useState('#0F766E');
  const [instagramHandle, setInstagramHandle] = useState('');
  const [amenities, setAmenities] = useState<string[]>([]);
  const [gymrankOptIn, setGymrankOptIn] = useState(true);
  const [logoCacheBust, setLogoCacheBust] = useState(0);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [error, setError] = useState('');

  const isOwner = auth?.role === 'owner';

  useEffect(() => {
    apiRequest<{ data: OrganizationDto }>('/organization')
      .then((res) => {
        const d = res.data;
        setOrg(d);
        setName(d.name);
        setOwnerDisplayName(d.ownerDisplayName);
        setContactEmail(d.contactEmail ?? '');
        setContactPhone(d.contactPhone ?? '');
        setAddressText(d.addressText ?? '');
        setWalkInPesos(d.walkInRateCentavos !== null ? String(d.walkInRateCentavos / 100) : '');
        setDefaultTimezone(d.defaultTimezone);
        setTagline(d.branding?.tagline ?? '');
        setCity(d.branding?.city ?? '');
        setBio(d.branding?.bio ?? '');
        setAccentColor(d.branding?.accentColor ?? '#0F766E');
        setInstagramHandle(d.branding?.instagramHandle ?? '');
        setAmenities(Array.isArray(d.branding?.amenities) ? d.branding.amenities : []);
        setGymrankOptIn(d.gymrankOptIn);
      })
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'Failed to load profile'))
      .finally(() => setLoading(false));
  }, []);

  const toggleAmenity = (label: string) => {
    if (!isOwner) return;
    setAmenities((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label].slice(0, 12),
    );
  };

  const handleLogoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isOwner || !org) return;
    setError('');
    setUploadingLogo(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiRequest<{ data: { fileId: string; logoUrl: string } }>('/organization/logo', {
        method: 'POST',
        body: formData,
      });
      setOrg((prev) => (prev ? { ...prev, logoFileId: res.data.fileId } : prev));
      setLogoCacheBust(Date.now());
      showToast('Gym logo updated for GymRank & Kiosk QR', 'success');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to upload logo');
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const requestSaveConfirm = (e: FormEvent) => {
    e.preventDefault();
    setConfirmSaveOpen(true);
  };

  const executeSave = async () => {
    setError('');
    setSaving(true);
    try {
      const walkInRateCentavos =
        walkInPesos.trim() === '' ? null : Math.round(Number(walkInPesos) * 100);
      const brandingPayload: OrganizationBrandingDto = {
        tagline: tagline.trim() || null,
        city: city.trim() || null,
        bio: bio.trim() || null,
        accentColor: /^#[0-9A-Fa-f]{6}$/.test(accentColor.trim()) ? accentColor.trim() : '#0066FF',
        amenities,
        instagramHandle: instagramHandle.trim() || null,
      };
      const res = await apiRequest<{ data: OrganizationDto }>('/organization', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          ownerDisplayName,
          contactEmail: contactEmail.trim() || null,
          contactPhone: contactPhone.trim() || null,
          addressText: addressText.trim() || null,
          walkInRateCentavos,
          defaultTimezone,
          branding: brandingPayload,
          gymrankOptIn,
        }),
      });
      setOrg(res.data);
      setConfirmSaveOpen(false);
      showToast('Gym profile & GymRank branding saved', 'success');
      if (auth?.csrfToken) setCsrfToken(auth.csrfToken);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save profile');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState label="Loading gym profile..." />;

  const logoSrc =
    org?.logoFileId ? `/api/v1/gymrank/logo/${org.id}${logoCacheBust ? `?v=${logoCacheBust}` : ''}` : null;
  const previewAccent = /^#[0-9A-Fa-f]{6}$/.test(accentColor) ? accentColor : '#0F766E';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Gym Profile & GymRank Branding</h1>
          <p className="page-subtitle">
            {isOwner
              ? 'Customize how your gym appears on GymRank and your branch entrance QR kiosk.'
              : 'Read-only view (Owner permission required to edit).'}
          </p>
        </div>
        <div className="actions-row">
          <Link to="/gymrank" className="btn btn-secondary btn-sm">
            <Trophy size={14} aria-hidden="true" />
            <span>Open GymRank</span>
          </Link>
          {org && <StatusChip tone="success" label={org.currencyCode} />}
        </div>
      </div>

      <ErrorBanner message={error} />

      <form onSubmit={requestSaveConfirm}>
        <div className="card form-grid">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Building2 size={18} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>Core Organization Details</h2>
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="org-name">Organization Name</label>
              <input
                id="org-name"
                disabled={!isOwner}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="org-owner">Owner Display Name</label>
              <input
                id="org-owner"
                disabled={!isOwner}
                required
                value={ownerDisplayName}
                onChange={(e) => setOwnerDisplayName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="org-email">Contact Email</label>
              <input
                id="org-email"
                type="email"
                disabled={!isOwner}
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="org-phone">Contact Phone</label>
              <input
                id="org-phone"
                disabled={!isOwner}
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="org-walkin">Walk-in Day Pass Rate ({org?.currencyCode ?? 'PHP'})</label>
              <input
                id="org-walkin"
                type="number"
                step="0.01"
                min="0"
                disabled={!isOwner}
                placeholder="e.g., 150.00"
                value={walkInPesos}
                onChange={(e) => setWalkInPesos(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="org-tz">Default Timezone</label>
              <input
                id="org-tz"
                disabled={!isOwner}
                required
                value={defaultTimezone}
                onChange={(e) => setDefaultTimezone(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="org-addr">Business Address</label>
            <textarea
              id="org-addr"
              rows={2}
              disabled={!isOwner}
              value={addressText}
              onChange={(e) => setAddressText(e.target.value)}
            />
          </div>
        </div>

        {/* Public GymRank Profile & Live Preview */}
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card form-grid">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Sparkles size={18} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
                <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>
                  Public GymRank Profile
                </h2>
              </div>
              {org?.gymrankVerified && (
                <StatusChip tone="success" icon={BadgeCheck} label="Verified" />
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <div
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: 14,
                  border: '1px solid var(--border)',
                  background: logoSrc ? '#fff' : previewAccent,
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 800,
                  fontSize: '1.25rem',
                  overflow: 'hidden',
                  flexShrink: 0,
                }}
              >
                {logoSrc ? (
                  <img
                    src={logoSrc}
                    alt={`${name} logo`}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  (name.trim().slice(0, 2).toUpperCase() || 'GP')
                )}
              </div>
              {isOwner && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <label
                    className="btn btn-secondary btn-sm"
                    style={{ cursor: uploadingLogo ? 'not-allowed' : 'pointer' }}
                  >
                    <ImagePlus size={14} aria-hidden="true" />
                    <span>{uploadingLogo ? 'Uploading...' : 'Upload Gym Logo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      style={{ display: 'none' }}
                      disabled={uploadingLogo}
                      onChange={handleLogoUpload}
                    />
                  </label>
                  <span style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>
                    PNG, JPEG, or WebP · max 2 MB
                  </span>
                </div>
              )}
            </div>

            <div className="field">
              <label htmlFor="org-tagline">Tagline (shown on GymRank & Kiosk)</label>
              <input
                id="org-tagline"
                disabled={!isOwner}
                maxLength={120}
                placeholder="e.g., Built for real strength & daily consistency"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
              />
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="org-city">City / Area</label>
                <input
                  id="org-city"
                  disabled={!isOwner}
                  maxLength={80}
                  placeholder="e.g., Makati, Metro Manila"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="org-ig">Instagram Handle (optional)</label>
                <input
                  id="org-ig"
                  disabled={!isOwner}
                  maxLength={64}
                  placeholder="@yourgym"
                  value={instagramHandle}
                  onChange={(e) => setInstagramHandle(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="org-bio">Short Description</label>
              <textarea
                id="org-bio"
                rows={3}
                disabled={!isOwner}
                maxLength={600}
                placeholder="Tell visitors what makes your gym unique..."
                value={bio}
                onChange={(e) => setBio(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="org-accent">Brand Accent Color</label>
              <div className="actions-row">
                {ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    disabled={!isOwner}
                    aria-label={`Select accent color ${hex}`}
                    onClick={() => setAccentColor(hex)}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 999,
                      background: hex,
                      border:
                        accentColor.toUpperCase() === hex
                          ? '3px solid var(--ink-900)'
                          : '2px solid #ffffff',
                      boxShadow: '0 0 0 1px rgba(15,23,42,0.18)',
                      cursor: isOwner ? 'pointer' : 'default',
                    }}
                  />
                ))}
                <input
                  id="org-accent"
                  disabled={!isOwner}
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  style={{ width: 112, minHeight: 34, padding: '4px 8px', fontFamily: 'monospace' }}
                />
              </div>
            </div>

            <div className="field">
              <label>Amenities (up to 12)</label>
              <div className="filter-chips" style={{ marginBottom: 0 }}>
                {AMENITY_PRESETS.map((item) => {
                  const selected = amenities.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      disabled={!isOwner}
                      className={`filter-chip ${selected ? 'active' : ''}`}
                      onClick={() => toggleAmenity(item)}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="checkbox-item" style={{ paddingTop: 4 }}>
              <input
                type="checkbox"
                disabled={!isOwner}
                checked={gymrankOptIn}
                onChange={(e) => setGymrankOptIn(e.target.checked)}
              />
              <span>Show my gym on the GymRank leaderboard (summary totals only, no personal member details)</span>
            </label>

            {isOwner && (
              <div style={{ paddingTop: 4 }}>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  <Save size={16} aria-hidden="true" />
                  <span>{saving ? 'Saving...' : 'Save Gym Profile & Branding'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Live GymRank Card Preview */}
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Eye size={17} style={{ color: 'var(--slate-500)' }} aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 700 }}>
                Live GymRank Card Preview
              </h2>
            </div>

            <div
              style={{
                borderRadius: 14,
                border: '1px solid var(--border)',
                borderTop: `4px solid ${previewAccent}`,
                padding: 18,
                background: 'var(--surface-subtle)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 12,
                    background: logoSrc ? '#fff' : previewAccent,
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 800,
                    overflow: 'hidden',
                    flexShrink: 0,
                  }}
                >
                  {logoSrc ? (
                    <img
                      src={logoSrc}
                      alt=""
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    (name.trim().slice(0, 2).toUpperCase() || 'GP')
                  )}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '1.05rem' }}>{name || 'Your Gym Name'}</strong>
                    {org?.gymrankVerified && (
                      <StatusChip tone="success" icon={BadgeCheck} label="Verified" />
                    )}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <MapPin size={12} aria-hidden="true" />
                    <span>{city || 'City not set'}</span>
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', color: 'var(--slate-500)', fontWeight: 700 }}>
                    Rank
                  </div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800, color: previewAccent }}>#1</div>
                </div>
              </div>

              <p style={{ margin: '0 0 10px', fontSize: '0.86rem', color: 'var(--slate-700)' }}>
                {tagline || 'Add a tagline to stand out on the platform leaderboard.'}
              </p>

              {bio && (
                <p style={{ margin: '0 0 10px', fontSize: '0.82rem', color: 'var(--slate-600)' }}>
                  {bio}
                </p>
              )}

              {amenities.length > 0 && (
                <div className="actions-row" style={{ gap: 5, marginBottom: 10 }}>
                  {amenities.slice(0, 6).map((a) => (
                    <span key={a} className="badge" style={{ fontSize: '0.7rem' }}>
                      {a}
                    </span>
                  ))}
                  {amenities.length > 6 && (
                    <span style={{ fontSize: '0.72rem', color: 'var(--slate-500)' }}>
                      +{amenities.length - 6} more
                    </span>
                  )}
                </div>
              )}

              <div
                style={{
                  borderTop: '1px solid var(--border)',
                  paddingTop: 10,
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                  fontSize: '0.78rem',
                }}
              >
                <div>
                  <div style={{ color: 'var(--slate-500)' }}>Valid Visits</div>
                  <strong className="tabular-nums" style={{ fontSize: '0.96rem' }}>—</strong>
                </div>
                <div>
                  <div style={{ color: 'var(--slate-500)' }}>Active Members</div>
                  <strong className="tabular-nums" style={{ fontSize: '0.96rem' }}>—</strong>
                </div>
                <div>
                  <div style={{ color: 'var(--slate-500)' }}>Engagement</div>
                  <strong className="tabular-nums" style={{ fontSize: '0.96rem' }}>—%</strong>
                </div>
              </div>
            </div>

            {!gymrankOptIn && (
              <p style={{ margin: '10px 0 0', fontSize: '0.8rem', color: 'var(--status-warning-ink)' }}>
                Opt-in is currently disabled — your gym is hidden from GymRank until enabled.
              </p>
            )}
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={confirmSaveOpen}
        title="Save Gym Profile & Branding?"
        description={`Save changes to "${name}"? Updated details, walk-in rate, and branding will immediately reflect on GymRank and your branch entrance QR kiosk.`}
        confirmLabel="Save Profile"
        busy={saving}
        onConfirm={() => void executeSave()}
        onCancel={() => setConfirmSaveOpen(false)}
      />

      {org && (
        <GymIdentityVerificationCard
          org={org}
          isOwner={isOwner}
          onUpdated={(next) => setOrg(next)}
        />
      )}
    </div>
  );
}
