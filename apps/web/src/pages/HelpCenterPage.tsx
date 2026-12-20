import type { HelpGuideDto } from '@gympulse/shared';
import { useEffect, useState } from 'react';
import { ErrorBanner, LoadingState } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';

export function HelpCenterPage() {
  const [guides, setGuides] = useState<HelpGuideDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<{ data: HelpGuideDto[] }>('/help/guides')
      .then((res) => setGuides(res.data))
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'Unable to load guides'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <LoadingState label="Loading Learning Center..." />;

  const kindMeta = {
    tutorial: { label: 'Tutorial', cls: 'badge-green' },
    recommendation: { label: 'Recommendation', cls: 'badge-amber' },
    operational_alert: { label: 'Operational Alert', cls: 'badge-red' },
  } as const;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Learning & Help Center</h1>
          <p className="page-subtitle">Core non-premium feature. Tutorials, recommendations, and alerts kept distinct.</p>
        </div>
      </div>

      <ErrorBanner message={error} />

      {guides.map((g) => (
        <div className="card" key={g.id}>
          <div className="actions-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <div className="actions-row">
              <span className={`badge ${kindMeta[g.kind].cls}`}>{kindMeta[g.kind].label}</span>
              <strong style={{ fontSize: '1.05rem' }}>{g.title}</strong>
            </div>
            <span className="badge">{g.appVersion}</span>
          </div>
          <p style={{ color: 'var(--ink-muted)', marginTop: 4 }}>{g.summary}</p>
          {g.steps && (
            <ol style={{ marginBottom: 0, paddingLeft: 20 }}>
              {g.steps.map((s) => (
                <li key={s} style={{ marginBottom: 4, fontSize: '0.92rem' }}>{s}</li>
              ))}
            </ol>
          )}
        </div>
      ))}
    </div>
  );
}
