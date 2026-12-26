import {
  formatCentavos,
  formatStorageGb,
  type SubscriptionAddonDto,
  type SubscriptionPlanDto,
} from '@gympulse/shared';
import {
  ArrowRight,
  BarChart3,
  Check,
  CreditCard,
  LayoutDashboard,
  Lock,
  QrCode,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { CardSwap, type CardSwapItem } from '../components/CardSwap';
import { PlanBadge, resolvePlanAccent } from '../components/PlanBadge';
import { ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';
import { getPlanQuote, storageLimitBytesOf } from '../lib/plan-quote';

const PLAN_HIGHLIGHTS: Record<string, string[]> = {
  solo_gym: [
    '1 dedicated gym location',
    'Members, QR check-in & Digital Gym ID',
    'Today & monthly revenue reports',
    'One-Number Value Report & CSV export',
  ],
  multi_branch: [
    'Multi-branch dashboard & transfers',
    'Online payments (GCash, Maya, QR Ph)',
    'Basic Insights, promo codes & win-back',
    '30-day activity history & custom staff roles',
  ],
  enterprise: [
    'Consolidated network & brand governance',
    'Advanced Insights & operating profit',
    'Cross-branch memberships & API access',
    'Unlimited activity history & priority support',
  ],
};

const DEMO_NAV: Record<string, Array<{ label: string; icon: 'dash' | 'qr' | 'users' | 'pay' | 'chart' | 'shield'; enabled: boolean }>> = {
  solo_gym: [
    { label: 'Dashboard (1-Branch)', icon: 'dash', enabled: true },
    { label: 'Attendance & QR', icon: 'qr', enabled: true },
    { label: 'Members & Digital ID', icon: 'users', enabled: true },
    { label: 'Revenue & Value Report', icon: 'pay', enabled: true },
    { label: 'Multi-Branch Insights', icon: 'chart', enabled: false },
    { label: 'Brand Governance & API', icon: 'shield', enabled: false },
  ],
  multi_branch: [
    { label: 'Multi-Branch Dashboard', icon: 'dash', enabled: true },
    { label: 'Attendance & QR', icon: 'qr', enabled: true },
    { label: 'Members & Transfers', icon: 'users', enabled: true },
    { label: 'Online Payments & Promos', icon: 'pay', enabled: true },
    { label: 'Basic Insights', icon: 'chart', enabled: true },
    { label: 'Brand Governance & API', icon: 'shield', enabled: false },
  ],
  enterprise: [
    { label: 'Consolidated Dashboard', icon: 'dash', enabled: true },
    { label: 'Attendance & QR', icon: 'qr', enabled: true },
    { label: 'Cross-Branch Members', icon: 'users', enabled: true },
    { label: 'Payments & Operating Profit', icon: 'pay', enabled: true },
    { label: 'Advanced Insights & API', icon: 'chart', enabled: true },
    { label: 'Brand & Franchise Control', icon: 'shield', enabled: true },
  ],
};

function renderDemoIcon(icon: 'dash' | 'qr' | 'users' | 'pay' | 'chart' | 'shield') {
  if (icon === 'qr') return <QrCode size={14} aria-hidden="true" />;
  if (icon === 'users') return <Users size={14} aria-hidden="true" />;
  if (icon === 'pay') return <CreditCard size={14} aria-hidden="true" />;
  if (icon === 'chart') return <BarChart3 size={14} aria-hidden="true" />;
  if (icon === 'shield') return <ShieldCheck size={14} aria-hidden="true" />;
  return <LayoutDashboard size={14} aria-hidden="true" />;
}

const SHOWCASE_CARDS: CardSwapItem[] = [
  {
    id: 'checkin',
    eyebrow: 'Front Desk & QR',
    title: 'Quick Check-In & Digital Member IDs',
    description: 'Scan QR passes in seconds, manage walk-ins, and issue one-time member portal codes with zero SMS cost.',
    imageSrc: '/images/id-card-bg.jpg',
    imageAlt: 'Modern gym reception check-in environment',
  },
  {
    id: 'finance',
    eyebrow: 'Payments & Recovery',
    title: 'Track Payments & Installment Schedules',
    description: 'Separate real overdue balances from projected renewals, record receipts, and keep every peso accounted for.',
    imageSrc: '/images/pricing-studio.jpg',
    imageAlt: 'Clean sunlit studio reception and operations space',
  },
  {
    id: 'insights',
    eyebrow: 'Business Overview',
    title: "Know What's Happening in Your Gym",
    description: 'See revenue by branch, payment method mix, and retention alerts inside one calm, private workspace.',
    imageSrc: '/images/dashboard-hero-bg.jpg',
    imageAlt: 'Contemporary gym floor with dramatic overhead lighting',
  },
  {
    id: 'gymrank',
    eyebrow: 'Community & Competition',
    title: 'GymRank Verified Leaderboards',
    description: 'Celebrate consistent attendance across participating gyms with fair scoring independent of subscription tier.',
    imageSrc: '/images/gymrank-arena-bg.jpg',
    imageAlt: 'Premium strength training arena stage',
  },
];

export function PublicPricingPreviewPage() {
  const [plans, setPlans] = useState<SubscriptionPlanDto[]>([]);
  const [addons, setAddons] = useState<SubscriptionAddonDto[]>([]);
  const [billing, setBilling] = useState<'monthly' | 'annual'>('annual');
  const [branchCount, setBranchCount] = useState(1);
  const [previewCode, setPreviewCode] = useState('solo_gym');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<{ data: { plans: SubscriptionPlanDto[]; addons: SubscriptionAddonDto[] } }>('/public/plans')
      .then((res) => {
        setPlans(res.data.plans);
        setAddons(res.data.addons);
        if (res.data.plans.length > 0) {
          const preferred = res.data.plans.find((p) => p.code === 'multi_branch') ?? res.data.plans[0]!;
          setPreviewCode(preferred.code);
        }
      })
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'Unable to load plans'))
      .finally(() => setLoading(false));
  }, []);

  const previewPlan = plans.find((p) => p.code === previewCode) ?? plans[0];
  const demoItems = (previewPlan && DEMO_NAV[previewPlan.code]) ?? DEMO_NAV.solo_gym!;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-page)', padding: '24px 16px 64px' }}>
      <div style={{ maxWidth: 1160, margin: '0 auto' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 40, flexWrap: 'wrap', gap: 12 }}>
          <Link to="/pricing" style={{ textDecoration: 'none' }}>
            <BrandLogo variant="light" size={34} subtitle="FITNESS OPERATIONS SaaS" />
          </Link>
          <div style={{ display: 'flex', gap: 8 }}>
            <Link to="/gyms" className="btn btn-secondary btn-sm">Gym Directory</Link>
            <Link to="/login" className="btn btn-secondary btn-sm">Sign In</Link>
            <Link to="/register" className="btn btn-primary btn-sm">Start Free Preview</Link>
          </div>
        </header>

        <section className="pricing-hero-showcase">
          <div className="pricing-hero-copy">
            <span className="pricing-hero-eyebrow">Gym Business Operating System</span>
            <h1 style={{ margin: 0, fontSize: 'clamp(1.85rem, 3.4vw, 2.55rem)', lineHeight: 1.09, fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--ink-950)' }}>
              Simple pricing. One plan per gym organization.
            </h1>
            <p style={{ margin: 0, maxWidth: 480, fontSize: '0.98rem', lineHeight: 1.6, color: 'var(--slate-600)' }}>
              Choose Solo Gym, Multi-Branch, or Enterprise. Annual billing charges 10 months for 12 months of service and locks your rate for the full year.
            </p>
            <div className="pricing-hero-actions">
              <Link to="/register" className="btn btn-primary">
                <span>Start Free Preview</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link to="/portal" className="btn btn-secondary">
                Member Portal
              </Link>
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>
              One organization per business · Built for growing gyms
            </div>
          </div>

          <CardSwap items={SHOWCASE_CARDS} intervalMs={4400} pauseOnHover />
        </section>

        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 20, flexWrap: 'wrap', marginBottom: 28 }}>
          <div className="segmented-control" role="tablist" aria-label="Billing frequency">
            <button
              type="button"
              role="tab"
              aria-selected={billing === 'monthly'}
              className={`segmented-btn ${billing === 'monthly' ? 'is-active' : ''}`}
              onClick={() => setBilling('monthly')}
            >
              Monthly
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={billing === 'annual'}
              className={`segmented-btn ${billing === 'annual' ? 'is-active' : ''}`}
              onClick={() => setBilling('annual')}
            >
              <span>Annual</span>
              <span className="segmented-save-tag">Save 2 months</span>
            </button>
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: '0.88rem', color: 'var(--slate-700)', fontWeight: 600 }}>
            <span>Branches</span>
            <div className="stepper" role="group" aria-label="Estimated branch count">
              <button type="button" className="stepper-btn" disabled={branchCount <= 1} onClick={() => setBranchCount((c) => Math.max(1, c - 1))}>−</button>
              <span className="stepper-value">{branchCount}</span>
              <button type="button" className="stepper-btn" disabled={branchCount >= 50} onClick={() => setBranchCount((c) => Math.min(50, c + 1))}>+</button>
            </div>
          </div>
        </div>

        <ErrorBanner message={error} />

        {loading ? (
          <LoadingState label="Loading subscription plans..." />
        ) : (
          <>
            <div className="plan-tier-grid" style={{ marginBottom: 40 }}>
              {plans.map((p) => {
                const effectiveBranches =
                  p.maxBranches !== null ? Math.min(branchCount, p.maxBranches) : branchCount;
                const exceedsPlanMax = p.maxBranches !== null && branchCount > p.maxBranches;
                const quote = getPlanQuote(p, billing, effectiveBranches);
                const accent = resolvePlanAccent(p.code, p.badgeColor);
                const highlights = PLAN_HIGHLIGHTS[p.code] ?? [
                  `Included: ${p.includedBranches} branch(es)`,
                  `Storage: ${formatStorageGb(storageLimitBytesOf(p))}`,
                  `Analytics: ${p.analyticsTier}`,
                  `Support: ${p.supportSlaLabel ?? p.supportLevel}`,
                ];
                const registerHref = `/register?plan=${encodeURIComponent(p.code)}&billing=${billing}&branches=${effectiveBranches}&preview=1`;

                return (
                  <article
                    key={p.id}
                    className={`plan-tier-card plan-tier-card-accent ${previewCode === p.code ? 'is-current' : ''}`}
                    style={{ cursor: 'pointer', '--plan-accent': accent.badgeBackground } as CSSProperties}
                    onClick={() => setPreviewCode(p.code)}
                  >
                    <div className="plan-card-header">
                      <div>
                        <div className="plan-card-eyebrow">{p.code.replace('_', ' ')}</div>
                        <h2 className="plan-card-title">{p.name}</h2>
                      </div>
                      <PlanBadge code={p.code} label={p.badgeLabel ?? p.name} color={p.badgeColor} />
                    </div>
                    <p className="plan-card-desc">{p.description || 'Complete gym operations platform.'}</p>

                    <div className="plan-price-row">
                      <div className="plan-price-main">
                        <span className="plan-price-amount">
                          {p.monthlyPriceCentavos !== null ? formatCentavos(quote.totalDueCentavos, p.currencyCode) : 'TBD'}
                        </span>
                        <span className="plan-price-unit">/ {billing === 'annual' ? 'year' : 'month'}</span>
                      </div>
                      <div className="plan-price-sub">
                        {exceedsPlanMax
                          ? `Max ${p.maxBranches} location${p.maxBranches === 1 ? '' : 's'} (self-serve cap)`
                          : billing === 'annual' && p.monthlyPriceCentavos !== null
                            ? `Effective ${formatCentavos(quote.effectiveMonthlyCentavos, p.currencyCode)}/mo · 12-mo lock`
                            : `${p.includedBranches} branch included${effectiveBranches > p.includedBranches ? ` + ${effectiveBranches - p.includedBranches} extra` : ''}`}
                      </div>
                      {billing === 'annual' && quote.annualSavingsCentavos > 0 && (
                        <span className="plan-savings-note">
                          Save {formatCentavos(quote.annualSavingsCentavos, p.currencyCode)}/yr
                        </span>
                      )}
                      <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', marginTop: 4 }}>
                        {quote.allowances.staffSeats} staff · {formatStorageGb(quote.allowances.storageBytes)} · {quote.allowances.smsMonthlyCredits} SMS/mo
                      </div>
                    </div>

                    <ul className="plan-spec-list">
                      {highlights.map((item) => (
                        <li key={item} className="plan-spec-item">
                          <Check size={15} strokeWidth={2.5} style={{ color: accent.checkColor }} aria-hidden="true" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="plan-card-footer">
                      <Link
                        to={registerHref}
                        className="btn btn-primary"
                        style={{ width: '100%', background: accent.badgeBackground, borderColor: 'transparent' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span>Preview {p.name}</span>
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>

            {previewPlan && (
              <section style={{ marginBottom: 36 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: 'var(--ink-950)' }}>
                      Interactive Studio Preview: {previewPlan.name}
                    </h2>
                    <p style={{ margin: '2px 0 0', fontSize: '0.86rem', color: 'var(--slate-600)' }}>
                      Sample demonstration workspace showing included and locked modules for this tier.
                    </p>
                  </div>
                  <div className="segmented-control" role="tablist" aria-label="Select plan to preview">
                    {plans.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        role="tab"
                        aria-selected={previewCode === p.code}
                        className={`segmented-btn ${previewCode === p.code ? 'is-active' : ''}`}
                        onClick={() => setPreviewCode(p.code)}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="studio-preview-frame">
                  <div className="studio-preview-chrome">
                    <div className="studio-window-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </div>
                    <span style={{ fontSize: '0.76rem', color: 'var(--slate-500)', fontWeight: 600 }}>
                      GYMPULSE Studio · Demonstration Data ({previewPlan.name})
                    </span>
                    <StatusChip tone="info" label="Demo Preview" />
                  </div>
                  <div className="studio-preview-body">
                    <aside className="studio-preview-sidebar">
                      <div style={{ padding: '4px 8px 12px', fontSize: '0.82rem', fontWeight: 800, letterSpacing: '0.04em' }}>
                        GYMPULSE <span style={{ color: 'var(--cyan-500)' }}>STUDIO</span>
                      </div>
                      {demoItems.map((item, idx) => (
                        <div
                          key={item.label}
                          className={`studio-preview-nav-item ${idx === 0 ? 'is-active' : ''} ${!item.enabled ? 'is-locked' : ''}`}
                        >
                          {item.enabled ? renderDemoIcon(item.icon) : <Lock size={13} aria-hidden="true" />}
                          <span>{item.label}</span>
                        </div>
                      ))}
                    </aside>
                    <div className="studio-preview-main">
                      <div className="studio-preview-kpis">
                        <div className="studio-preview-kpi">
                          <span>Active Members</span>
                          <strong>{previewPlan.code === 'enterprise' ? '4,820' : previewPlan.code === 'multi_branch' ? '940' : '248'}</strong>
                        </div>
                        <div className="studio-preview-kpi">
                          <span>Today Check-Ins</span>
                          <strong>{previewPlan.code === 'enterprise' ? '612' : previewPlan.code === 'multi_branch' ? '148' : '46'}</strong>
                        </div>
                        <div className="studio-preview-kpi">
                          <span>Monthly Revenue</span>
                          <strong>{previewPlan.code === 'enterprise' ? '₱1.82M' : previewPlan.code === 'multi_branch' ? '₱428K' : '₱142K'}</strong>
                        </div>
                      </div>
                      <div className="grid-2" style={{ gap: 10 }}>
                        <div className="studio-preview-kpi">
                          <span>Analytics Mode</span>
                          <strong style={{ fontSize: '0.92rem' }}>
                            {previewPlan.code === 'enterprise'
                              ? 'Advanced Insights & Profit'
                              : previewPlan.code === 'multi_branch'
                                ? 'Basic Multi-Branch Insights'
                                : 'One-Number Value Report'}
                          </strong>
                        </div>
                        <div className="studio-preview-kpi">
                          <span>Support SLA</span>
                          <strong style={{ fontSize: '0.92rem' }}>
                            {previewPlan.supportSlaLabel ?? previewPlan.supportLevel}
                          </strong>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {addons.length > 0 && (
              <section className="card">
                <h2 style={{ marginTop: 0, fontSize: '1.08rem' }}>Optional Add-Ons</h2>
                <p style={{ marginTop: 0, fontSize: '0.84rem', color: 'var(--slate-600)' }}>
                  Direct operational-cost add-ons (like SMS packs) are billed separately and excluded from the 10-month annual discount.
                </p>
                <div className="grid-2">
                  {addons.map((a) => (
                    <div key={a.id} style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface-subtle)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong>{a.name}</strong>
                        <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--ink-950)' }}>
                          {a.monthlyPriceCentavos !== null ? formatCentavos(a.monthlyPriceCentavos, a.currencyCode) : 'TBD'}
                        </span>
                      </div>
                      <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: 'var(--slate-600)' }}>
                        {a.description || a.addonType}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
