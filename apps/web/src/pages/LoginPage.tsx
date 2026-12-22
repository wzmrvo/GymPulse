import { ArrowLeft, ArrowRight, Building2, LogIn } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthSplitLayout } from '../components/AuthSplitLayout';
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
    <AuthSplitLayout
      heroTitleWhite="Your gym operations."
      heroTitleAccent="Controlled at every step."
      heroSubtitle="One trusted workspace to manage members, QR attendance, finance, multi-branch teams, and platform governance."
      topLeft={
        <Link to="/pricing" className="auth-top-link">
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Plans & Pricing</span>
        </Link>
      }
      topRight={
        <Link to="/gyms" className="auth-top-link auth-top-link-muted">
          <span>Gym Directory</span>
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      }
      formIcon={LogIn}
      formEyebrow="WORKSPACE SIGN IN"
      formTitle="Sign in to GYMPULSE"
      formSubtitle="Enter your account credentials to open your gym organization or Super Admin console."
    >
      <ErrorBanner message={error} />

      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="login-email">Email Address</label>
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
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        <button type="submit" className="btn auth-btn-primary" disabled={submitting}>
          <LogIn size={16} aria-hidden="true" />
          <span>{submitting ? 'Signing in...' : 'Sign In & Enter Workspace'}</span>
        </button>
      </form>

      <div className="auth-divider">
        <span>New gym owner?</span>
      </div>

      <Link to="/register" className="auth-secondary-action">
        <Building2 size={15} aria-hidden="true" />
        <span>Sign Up & Create Gym Organization</span>
      </Link>
    </AuthSplitLayout>
  );
}
