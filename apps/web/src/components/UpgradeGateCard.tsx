import { ArrowRight, Check, Lock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PlanBadge, resolvePlanAccent } from './PlanBadge';

const PLAN_LABELS: Record<'multi_branch' | 'enterprise', string> = {
  multi_branch: 'Multi-Branch',
  enterprise: 'Enterprise',
};

const PLAN_COLORS: Record<'multi_branch' | 'enterprise', string> = {
  multi_branch: '#0066FF',
  enterprise: '#D4AF37',
};

export function UpgradeGateCard({
  requiredPlan,
  title,
  description,
  features,
  currentPlanName,
}: {
  requiredPlan: 'multi_branch' | 'enterprise';
  title: string;
  description: string;
  features: string[];
  currentPlanName?: string;
}) {
  const targetLabel = PLAN_LABELS[requiredPlan];
  const color = PLAN_COLORS[requiredPlan];
  const accent = resolvePlanAccent(requiredPlan, color);

  return (
    <div
      className="card plan-tier-card-accent"
      style={{
        ['--plan-accent' as string]: accent.badgeBackground,
        maxWidth: 680,
        margin: '16px 0',
        display: 'grid',
        gap: 14,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <span
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: 'var(--surface-muted)',
              color: 'var(--slate-600)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
            aria-hidden="true"
          >
            <Lock size={17} />
          </span>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.08rem', color: 'var(--ink-950)' }}>{title}</h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.86rem', color: 'var(--slate-600)' }}>
              {description}
              {currentPlanName ? (
                <> Your workspace is currently on <strong>{currentPlanName}</strong>.</>
              ) : null}
            </p>
          </div>
        </div>
        <PlanBadge code={requiredPlan} label={`${targetLabel} Required`} color={color} />
      </div>

      <ul className="plan-spec-list" style={{ gap: 7, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
        {features.map((f) => (
          <li key={f} className="plan-spec-item">
            <Check size={14} strokeWidth={2.6} style={{ color: accent.checkColor }} aria-hidden="true" />
            <span>{f}</span>
          </li>
        ))}
      </ul>

      <div>
        <Link
          to="/subscription"
          className="btn btn-primary btn-sm"
          style={{ background: accent.badgeBackground, borderColor: 'transparent', textDecoration: 'none' }}
        >
          <span>Upgrade to {targetLabel}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
