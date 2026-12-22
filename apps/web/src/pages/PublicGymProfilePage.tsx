import type { PublicGymProfileDto } from '@gympulse/shared';
import { ArrowLeft, BadgeCheck, Building2, Clock, MapPin, Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';

const BADGE_LABELS: Record<string, string> = {
  verified_independent_gym: 'Verified Independent Gym',
  verified_branded_gym: 'Verified Branded Gym',
  verified_franchise_location: 'Verified Franchise Location',
  verified_corporate_location: 'Verified Corporate Location',
};

export function PublicGymProfilePage() {
  const { slug } = useParams();
  const [profile, setProfile] = useState<PublicGymProfileDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    setError('');
    apiRequest<{ data: PublicGymProfileDto }>(`/public/gyms/${encodeURIComponent(slug)}`)
      .then((res) => setProfile(res.data))
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'Public gym profile not found'))
      .finally(() => setLoading(false));
  }, [slug]);

  const description = typeof profile?.profile?.description === 'string' ? profile.profile.description : null;
  const category = typeof profile?.profile?.category === 'string' ? profile.profile.category : null;
  const operatingHours = typeof profile?.profile?.operatingHours === 'string' ? profile.profile.operatingHours : null;
  const announcements = typeof profile?.profile?.publicAnnouncements === 'string' ? profile.profile.publicAnnouncements : null;
  const facilities = Array.isArray(profile?.profile?.facilities) ? (profile!.profile.facilities as string[]) : [];
  const services = Array.isArray(profile?.profile?.services) ? (profile!.profile.services as string[]) : [];

  return (
    <div style={{ minHeight: '100vh', background: 'var(--slate-50, #f8fafc)', padding: '24px 16px' }}>
      <div style={{ maxWidth: 960, margin: '0 auto' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <Link to="/gyms" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.88rem', fontWeight: 600 }}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to Directory
          </Link>
          <BrandLogo variant="light" size={26} />
        </header>

        <ErrorBanner message={error} />
        {loading && <LoadingState label="Loading public gym profile..." />}

        {profile && (
          <div style={{ display: 'grid', gap: 18 }}>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ position: 'relative', height: 'clamp(150px, 24vw, 220px)', background: 'var(--ink-950)' }}>
                <img
                  src="/images/gym-hero-cover.jpg"
                  alt=""
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'linear-gradient(180deg, rgba(11,19,43,0.14) 0%, rgba(11,19,43,0.72) 100%)',
                  }}
                />
              </div>
              <div style={{ padding: '0 22px 22px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginTop: -36, position: 'relative' }}>
                {profile.logoUrl ? (
                  <img src={profile.logoUrl} alt={`${profile.name} logo`} style={{ width: 80, height: 80, borderRadius: 16, objectFit: 'cover', border: '4px solid #fff', background: '#fff', boxShadow: '0 10px 24px -10px rgba(11,19,43,0.4)' }} />
                ) : (
                  <div style={{ width: 80, height: 80, borderRadius: 16, background: '#0B132B', color: '#fff', display: 'grid', placeItems: 'center', fontSize: '1.5rem', fontWeight: 800, border: '4px solid #fff', boxShadow: '0 10px 24px -10px rgba(11,19,43,0.4)' }}>
                    {profile.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div style={{ flex: 1, paddingTop: 40, minWidth: 220 }}>
                  <h1 style={{ margin: 0, fontSize: '1.6rem' }}>{profile.name}</h1>
                  {profile.branding?.tagline && (
                    <div style={{ color: 'var(--slate-600)', marginTop: 4 }}>{profile.branding.tagline}</div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                    {profile.verificationStatus === 'verified' && profile.verificationBadgeType && (
                      <StatusChip
                        tone="info"
                        icon={BadgeCheck}
                        label={BADGE_LABELS[profile.verificationBadgeType] ?? 'GYMPULSE Verified'}
                      />
                    )}
                    <StatusChip
                      tone="neutral"
                      icon={Building2}
                      label={profile.ownershipType === 'company_owned' ? 'Company-Owned Operator' : 'Locally Owned Operator'}
                    />
                    {category && <StatusChip tone="neutral" label={category} />}
                    {profile.brand && (
                      <StatusChip
                        tone={profile.brand.status === 'verified' ? 'success' : 'neutral'}
                        label={`Brand: ${profile.brand.name} (${profile.brand.affiliationType})`}
                      />
                    )}
                  </div>
                </div>
              </div>

              {profile.verificationDisclaimer && (
                <div style={{ marginTop: 14, padding: 10, borderRadius: 8, background: '#eff6ff', border: '1px solid #bfdbfe', fontSize: '0.8rem', color: '#1e3a8a' }}>
                  <strong>Verification Scope:</strong> {profile.verificationDisclaimer}
                </div>
              )}

              {description && <p style={{ marginTop: 14, color: 'var(--slate-700)', lineHeight: 1.55 }}>{description}</p>}

              {operatingHours && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.86rem', color: 'var(--slate-600)', marginTop: 6 }}>
                  <Clock size={14} aria-hidden="true" /> <span>{operatingHours}</span>
                </div>
              )}
              </div>
            </div>

            {announcements && (
              <div className="card" style={{ borderLeft: '4px solid #0066FF' }}>
                <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Announcements</h2>
                <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--slate-700)' }}>{announcements}</p>
              </div>
            )}

            {(facilities.length > 0 || services.length > 0) && (
              <div className="grid-2">
                {facilities.length > 0 && (
                  <div className="card">
                    <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Facilities</h2>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {facilities.map((f) => <StatusChip key={f} tone="neutral" label={f} />)}
                    </div>
                  </div>
                )}
                {services.length > 0 && (
                  <div className="card">
                    <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Services</h2>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {services.map((s) => <StatusChip key={s} tone="neutral" label={s} />)}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Branch Locations ({profile.branches.length})</h2>
              <div style={{ display: 'grid', gap: 10 }}>
                {profile.branches.map((b) => (
                  <div key={b.id} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--slate-200)' }}>
                    <div style={{ fontWeight: 700 }}>
                      {b.name} <code>({b.code})</code> {b.isMain && <span style={{ fontSize: '0.75rem', color: '#0066FF' }}>· Main</span>}
                    </div>
                    {b.addressText && (
                      <div style={{ fontSize: '0.84rem', color: 'var(--slate-600)', display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                        <MapPin size={13} aria-hidden="true" /> {b.addressText}
                      </div>
                    )}
                    {b.contactPhone && (
                      <div style={{ fontSize: '0.84rem', color: 'var(--slate-600)', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                        <Phone size={13} aria-hidden="true" /> {b.contactPhone}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {profile.publicPlans && profile.publicPlans.length > 0 && (
              <div className="card">
                <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Published Membership Plans</h2>
                <div className="grid-3">
                  {profile.publicPlans.map((p, idx) => (
                    <div key={`${p.name}-${idx}`} style={{ padding: 14, borderRadius: 10, border: '1px solid var(--slate-200)' }}>
                      <div style={{ fontWeight: 700 }}>{p.name}</div>
                      <div style={{ fontSize: '1.25rem', fontWeight: 800, marginTop: 6, color: '#0066FF' }}>
                        {p.currencyCode} {(p.priceCentavos / 100).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)', marginTop: 4 }}>
                        {p.durationType} · {p.branchAccessScope} branch access
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <footer style={{ textAlign: 'center', fontSize: '0.78rem', color: 'var(--slate-500)', padding: 12 }}>
              Public business profile hosted by GYMPULSE. Private member, staff, attendance, and financial data are never exposed.
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}
