import type { PublicGymSummaryDto } from '@gympulse/shared';
import { BadgeCheck, MapPin, Search } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';

const BADGE_LABELS: Record<string, string> = {
  verified_independent_gym: 'Verified Independent Gym',
  verified_branded_gym: 'Verified Branded Gym',
  verified_franchise_location: 'Verified Franchise Location',
  verified_corporate_location: 'Verified Corporate Location',
};

export function PublicGymDirectoryPage() {
  const [gyms, setGyms] = useState<PublicGymSummaryDto[]>([]);
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (city.trim()) params.set('city', city.trim());
      if (verifiedOnly) params.set('verifiedOnly', 'true');
      const res = await apiRequest<{ data: PublicGymSummaryDto[] }>(
        `/public/gyms?${params.toString()}`,
      );
      setGyms(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load gym directory');
    } finally {
      setLoading(false);
    }
  }, [q, city, verifiedOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void load();
  };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--slate-50, #f8fafc)', padding: '24px 16px' }}>
      <div style={{ maxWidth: 1080, margin: '0 auto' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
          <Link to="/gyms" style={{ textDecoration: 'none' }}>
            <BrandLogo variant="light" size={32} subtitle="Public Gym Directory" />
          </Link>
          <div style={{ display: 'flex', gap: 8 }}>
            <Link to="/pricing" className="btn btn-secondary btn-sm">Plans & Pricing</Link>
            <Link to="/login" className="btn btn-secondary btn-sm">Studio Sign In</Link>
            <Link to="/register" className="btn btn-primary btn-sm">List Your Gym</Link>
          </div>
        </header>

        <form className="card" onSubmit={handleSubmit} style={{ marginBottom: 20 }}>
          <div className="form-grid" style={{ alignItems: 'end' }}>
            <div className="field">
              <label htmlFor="dir-q">Search gym, brand, or category</label>
              <input id="dir-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Iron, CrossFit, Makati" />
            </div>
            <div className="field">
              <label htmlFor="dir-city">City / Location</label>
              <input id="dir-city" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Manila" />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, paddingBottom: 10, fontSize: '0.88rem' }}>
              <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} />
              <span>GYMPULSE Verified only</span>
            </label>
            <button type="submit" className="btn btn-primary">
              <Search size={15} aria-hidden="true" /> Search
            </button>
          </div>
        </form>

        <ErrorBanner message={error} />

        {loading ? (
          <LoadingState label="Searching public gyms..." />
        ) : gyms.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No public gyms match your search"
            description="Only gyms that explicitly enable their public GYMPULSE Profile appear here."
          />
        ) : (
          <div className="grid-3">
            {gyms.map((g) => (
              <Link
                key={g.organizationId}
                to={`/gyms/${encodeURIComponent(g.slug)}`}
                className="card"
                style={{ textDecoration: 'none', color: 'inherit', display: 'grid', gap: 10, padding: 0, overflow: 'hidden' }}
              >
                <div style={{ position: 'relative', height: 112, background: 'var(--ink-950)' }}>
                  <img
                    src="/images/gym-hero-cover.jpg"
                    alt=""
                    loading="lazy"
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                  <div
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      inset: 0,
                      background: 'linear-gradient(180deg, rgba(11,19,43,0.12) 0%, rgba(11,19,43,0.68) 100%)',
                    }}
                  />
                </div>
                <div style={{ padding: '0 16px 16px', display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: -30, position: 'relative' }}>
                  {g.logoUrl ? (
                    <img src={g.logoUrl} alt={`${g.name} logo`} style={{ width: 52, height: 52, borderRadius: 12, objectFit: 'cover', border: '3px solid #fff', background: '#fff', boxShadow: '0 6px 16px -6px rgba(11,19,43,0.35)' }} />
                  ) : (
                    <div style={{ width: 52, height: 52, borderRadius: 12, background: 'var(--ink-950)', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700, border: '3px solid #fff', boxShadow: '0 6px 16px -6px rgba(11,19,43,0.35)' }}>
                      {g.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div style={{ paddingTop: 22 }}>
                    <div style={{ fontWeight: 700, fontSize: '1rem' }}>{g.name}</div>
                    {g.branding?.city && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <MapPin size={12} aria-hidden="true" /> {g.branding.city}
                      </div>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {g.verificationStatus === 'verified' && g.verificationBadgeType && (
                    <StatusChip
                      tone="info"
                      icon={BadgeCheck}
                      label={BADGE_LABELS[g.verificationBadgeType] ?? 'GYMPULSE Verified'}
                    />
                  )}
                  <StatusChip
                    tone="neutral"
                    label={g.ownershipType === 'company_owned' ? 'Company-Owned' : 'Locally Owned'}
                  />
                  {g.brandName && (
                    <StatusChip tone={g.brandVerified ? 'success' : 'neutral'} label={`Brand: ${g.brandName}`} />
                  )}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>
                  {g.activeBranchCount} active branch(es)
                </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
