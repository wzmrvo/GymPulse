import {
  calculateSubscriptionQuote,
  formatCentavos,
  type SubscriptionAddonDto,
  type SubscriptionPlanDto,
} from '@gympulse/shared';
import {
  BadgeCheck,
  Building2,
  Check,
  Lock,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';

const FEATURE_ROWS: Array<[string, string]> = [
  ['core_operations', 'Members, QR Check-In, Payments & Digital Gym ID'],
  ['csv_export', 'CSV Data Export & Post-Expiry Retention'],
  ['public_profile', 'Public Gym Profile & Learning Center'],
  ['value_report_one_number', 'One-Number Value Report (Renewals Recovered)'],
  ['multi_branch_dashboard', 'Multi-Branch Dashboard & Consolidated View'],
  ['branch_member_transfers', 'Cross-Branch Member Transfers'],
  ['online_payments', 'Online Payments (GCash, Maya, QR Ph)'],
  ['promo_codes', 'Promo Codes & Win-Back Automations'],
  ['basic_insights', 'Basic Organization & Branch Insights'],
  ['standard_audit_log', 'Standard Audit-Log Access (30d / Unlimited)'],
  ['custom_roles', 'Configurable Custom Staff Role Profiles'],
  ['advanced_analytics', 'Advanced Financial Intelligence & Predictive Insights'],
  ['brand_governance', 'Brand, Chain & Franchise Governance'],
  ['cross_branch_memberships', 'Cross-Branch Memberships & API Access'],
];

const DEMO_SIDEBAR: Record<string, Array<{ label: string; enabled: boolean }>> = {
  solo_gym: [
    { label: 'Dashboard (1-Branch)', enabled: true },
    { label: 'Members, Plans & QR Check-In', enabled: true },
    { label: 'Today & Monthly Revenue', enabled: true },
    { label: 'One-Number Value Report', enabled: true },
    { label: 'Multi-Branch Comparison', enabled: false },
    { label: 'Online Payments & Promos', enabled: false },
    { label: 'Advanced Insights & API', enabled: false },
  ],
  multi_branch: [
    { label: 'Multi-Branch Dashboard', enabled: true },
    { label: 'Members, Transfers & QR Check-In', enabled: true },
    { label: 'Online Payments, Promos & Win-Back', enabled: true },
    { label: 'Basic Insights & Full Value Report', enabled: true },
    { label: '30-Day Audit Log & Custom Roles', enabled: true },
    { label: 'Brand / Franchise Governance', enabled: false },
    { label: 'API Access & Approval Workflows', enabled: false },
  ],
  enterprise: [
    { label: 'Consolidated Network Dashboard', enabled: true },
    { label: 'Cross-Branch Memberships & Transfers', enabled: true },
    { label: 'Advanced Insights & Operating Profit', enabled: true },
    { label: 'Unlimited Roles & Approval Workflows', enabled: true },
    { label: 'Unlimited Standard Audit Log', enabled: true },
    { label: 'Brand & Franchise Governance', enabled: true },
    { label: 'Scheduled Exports, API & Priority SLA', enabled: true },
  ],
};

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
        if (res.data.plans.length > 0) setPreviewCode(res.data.plans[0]!.code);
      })
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'Unable to load plans'))
      .finally(() => setLoading(false));
  }, []);

  const previewPlan = plans.find((p) => p.code === previewCode) ?? plans[0];

  return (
    <div style={{ minHeight: '100vh', background: 'var(--slate-50, #f8fafc)', padding: '24px 16px' }}>
      <div style={{ maxWidth: 1180, margin: '0 auto' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
          <BrandLogo variant="light" size={32} subtitle="Plans & Studio Preview" />
          <div style={{ display: 'flex', gap: 8 }}>
            <Link to="/gyms" className="btn btn-secondary btn-sm">Public Directory</Link>
            <Link to="/login" className="btn btn-secondary btn-sm">Sign In</Link>
          </div>
        </header>

        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <h1 style={{ margin: '0 0 8px', fontSize: '2rem', color: '#0B132B' }}>
            One Subscription Per Gym Organization
          </h1>
          <p style={{ margin: '0 auto', maxWidth: 680, color: 'var(--slate-600)' }}>
            Three transparent plans built for independent gyms, growing multi-branch businesses, and enterprise networks. Annual billing charges 10 months for 12 months of service (2 months free / ~16.7% savings).
          </p>
        </div>

        {/* Controls: Billing Toggle + Branch Calculator */}
        <div className="card" style={{ marginBottom: 22, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
          <div style={{ display: 'inline-flex', background: 'var(--slate-100, #f1f5f9)', padding: 4, borderRadius: 10, gap: 4 }}>
            <button
              type="button"
              className={`btn btn-sm ${billing === 'monthly' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setBilling('monthly')}
            >
              Monthly
            </button>
            <button
              type="button"
              className={`btn btn-sm ${billing === 'annual' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setBilling('annual')}
            >
              Annual (Save 2 Months)
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <label htmlFor="calc-branches" style={{ fontSize: '0.88rem', fontWeight: 600 }}>
              Estimated Branches:
            </label>
            <input
              id="calc-branches"
              type="number"
              min={1}
              max={50}
              value={branchCount}
              onChange={(e) => setBranchCount(Math.max(1, Number(e.target.value) || 1))}
              style={{ width: 72 }}
            />
          </div>

          <StatusChip tone="warning" label="Provisional pricing — configurable via Super Admin" />
        </div>

        <ErrorBanner message={error} />
        {loading && <LoadingState label="Loading subscription plans..." />}

        {/* 3-Plan Grid */}
        {plans.length > 0 && (
          <div className="grid-3" style={{ marginBottom: 28, alignItems: 'stretch' }}>
            {plans.map((p) => {
              const effectiveBranches = p.maxBranches !== null ? Math.min(branchCount, p.maxBranches) : branchCount;
              const quote = calculateSubscriptionQuote({
                monthlyBaseCentavos: p.monthlyPriceCentavos,
                annualBaseCentavos: p.annualPriceCentavos,
                includedBranches: p.includedBranches,
                extraBranchMonthlyCentavos: p.additionalBranchPriceCentavos,
                extraBranchAnnualCentavos: p.additionalBranchAnnualCentavos,
                billingPeriod: billing,
                branchCount: effectiveBranches,
                currencyCode: p.currencyCode,
              });
              const isSelected = previewCode === p.code;
              return (
                <div
                  key={p.id}
                  className="card"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    border: isSelected ? `2px solid ${p.badgeColor ?? '#0066FF'}` : '1px solid var(--slate-200)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <strong style={{ fontSize: '1.15rem' }}>{p.name}</strong>
                    {p.pricingStatus === 'provisional' && <StatusChip tone="warning" label="Provisional" />}
                  </div>
                  <p style={{ margin: '0 0 14px', fontSize: '0.84rem', color: 'var(--slate-600)', minHeight: 38 }}>
                    {p.description}
                  </p>

                  <div style={{ marginBottom: 14 }}>
                    <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#0B132B' }}>
                      {formatCentavos(quote.totalDueCentavos, p.currencyCode)}
                      <span style={{ fontSize: '0.86rem', fontWeight: 500, color: 'var(--slate-500)' }}>
                        /{billing === 'annual' ? 'year' : 'month'}
                      </span>
                    </div>
                    {billing === 'annual' && (
                      <div style={{ fontSize: '0.82rem', color: 'var(--slate-600)', marginTop: 4 }}>
                        Effective {formatCentavos(quote.effectiveMonthlyCentavos, p.currencyCode)}/mo ·{' '}
                        <strong style={{ color: '#0f766e' }}>Save {formatCentavos(quote.annualSavingsCentavos, p.currencyCode)}/yr</strong> (price locked 12 mo)
                      </div>
                    )}
                    <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)', marginTop: 4 }}>
                      {p.includedBranches} included branch(es)
                      {p.additionalBranchPriceCentavos !== null && (
                        <> · +{formatCentavos(p.additionalBranchPriceCentavos, p.currencyCode)}/mo per extra branch (provisional)</>
                      )}
                      {p.maxBranches === 1 && ' · Single-location plan'}
                    </div>
                    {p.supportSlaLabel && (
                      <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)', marginTop: 2 }}>
                        Support: {p.supportSlaLabel}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'grid', gap: 6, marginBottom: 16, flex: 1 }}>
                    {FEATURE_ROWS.map(([key, label]) => {
                      const ok = Boolean(p.entitlements[key]);
                      return (
                        <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', color: ok ? 'var(--slate-800)' : 'var(--slate-400)' }}>
                          {ok ? <Check size={14} style={{ color: '#0f766e', flexShrink: 0 }} /> : <X size={14} style={{ flexShrink: 0 }} />}
                          <span>{label}</span>
                        </div>
                      );
                    })}
                  </div>

                  <div style={{ display: 'grid', gap: 8 }}>
                    <Link
                      to={`/register?plan=${encodeURIComponent(p.code)}&billing=${billing}&branches=${effectiveBranches}&preview=1`}
                      className="btn btn-primary"
                      style={{ textAlign: 'center', justifyContent: 'center' }}
                    >
                      Start with {p.name} (Preview First)
                    </Link>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPreviewCode(p.code)}>
                      <Sparkles size={13} aria-hidden="true" /> Preview Studio Workspace
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Interactive Demo Gym Owner Studio Preview */}
        {previewPlan && (
          <div className="card" style={{ marginBottom: 24 }}>
            <div className="page-header" style={{ marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Building2 size={18} aria-hidden="true" />
                  <span>Gym Owner Studio Preview — {previewPlan.name}</span>
                </h2>
                <p className="page-subtitle" style={{ marginBottom: 0 }}>
                  Demonstration data only — zero real customer records, SMS sends, or payment charges.
                </p>
              </div>
              <StatusChip tone="info" label="DEMO PREVIEW" />
            </div>

            <div className="grid-2">
              <div style={{ background: '#0B132B', color: '#fff', borderRadius: 12, padding: 16 }}>
                <div style={{ fontSize: '0.72rem', letterSpacing: 1, textTransform: 'uppercase', color: '#00D8FF', marginBottom: 10 }}>
                  Simulated Navigation ({previewPlan.name})
                </div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {(DEMO_SIDEBAR[previewPlan.code] ?? DEMO_SIDEBAR.solo_gym!).map((item) => (
                    <div
                      key={item.label}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: item.enabled ? 'rgba(0, 216, 255, 0.12)' : 'rgba(255,255,255,0.04)',
                        color: item.enabled ? '#fff' : '#94a3b8',
                        fontSize: '0.84rem',
                      }}
                    >
                      <span>{item.label}</span>
                      {item.enabled ? <Check size={14} style={{ color: '#00D8FF' }} /> : <Lock size={13} />}
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gap: 12 }}>
                <div style={{ padding: 14, borderRadius: 10, border: '1px solid var(--slate-200)', background: '#fff' }}>
                  <div style={{ fontSize: '0.76rem', color: 'var(--slate-500)', fontWeight: 700, textTransform: 'uppercase' }}>
                    Sample KPI Snapshot (Demo Data)
                  </div>
                  <div className="grid-2" style={{ marginTop: 10, gap: 10 }}>
                    <div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>Renewals Recovered</div>
                      <div style={{ fontSize: '1.35rem', fontWeight: 800 }}>18</div>
                    </div>
                    <div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>Active Branches Shown</div>
                      <div style={{ fontSize: '1.35rem', fontWeight: 800 }}>
                        {previewPlan.code === 'solo_gym' ? 1 : previewPlan.code === 'multi_branch' ? Math.max(2, branchCount) : Math.max(5, branchCount)}
                      </div>
                    </div>
                  </div>
                </div>
                <div style={{ padding: 12, borderRadius: 10, background: '#eff6ff', border: '1px solid #bfdbfe', fontSize: '0.82rem', color: '#1e3a8a', display: 'flex', gap: 8 }}>
                  <BadgeCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    <strong>Subscription Badge ≠ Business Verification:</strong> Upgrading to Enterprise does not grant a GYMPULSE Verified badge. Verification is reviewed independently by Super Admin.
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Add-ons summary */}
        {addons.length > 0 && (
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Optional Add-Ons (Configured Separately)</h2>
            <p style={{ marginTop: 0, fontSize: '0.82rem', color: 'var(--slate-600)' }}>
              Direct operational-cost add-ons (such as SMS packs) are excluded from annual billing discounts.
            </p>
            <div className="grid-2">
              {addons.map((a) => (
                <div key={a.id} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--slate-200)' }}>
                  <div style={{ fontWeight: 700 }}>{a.name}</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--slate-600)', marginTop: 4 }}>{a.description}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)', marginTop: 6 }}>
                    {a.monthlyPriceCentavos !== null ? formatCentavos(a.monthlyPriceCentavos, a.currencyCode) : 'Price TBD (Super Admin configurable)'} · {a.billingFrequency}
                    {!a.annualDiscountEligible && ' · No annual discount'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
