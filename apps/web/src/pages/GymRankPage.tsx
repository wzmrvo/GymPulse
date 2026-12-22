import type {
  GymRankCategory,
  GymRankLeaderboardDto,
  GymRankPeriod,
} from '@gympulse/shared';
import {
  Activity,
  MapPin,
  Settings,
  ShieldCheck,
  Sliders,
  Trophy,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { VerifiedCheck } from '../components/PlanBadge';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

const PERIODS: Array<[GymRankPeriod, string]> = [
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['yearly', 'Yearly'],
];

const CATEGORIES: Array<[GymRankCategory, string]> = [
  ['visits', 'Most Visits'],
  ['unique_members', 'Most Active Members'],
  ['engagement', 'Engagement %'],
  ['consistency', 'Consistency %'],
];

export function GymRankPage() {
  const { auth } = useAuth();
  const isSuperAdmin = auth?.role === 'super_admin';
  const [period, setPeriod] = useState<GymRankPeriod>('monthly');
  const [category, setCategory] = useState<GymRankCategory>('visits');
  const [board, setBoard] = useState<GymRankLeaderboardDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    apiRequest<{ data: GymRankLeaderboardDto }>(
      `/gymrank/leaderboard?period=${period}&category=${category}`,
    )
      .then((res) => setBoard(res.data))
      .catch((err) =>
        setError(err instanceof ApiClientError ? err.message : 'Unable to load GymRank'),
      )
      .finally(() => setLoading(false));
  }, [period, category]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Trophy size={24} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>GymRank Leaderboard</span>
          </h1>
          <p className="page-subtitle">
            Platform-wide gym competition using verified non-test check-in aggregates only. Zero member PII shared.
          </p>
        </div>
        {isSuperAdmin ? (
          <Link to="/admin/config" className="btn btn-secondary btn-sm">
            <Sliders size={14} aria-hidden="true" />
            <span>Rank Rules & Disputes</span>
          </Link>
        ) : (
          <Link to="/organization" className="btn btn-secondary btn-sm">
            <Settings size={14} aria-hidden="true" />
            <span>Customize Gym Profile</span>
          </Link>
        )}
      </div>

      <ErrorBanner message={error} />

      {/* Period & Category Controls */}
      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 16, justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div className="stat-label" style={{ marginBottom: 6 }}>Competition Period</div>
          <div className="filter-chips" style={{ marginBottom: 0 }}>
            {PERIODS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`filter-chip ${period === key ? 'active' : ''}`}
                onClick={() => setPeriod(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="stat-label" style={{ marginBottom: 6 }}>Ranking Category</div>
          <div className="filter-chips" style={{ marginBottom: 0 }}>
            {CATEGORIES.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`filter-chip ${category === key ? 'active' : ''}`}
                onClick={() => setCategory(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && !board ? (
        <LoadingState label="Computing GymRank standings..." />
      ) : board ? (
        <>
          {/* Your Gym Standing */}
          {board.currentOrgEntry && (
            <div
              className="card"
              style={{
                borderLeft: `4px solid ${board.currentOrgEntry.branding.accentColor ?? '#0F766E'}`,
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
              }}
            >
              <div>
                <div className="stat-label">Your Gym Standing</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
                  <span style={{ fontSize: '1.8rem', fontWeight: 800 }} className="tabular-nums">
                    #{board.currentOrgEntry.rank}
                  </span>
                  <span style={{ color: 'var(--slate-500)', fontSize: '0.88rem' }}>
                    of {board.totalParticipatingGyms} participating gym(s)
                  </span>
                  {board.currentOrgEntry.verified && (
                    <VerifiedCheck
                      code={board.currentOrgEntry.planCode}
                      color={board.currentOrgEntry.badgeColor}
                      label={board.currentOrgEntry.planName}
                      size={20}
                    />
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap' }}>
                <div>
                  <div className="stat-label">Valid Visits</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700 }} className="tabular-nums">
                    {board.currentOrgEntry.validVisits}
                  </div>
                </div>
                <div>
                  <div className="stat-label">Active Visitors</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700 }} className="tabular-nums">
                    {board.currentOrgEntry.uniqueVisitors}
                  </div>
                </div>
                <div>
                  <div className="stat-label">Engagement</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700 }} className="tabular-nums">
                    {board.currentOrgEntry.engagementPct}%
                  </div>
                </div>
              </div>
            </div>
          )}

          {board.entries.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={Trophy}
                title="No participating gyms yet"
                description="Opt in to GymRank from your Gym Profile page to appear on the leaderboard."
                action={
                  <Link to="/organization" className="btn btn-primary btn-sm">
                    Go to Gym Profile
                  </Link>
                }
              />
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {board.entries.map((entry) => {
                const accent = entry.branding.accentColor ?? '#0F766E';
                return (
                  <div
                    key={entry.organizationId}
                    className="card"
                    style={{
                      marginBottom: 0,
                      borderTop: `3px solid ${accent}`,
                      outline: entry.isCurrentOrg ? `2px solid ${accent}` : 'none',
                      outlineOffset: -1,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 16,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 240, flex: 1 }}>
                        <div
                          className="tabular-nums"
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: 10,
                            background: entry.rank === 1 ? '#fef3c7' : 'var(--surface-muted)',
                            color: entry.rank === 1 ? '#92400e' : 'var(--ink-900)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 800,
                            fontSize: '0.98rem',
                            flexShrink: 0,
                          }}
                        >
                          #{entry.rank}
                        </div>

                        <div
                          style={{
                            width: 48,
                            height: 48,
                            borderRadius: 12,
                            background: entry.logoUrl ? '#fff' : accent,
                            color: '#fff',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 800,
                            overflow: 'hidden',
                            border: '1px solid var(--border)',
                            flexShrink: 0,
                          }}
                        >
                          {entry.logoUrl ? (
                            <img
                              src={entry.logoUrl}
                              alt={`${entry.name} logo`}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            entry.name.trim().slice(0, 2).toUpperCase()
                          )}
                        </div>

                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '1.02rem' }}>{entry.name}</strong>
                            {entry.verified && (
                              <VerifiedCheck
                                code={entry.planCode}
                                color={entry.badgeColor}
                                label={entry.planName}
                                size={18}
                              />
                            )}
                            {entry.isCurrentOrg && <StatusChip tone="info" label="You" />}
                          </div>
                          <div
                            style={{
                              fontSize: '0.8rem',
                              color: 'var(--slate-500)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                              marginTop: 2,
                            }}
                          >
                            <MapPin size={12} aria-hidden="true" />
                            <span>{entry.branding.city || 'Location not listed'}</span>
                            {entry.branding.instagramHandle && (
                              <span>· {entry.branding.instagramHandle}</span>
                            )}
                          </div>
                          {entry.branding.tagline && (
                            <div style={{ fontSize: '0.84rem', color: 'var(--slate-700)', marginTop: 4 }}>
                              {entry.branding.tagline}
                            </div>
                          )}
                          {entry.branding.amenities && entry.branding.amenities.length > 0 && (
                            <div className="actions-row" style={{ gap: 4, marginTop: 6 }}>
                              {entry.branding.amenities.slice(0, 5).map((a) => (
                                <span key={a} className="badge" style={{ fontSize: '0.68rem' }}>
                                  {a}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', textAlign: 'right' }}>
                        <div>
                          <div className="stat-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Activity size={12} aria-hidden="true" />
                            <span>Visits</span>
                          </div>
                          <div style={{ fontSize: '1.3rem', fontWeight: 700 }} className="tabular-nums">
                            {entry.validVisits}
                          </div>
                        </div>
                        <div>
                          <div className="stat-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Users size={12} aria-hidden="true" />
                            <span>Active</span>
                          </div>
                          <div style={{ fontSize: '1.3rem', fontWeight: 700 }} className="tabular-nums">
                            {entry.uniqueVisitors}
                          </div>
                        </div>
                        <div>
                          <div className="stat-label">Engagement</div>
                          <div style={{ fontSize: '1.3rem', fontWeight: 700, color: accent }} className="tabular-nums">
                            {entry.engagementPct}%
                          </div>
                        </div>
                        <div>
                          <div className="stat-label">Consistency</div>
                          <div style={{ fontSize: '1.3rem', fontWeight: 700 }} className="tabular-nums">
                            {entry.consistencyPct}%
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div
            className="card"
            style={{
              marginTop: 16,
              background: 'var(--surface-subtle)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: '0.82rem',
              color: 'var(--slate-600)',
            }}
          >
            <ShieldCheck size={16} style={{ color: 'var(--primary-700)', flexShrink: 0 }} aria-hidden="true" />
            <span>
              Anti-manipulation protection: cancelled, rejected, and test attendance records are excluded.
              Subscription tier never affects GymRank scores.
              {board.config?.isProposedDefault &&
                ' (Current scoring weights & thresholds are configurable proposed defaults awaiting owner finalization.)'}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
