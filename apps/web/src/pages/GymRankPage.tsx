import type {
  GymRankCategory,
  GymRankEntryDto,
  GymRankLeaderboardDto,
  GymRankPeriod,
} from '@gympulse/shared';
import {
  Award,
  MapPin,
  Settings,
  ShieldCheck,
  Sliders,
  Trophy,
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
  ['unique_members', 'Active Members'],
  ['engagement', 'Engagement %'],
  ['consistency', 'Consistency %'],
];

function rankMedalClass(rank: number): string {
  if (rank === 1) return 'rank-1';
  if (rank === 2) return 'rank-2';
  if (rank === 3) return 'rank-3';
  return 'rank-other';
}

function primaryMetric(entry: GymRankEntryDto, category: GymRankCategory): { label: string; value: string } {
  if (category === 'unique_members') return { label: 'Active Members', value: String(entry.uniqueVisitors) };
  if (category === 'engagement') return { label: 'Engagement', value: `${entry.engagementPct}%` };
  if (category === 'consistency') return { label: 'Consistency', value: `${entry.consistencyPct}%` };
  return { label: 'Valid Visits', value: String(entry.validVisits) };
}

function GymAvatar({ entry, size = 42 }: { entry: GymRankEntryDto; size?: number }) {
  const accent = entry.branding.accentColor ?? '#0B132B';
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.26),
        background: entry.logoUrl ? '#fff' : accent,
        color: '#fff',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontWeight: 800,
        fontSize: Math.max(12, Math.round(size * 0.34)),
        overflow: 'hidden',
        border: '1px solid var(--border)',
        flexShrink: 0,
      }}
    >
      {entry.logoUrl ? (
        <img src={entry.logoUrl} alt={`${entry.name} logo`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        entry.name.trim().slice(0, 2).toUpperCase()
      )}
    </div>
  );
}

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

  const standing = board?.currentOrgEntry ?? null;
  const maxVisits = Math.max(1, ...(board?.entries.map((e) => e.validVisits) ?? [1]));
  const maxActive = Math.max(1, ...(board?.entries.map((e) => e.uniqueVisitors) ?? [1]));
  const periodLabel = PERIODS.find(([k]) => k === period)?.[1] ?? 'Monthly';
  const categoryLabel = CATEGORIES.find(([k]) => k === category)?.[1] ?? 'Most Visits';
  const topThree = board?.entries.slice(0, 3) ?? [];

  return (
    <div>
      {/* Dark Arena Hero with Embedded Standing */}
      <section className="gymrank-hero">
        <div className="gymrank-hero-head">
          <div>
            <div className="studio-hero-eyebrow">
              <Trophy size={13} aria-hidden="true" />
              <span>{periodLabel} Arena · {categoryLabel}</span>
            </div>
            <h1 className="studio-hero-title">GymRank Leaderboard</h1>
            <p className="studio-hero-sub">
              Platform-wide competition using verified non-test check-in totals only. No personal member details shared.
            </p>
          </div>

          {isSuperAdmin ? (
            <Link to="/admin/config" className="studio-action-btn">
              <Sliders size={14} aria-hidden="true" />
              <span>Rank Rules & Disputes</span>
            </Link>
          ) : (
            <Link to="/organization" className="studio-action-btn">
              <Settings size={14} aria-hidden="true" />
              <span>Customize Gym Profile</span>
            </Link>
          )}
        </div>

        {standing && (
          <div className="gymrank-standing-strip">
            <div className="gymrank-standing-rank">
              <span className="gymrank-rank-num tabular-nums">#{standing.rank}</span>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: '0.94rem' }}>
                  <span>{standing.name}</span>
                  {standing.verified && (
                    <VerifiedCheck
                      code={standing.planCode}
                      color={standing.badgeColor}
                      label={standing.planName}
                      size={16}
                    />
                  )}
                </div>
                <div style={{ fontSize: '0.77rem', color: '#94a3b8' }}>
                  of {board?.totalParticipatingGyms ?? 1} participating gym(s)
                </div>
              </div>
            </div>

            <div>
              <div className="gymrank-hero-stat-label">Valid Visits</div>
              <div className="gymrank-hero-stat-value tabular-nums">{standing.validVisits}</div>
            </div>
            <div>
              <div className="gymrank-hero-stat-label">Active Visitors</div>
              <div className="gymrank-hero-stat-value tabular-nums">{standing.uniqueVisitors}</div>
            </div>
            <div>
              <div className="gymrank-hero-stat-label">Engagement</div>
              <div className="gymrank-hero-stat-value tabular-nums">{standing.engagementPct}%</div>
            </div>
            <div>
              <div className="gymrank-hero-stat-label">Consistency</div>
              <div className="gymrank-hero-stat-value tabular-nums">{standing.consistencyPct}%</div>
            </div>
          </div>
        )}
      </section>

      <ErrorBanner message={error} />

      {/* Crisp Segmented Switcher Bar */}
      <div className="gymrank-controls">
        <div className="segmented-control" role="tablist" aria-label="Competition period">
          {PERIODS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={period === key}
              className={`segmented-btn ${period === key ? 'is-active' : ''}`}
              onClick={() => setPeriod(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="segmented-control" role="tablist" aria-label="Ranking category" style={{ flexWrap: 'wrap' }}>
          {CATEGORIES.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={category === key}
              className={`segmented-btn ${category === key ? 'is-active' : ''}`}
              onClick={() => setCategory(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading && !board ? (
        <LoadingState label="Computing GymRank standings..." />
      ) : board ? (
        <>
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
            <>
              {/* Spotlight (1 gym) or Top-3 Podium Cards (2+ gyms) */}
              {board.entries.length === 1 ? (
                (() => {
                  const champ = board.entries[0]!;
                  const focus = primaryMetric(champ, category);
                  return (
                    <div className="gymrank-spotlight">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 220 }}>
                          <span className="gymrank-medal rank-1">
                            <Award size={18} aria-hidden="true" />
                          </span>
                          <GymAvatar entry={champ} size={56} />
                          <div>
                            <div style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#92400e' }}>
                              Current #1 Leader
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', marginTop: 2 }}>
                              <strong style={{ fontSize: '1.18rem', color: 'var(--ink-950)' }}>{champ.name}</strong>
                              {champ.verified && (
                                <VerifiedCheck code={champ.planCode} color={champ.badgeColor} label={champ.planName} size={18} />
                              )}
                              {champ.isCurrentOrg && <StatusChip tone="info" label="You" />}
                            </div>
                            <div style={{ fontSize: '0.82rem', color: 'var(--slate-500)', display: 'flex', alignItems: 'center', gap: 5, marginTop: 3 }}>
                              <MapPin size={12} aria-hidden="true" />
                              <span>{champ.branding.city || 'Location not listed'}</span>
                              {champ.branding.instagramHandle && <span>· {champ.branding.instagramHandle}</span>}
                              {champ.branding.tagline && <span>· {champ.branding.tagline}</span>}
                            </div>
                          </div>
                        </div>

                        <div style={{ textAlign: 'right' }}>
                          <div className="stat-label">{focus.label}</div>
                          <div className="tabular-nums" style={{ fontSize: '2rem', fontWeight: 800, lineHeight: 1.05, color: 'var(--ink-950)' }}>
                            {focus.value}
                          </div>
                        </div>
                      </div>

                      <div className="grid-2" style={{ gap: 18 }}>
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: 6 }}>
                            <span style={{ color: 'var(--slate-600)', fontWeight: 600 }}>Member Engagement</span>
                            <strong className="tabular-nums">{champ.engagementPct}%</strong>
                          </div>
                          <div className="dash-progress-track">
                            <div className="dash-progress-fill" style={{ width: `${Math.min(100, champ.engagementPct)}%` }} />
                          </div>
                        </div>
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: 6 }}>
                            <span style={{ color: 'var(--slate-600)', fontWeight: 600 }}>Visit Consistency</span>
                            <strong className="tabular-nums">{champ.consistencyPct}%</strong>
                          </div>
                          <div className="dash-progress-track">
                            <div className="dash-progress-fill" style={{ width: `${Math.min(100, champ.consistencyPct)}%` }} />
                          </div>
                        </div>
                      </div>

                      {champ.branding.amenities && champ.branding.amenities.length > 0 && (
                        <div className="actions-row" style={{ gap: 6 }}>
                          {champ.branding.amenities.slice(0, 6).map((a) => (
                            <span key={a} className="badge" style={{ fontSize: '0.7rem' }}>{a}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()
              ) : (
                <div className="gymrank-podium">
                  {topThree.map((entry) => {
                    const tierClass = entry.rank === 1 ? 'is-gold' : entry.rank === 2 ? 'is-silver' : 'is-bronze';
                    const focus = primaryMetric(entry, category);
                    return (
                      <div key={entry.organizationId} className={`gymrank-podium-card ${tierClass}`}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span className={`gymrank-medal ${rankMedalClass(entry.rank)} tabular-nums`}>
                            #{entry.rank}
                          </span>
                          {entry.isCurrentOrg && <StatusChip tone="info" label="You" />}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                          <GymAvatar entry={entry} size={44} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <strong style={{ fontSize: '0.98rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {entry.name}
                              </strong>
                              {entry.verified && (
                                <VerifiedCheck code={entry.planCode} color={entry.badgeColor} label={entry.planName} size={16} />
                              )}
                            </div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--slate-500)', display: 'flex', alignItems: 'center', gap: 4 }}>
                              <MapPin size={11} aria-hidden="true" />
                              <span>{entry.branding.city || 'Location not listed'}</span>
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                          <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--slate-500)' }}>{focus.label}</span>
                          <span className="tabular-nums" style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--ink-950)' }}>
                            {focus.value}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Full Rankings List */}
              <div className="gymrank-table-card">
                <div className="gymrank-table-head">
                  <strong style={{ fontSize: '0.94rem', color: 'var(--ink-950)' }}>
                    Full Standings ({board.totalParticipatingGyms})
                  </strong>
                  <span style={{ fontSize: '0.77rem', color: 'var(--slate-500)' }}>
                    Ranked by {categoryLabel}
                  </span>
                </div>

                {board.entries.map((entry) => (
                  <div
                    key={entry.organizationId}
                    className={`gymrank-row ${entry.isCurrentOrg ? 'is-current' : ''}`}
                  >
                    <span className={`gymrank-medal ${rankMedalClass(entry.rank)} tabular-nums`}>
                      #{entry.rank}
                    </span>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                      <GymAvatar entry={entry} size={40} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.94rem' }}>{entry.name}</strong>
                          {entry.verified && (
                            <VerifiedCheck code={entry.planCode} color={entry.badgeColor} label={entry.planName} size={16} />
                          )}
                          {entry.isCurrentOrg && <StatusChip tone="info" label="You" />}
                        </div>
                        <div style={{ fontSize: '0.77rem', color: 'var(--slate-500)', display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                          <MapPin size={11} aria-hidden="true" />
                          <span>{entry.branding.city || 'Location not listed'}</span>
                          {entry.branding.tagline && <span>· {entry.branding.tagline}</span>}
                        </div>
                      </div>
                    </div>

                    <div className={`gymrank-metric-col ${category === 'visits' ? 'is-active' : ''}`}>
                      <div className="stat-label" style={{ fontSize: '0.67rem' }}>Visits</div>
                      <div className="gymrank-metric-val tabular-nums">{entry.validVisits}</div>
                      <div className="gymrank-metric-bar">
                        <span style={{ width: `${Math.round((entry.validVisits / maxVisits) * 100)}%` }} />
                      </div>
                    </div>

                    <div className={`gymrank-metric-col ${category === 'unique_members' ? 'is-active' : ''}`}>
                      <div className="stat-label" style={{ fontSize: '0.67rem' }}>Active</div>
                      <div className="gymrank-metric-val tabular-nums">{entry.uniqueVisitors}</div>
                      <div className="gymrank-metric-bar">
                        <span style={{ width: `${Math.round((entry.uniqueVisitors / maxActive) * 100)}%` }} />
                      </div>
                    </div>

                    <div className={`gymrank-metric-col ${category === 'engagement' ? 'is-active' : ''}`}>
                      <div className="stat-label" style={{ fontSize: '0.67rem' }}>Engagement</div>
                      <div className="gymrank-metric-val tabular-nums">{entry.engagementPct}%</div>
                      <div className="gymrank-metric-bar">
                        <span style={{ width: `${Math.min(100, entry.engagementPct)}%` }} />
                      </div>
                    </div>

                    <div className={`gymrank-metric-col ${category === 'consistency' ? 'is-active' : ''}`}>
                      <div className="stat-label" style={{ fontSize: '0.67rem' }}>Consistency</div>
                      <div className="gymrank-metric-val tabular-nums">{entry.consistencyPct}%</div>
                      <div className="gymrank-metric-bar">
                        <span style={{ width: `${Math.min(100, entry.consistencyPct)}%` }} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="gymrank-integrity-note">
            <ShieldCheck size={15} style={{ color: 'var(--primary-700)', flexShrink: 0 }} aria-hidden="true" />
            <span>
              Cancelled, rejected, and test attendance records are excluded. Subscription tier never affects GymRank scores.
              {board.config?.isProposedDefault &&
                ' Scoring weights & thresholds are configurable defaults awaiting owner finalization.'}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
