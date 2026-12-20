import { Building2, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { PasswordInput } from '../components/PasswordInput';
import { ErrorBanner } from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

export function RegisterGymPage() {
  const { registerGym } = useAuth();
  const navigate = useNavigate();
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
      await registerGym(form);
      navigate('/');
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
          <BrandLogo variant="light" size={36} subtitle="FITNESS OPERATIONS SaaS" />
        </div>
        <p className="page-subtitle" style={{ marginBottom: 20 }}>
          Creates your isolated gym organization and primary branch. No card required.
        </p>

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
          <Link to="/login" style={{ fontWeight: 600 }}>
            Sign in
          </Link>
        </p>

        <div className="auth-trust-row">
          <ShieldCheck size={13} aria-hidden="true" />
          <span>Strict single-org isolation · Free S0 pilot tier</span>
        </div>
      </div>
    </div>
  );
}
