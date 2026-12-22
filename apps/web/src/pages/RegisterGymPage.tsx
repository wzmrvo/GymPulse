import { ArrowLeft, ArrowRight, Building2, Check, UserPlus } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthSplitLayout } from '../components/AuthSplitLayout';
import { PasswordInput } from '../components/PasswordInput';
import { ErrorBanner } from '../components/StateViews';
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

  const [step, setStep] = useState<1 | 2>(1);
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
    orgName: '',
    mainBranchName: 'Main Branch',
    mainBranchCode: 'MAIN',
    timezone: 'Asia/Manila',
    currencyCode: 'PHP',
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const hasMinLen = form.password.length >= 10;
  const hasLetter = /[A-Za-z]/.test(form.password);
  const hasNumber = /\d/.test(form.password);
  const passwordsMatch = form.confirmPassword.length > 0 && form.password === form.confirmPassword;

  const handleNextStep = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (form.fullName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (!hasMinLen || !hasLetter || !hasNumber) {
      setError('Password must be at least 10 characters and include at least one letter and one number.');
      return;
    }
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setStep(2);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (form.orgName.trim().length < 2) {
      setError('Gym organization name must be at least 2 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await registerGym({
        orgName: form.orgName.trim(),
        mainBranchName: form.mainBranchName.trim(),
        mainBranchCode: form.mainBranchCode.trim().toUpperCase(),
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        password: form.password,
        timezone: form.timezone.trim(),
        currencyCode: form.currencyCode.trim().toUpperCase(),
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
    <AuthSplitLayout
      heroEyebrow="OWNER ONBOARDING"
      heroTitleWhite="Launch your gym."
      heroTitleAccent="Scale every branch."
      heroSubtitle="Set up your owner account and isolated gym organization in under a minute. No payment card required to start."
      topLeft={
        <Link to="/login" className="auth-top-link">
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Return to sign in</span>
        </Link>
      }
      topRight={
        <Link to="/pricing" className="auth-top-link auth-top-link-muted">
          <span>Compare Plans</span>
        </Link>
      }
      formIcon={step === 1 ? UserPlus : Building2}
      formEyebrow={step === 1 ? 'STEP 1 OF 2 · SIGN UP' : 'STEP 2 OF 2 · CREATE ORGANIZATION'}
      formTitle={step === 1 ? 'Create owner account' : 'Set up your gym'}
      formSubtitle={
        step === 1
          ? 'This login manages your gym organization, staff permissions, and billing.'
          : 'Creates your isolated tenant workspace and primary branch. No card required.'
      }
      maxWidth={476}
      trustText="Strict single-org isolation · Free trial preview"
    >
      {/* Crisp 2-step indicator */}
      <ol className="auth-steps" aria-label="Registration steps">
        <li className={`auth-step ${step === 1 ? 'is-active' : 'is-done'}`}>
          <button
            type="button"
            className="auth-step-btn"
            onClick={() => {
              setError('');
              setStep(1);
            }}
          >
            <span className="auth-step-num" aria-hidden="true">
              {step > 1 ? <Check size={12} strokeWidth={3} /> : '1'}
            </span>
            <span>Your Account</span>
          </button>
        </li>
        <li className="auth-step-line" aria-hidden="true" />
        <li className={`auth-step ${step === 2 ? 'is-active' : ''}`}>
          <span className="auth-step-static">
            <span className="auth-step-num" aria-hidden="true">2</span>
            <span>Create Organization</span>
          </span>
        </li>
      </ol>

      {selectedPlanCode && (
        <div className="auth-plan-chip">
          <div>
            <strong>{PLAN_NAMES[selectedPlanCode] ?? selectedPlanCode}</strong>
            <span className="auth-plan-meta">
              {' '}· {selectedBilling} · {selectedBranches} branch(es)
            </span>
            <div className="auth-plan-note">Starts in private preview mode (no charges)</div>
          </div>
          <Link to="/pricing" className="auth-plan-change">
            Change
          </Link>
        </div>
      )}

      <ErrorBanner message={error} />

      {step === 1 ? (
        <form key="step-1" className="auth-form auth-step-pane" onSubmit={handleNextStep}>
          <div className="field">
            <label htmlFor="reg-name">Owner Full Name</label>
            <input
              id="reg-name"
              required
              autoComplete="name"
              placeholder="e.g., Juan Dela Cruz"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-email">Work Email</label>
            <input
              id="reg-email"
              type="email"
              required
              autoComplete="email"
              placeholder="owner@yourgym.com"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-pass">Password</label>
            <PasswordInput
              id="reg-pass"
              required
              minLength={10}
              autoComplete="new-password"
              placeholder="At least 10 characters"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
            <div className="auth-pw-rules" aria-live="polite">
              <span className={hasMinLen ? 'is-met' : ''}>10+ chars</span>
              <span className={hasLetter ? 'is-met' : ''}>1 letter</span>
              <span className={hasNumber ? 'is-met' : ''}>1 number</span>
            </div>
          </div>

          <div className="field">
            <label htmlFor="reg-confirm-pass">Confirm Password</label>
            <PasswordInput
              id="reg-confirm-pass"
              required
              minLength={10}
              autoComplete="new-password"
              placeholder="Re-enter password"
              value={form.confirmPassword}
              onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
            />
            {form.confirmPassword.length > 0 && !passwordsMatch && (
              <span className="auth-inline-error">Passwords do not match</span>
            )}
          </div>

          <button type="submit" className="btn auth-btn-primary">
            <span>Continue to Create Organization</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </form>
      ) : (
        <form key="step-2" className="auth-form auth-step-pane" onSubmit={handleSubmit}>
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

          <div className="auth-step-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={submitting}
              onClick={() => {
                setError('');
                setStep(1);
              }}
            >
              <ArrowLeft size={15} aria-hidden="true" />
              <span>Back</span>
            </button>
            <button type="submit" className="btn auth-btn-primary" disabled={submitting}>
              <Building2 size={16} aria-hidden="true" />
              <span>{submitting ? 'Creating Workspace...' : 'Create Gym Organization'}</span>
            </button>
          </div>
        </form>
      )}

      <div className="auth-divider">
        <span>Already have an account?</span>
      </div>

      <Link to="/login" className="auth-secondary-action">
        <span>Sign In to Existing Workspace</span>
      </Link>
    </AuthSplitLayout>
  );
}
