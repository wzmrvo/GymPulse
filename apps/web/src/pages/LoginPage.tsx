import { Lock, LogIn } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { PasswordInput } from '../components/PasswordInput';
import { ErrorBanner } from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div style={{ marginBottom: 14 }}>
          <BrandLogo variant="light" size={40} subtitle="FITNESS OPERATIONS SaaS" motion="reveal" />
        </div>
        <p className="page-subtitle" style={{ marginBottom: 22 }}>
          Sign in to manage your gym organization or platform console.
        </p>

        <ErrorBanner message={error} />

        <form className="form-grid" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@yourgym.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="login-password">Password</label>
            <PasswordInput
              id="login-password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" style={{ marginTop: 4 }} disabled={submitting}>
            <LogIn size={16} aria-hidden="true" />
            <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
          </button>
        </form>

        <p style={{ marginTop: 18, marginBottom: 0, fontSize: '0.88rem', color: 'var(--slate-600)', textAlign: 'center' }}>
          New gym owner?{' '}
          <Link to="/register" style={{ fontWeight: 600 }}>
            Register your gym organization
          </Link>
          {' · '}
          <Link to="/pricing" style={{ fontWeight: 600 }}>
            Plans & Pricing
          </Link>
        </p>

        <div className="auth-trust-row">
          <Lock size={13} aria-hidden="true" />
          <span>Tenant-isolated sessions · PostgreSQL FORCE RLS</span>
        </div>
      </div>
    </div>
  );
}
