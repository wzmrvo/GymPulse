import type { HelpGuideDto, HelpGuideKind } from '@gympulse/shared';
import { BookOpen, Film } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';

const KIND_META: Record<HelpGuideKind, { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  tutorial: { label: 'Tutorial', tone: 'success' },
  recommendation: { label: 'Recommendation', tone: 'warning' },
  operational_alert: { label: 'Operational Alert', tone: 'danger' },
  faq: { label: 'FAQ', tone: 'info' },
  troubleshooting: { label: 'Troubleshooting', tone: 'neutral' },
};

export function HelpCenterPage() {
  const [guides, setGuides] = useState<HelpGuideDto[]>([]);
  const [kindFilter, setKindFilter] = useState<'all' | HelpGuideKind>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<{ data: HelpGuideDto[] }>('/help/guides')
      .then((res) => setGuides(res.data))
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'Unable to load guides'))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(
    () => (kindFilter === 'all' ? guides : guides.filter((g) => g.kind === kindFilter)),
    [guides, kindFilter],
  );

  if (loading) return <LoadingState label="Loading Learning Center..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <BookOpen size={23} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>Learning & Help Center</span>
          </h1>
          <p className="page-subtitle">
            Core non-premium feature managed from the CMS. Tutorials, recommendations, FAQs, troubleshooting, and operational alerts kept clearly distinct.
          </p>
        </div>
      </div>

      <ErrorBanner message={error} />

      <div className="filter-chips">
        {(['all', 'tutorial', 'troubleshooting', 'faq', 'recommendation', 'operational_alert'] as const).map(
          (k) => (
            <button
              key={k}
              type="button"
              className={`filter-chip ${kindFilter === k ? 'active' : ''}`}
              onClick={() => setKindFilter(k)}
            >
              {k === 'all' ? 'All Guides' : KIND_META[k].label}
            </button>
          ),
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={BookOpen}
            title="No guides in this category"
            description="Select another filter or add content in Super Admin Learning Center CMS."
          />
        </div>
      ) : (
        filtered.map((g) => (
          <div className="card" key={g.id}>
            <div className="actions-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <div className="actions-row">
                <StatusChip tone={KIND_META[g.kind].tone} label={KIND_META[g.kind].label} />
                {g.moduleKey && <span className="badge">{g.moduleKey}</span>}
                <strong style={{ fontSize: '1.03rem' }}>{g.title}</strong>
              </div>
              <span className="badge">{g.appVersion}</span>
            </div>
            <p style={{ color: 'var(--slate-600)', marginTop: 4 }}>{g.summary}</p>
            {g.steps && g.steps.length > 0 && (
              <ol style={{ marginBottom: 8, paddingLeft: 20 }}>
                {g.steps.map((s) => (
                  <li key={s} style={{ marginBottom: 4, fontSize: '0.9rem' }}>
                    {s}
                  </li>
                ))}
              </ol>
            )}
            {g.videoPlaceholderLabel && (
              <div
                style={{
                  marginTop: 8,
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: 'var(--surface-muted)',
                  color: 'var(--slate-600)',
                  fontSize: '0.8rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                }}
              >
                <Film size={14} aria-hidden="true" />
                <span>{g.videoPlaceholderLabel}</span>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}
