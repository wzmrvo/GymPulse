import { Building2, ShieldCheck } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { PasswordInput } from '../components/PasswordInput';
import { ErrorBanner, StatusChip } from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

const PLAN_NAMES: Record<string, string> = {
  solo_gym: 'Solo Gym',
  multi_branch: 'Multi-Branch',
  enterprise: 'Enterprise',
};

export function RegisterGymPage() {
  const { registerGym } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const selectedPlanCode = searchParams.get('plan') || undefined;
  const selectedBilling = (searchParams.get('billing') === 'annual' ? 'annual' : 'monthly') as 'monthly' | 'annual';
  const selectedBranches = Math.max(1, Number(searchParams.get('branches') || '1') || 1);
  const startInPreview = searchParams.get('preview') === '1' || Boolean(selectedPlanCode);

  // Stable idempotency key per registration page session to prevent duplicate org creation.
  const registrationKey = useMemo(() => `reg-${crypto.randomUUID()}`, []);

  const [form, setForm] = useState({
    orgName: '',
    mainBranchName: 'Main Branch',
    mainBranchCode: 'MAIN',
    fullName: '',
    email: '',
    password: '',
    timezone: 'Asia/Manila',
    currencyCode: 'PHP',
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await registerGym({
        ...form,
        ...(selectedPlanCode
          ? {
              planCode: selectedPlanCode,
              billingPeriod: selectedBilling,
              selectedBranchCount: selectedBranches,
              startInPreview,
              registrationKey,
            }
          : { registrationKey }),
      });
      navigate(selectedPlanCode ? '/subscription' : '/');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to register gym');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card" style={{ maxWidth: 520 }}>
        <div style={{ marginBottom: 12 }}>
          <BrandLogo variant="light" size={36} subtitle="FITNESS OPERATIONS SaaS" motion="reveal" />
        </div>
        <p className="page-subtitle" style={{ marginBottom: 14 }}>
          Creates your isolated gym organization and primary branch. No card required.
        </p>

        {selectedPlanCode && (
          <div style={{ marginBottom: 16, padding: 10, borderRadius: 8, background: '#eff6ff', border: '1px solid #bfdbfe', fontSize: '0.84rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div>
              <strong>{PLAN_NAMES[selectedPlanCode] ?? selectedPlanCode}</strong> · {selectedBilling} · {selectedBranches} branch(es)
              <div style={{ fontSize: '0.76rem', color: '#1e40af' }}>Starts in private preview mode (no charges)</div>
            </div>
            <Link to="/pricing" style={{ fontSize: '0.78rem', fontWeight: 600 }}>Change</Link>
          </div>
        )}

        <ErrorBanner message={error} />

        <form className="form-grid" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="reg-org">Gym Organization Name</label>
            <input
              id="reg-org"
              required
              minLength={2}
              placeholder="e.g., Iron Forge Gym"
              value={form.orgName}
              onChange={(e) => setForm({ ...form, orgName: e.target.value })}
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="reg-branch-name">Main Branch Name</label>
              <input
                id="reg-branch-name"
                required
                value={form.mainBranchName}
                onChange={(e) => setForm({ ...form, mainBranchName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="reg-branch-code">Branch Code</label>
              <input
                id="reg-branch-code"
                required
                maxLength={24}
                value={form.mainBranchCode}
                onChange={(e) => setForm({ ...form, mainBranchCode: e.target.value.toUpperCase() })}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="reg-name">Owner Full Name</label>
            <input
              id="reg-name"
              required
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-email">Owner Email</label>
            <input
              id="reg-email"
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="reg-pass">Password (min 10 chars, letter + number)</label>
            <PasswordInput
              id="reg-pass"
              required
              minLength={10}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="reg-tz">Timezone</label>
              <input
                id="reg-tz"
                required
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="reg-curr">Currency</label>
              <input
                id="reg-curr"
                required
                maxLength={3}
                value={form.currencyCode}
                onChange={(e) => setForm({ ...form, currencyCode: e.target.value.toUpperCase() })}
              />
            </div>
          </div>
          <button type="submit" className="btn btn-primary" style={{ marginTop: 4 }} disabled={submitting}>
            <Building2 size={16} aria-hidden="true" />
            <span>{submitting ? 'Creating Workspace...' : 'Create Gym Organization'}</span>
          </button>
        </form>

        <p style={{ marginTop: 18, marginBottom: 0, fontSize: '0.88rem', color: 'var(--slate-600)', textAlign: 'center' }}>
          Already have an account?{' '}
          <Link to="/login" style={{ fontWeight: 600 }}>Sign in</Link>
          {' · '}
          <Link to="/pricing" style={{ fontWeight: 600 }}>Compare Plans</Link>
        </p>

        <div className="auth-trust-row">
          <ShieldCheck size={13} aria-hidden="true" />
          <span>Strict single-org isolation</span>
          <StatusChip tone="info" label="Preview Safe" />
        </div>
      </div>
    </div>
  );
}
