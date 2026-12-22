import { Activity, Lock, Moon, QrCode, ShieldCheck, Sun, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTheme } from '../context/ThemeContext';
import { BrandLogo } from './BrandLogo';

interface AuthSplitLayoutProps {
  heroEyebrow?: string;
  heroTitleWhite: string;
  heroTitleAccent: string;
  heroSubtitle: string;
  topLeft?: ReactNode;
  topRight?: ReactNode;
  formIcon: LucideIcon;
  formEyebrow: string;
  formTitle: string;
  formSubtitle: string;
  maxWidth?: number;
  trustText?: string;
  children: ReactNode;
}

const FEATURES = [
  { icon: ShieldCheck, label: 'Your Business Data Stays Private' },
  { icon: QrCode, label: 'Quick Check-In & Digital Member IDs' },
  { icon: Activity, label: "Know What's Happening in Your Gym" },
];

/**
 * Full-viewport split-screen authentication shell (deep navy architectural grid
 * left panel + crisp white form panel on the right; stacks cleanly on mobile).
 */
export function AuthSplitLayout({
  heroEyebrow = 'GYM MANAGEMENT PLATFORM',
  heroTitleWhite,
  heroTitleAccent,
  heroSubtitle,
  topLeft,
  topRight,
  formIcon: FormIcon,
  formEyebrow,
  formTitle,
  formSubtitle,
  maxWidth = 440,
  trustText = 'Private, protected workspace for your gym',
  children,
}: AuthSplitLayoutProps) {
  const { theme, toggleTheme } = useTheme();
  return (
    <div className="auth-split">
      {/* Left Architectural Brand Panel */}
      <aside className="auth-hero" aria-label="GYMPULSE Platform Overview">
        <div className="auth-hero-photo" aria-hidden="true" />
        <div className="auth-hero-grid" aria-hidden="true" />
        <div className="auth-hero-glow" aria-hidden="true" />

        <div className="auth-hero-inner">
          <div className="auth-hero-brand">
            <BrandLogo variant="dark" size={38} subtitle="Gym Business Operating System" motion="reveal" />
            <span className="auth-hero-badge">PLATFORM</span>
          </div>

          <div className="auth-hero-copy">
            <div className="auth-hero-eyebrow">
              <span className="auth-hero-eyebrow-dot" aria-hidden="true" />
              <span>{heroEyebrow}</span>
            </div>

            <h2 className="auth-hero-title">
              <span>{heroTitleWhite}</span>
              <span className="auth-hero-title-accent">{heroTitleAccent}</span>
            </h2>

            <p className="auth-hero-subtitle">{heroSubtitle}</p>

            <div className="auth-hero-showcase">
              <div className="auth-preview-card" aria-hidden="true">
                <div className="auth-preview-lines">
                  <span className="auth-preview-bar short" />
                  <span className="auth-preview-bar" />
                  <span className="auth-preview-bar med" />
                </div>
                <div className="auth-preview-footer">
                  <span className="auth-preview-dot" />
                  <span>Private Data</span>
                </div>
                <div className="auth-preview-seal">
                  <Lock size={16} strokeWidth={2.3} />
                  <span>VERIFIED</span>
                </div>
              </div>

              <ul className="auth-feature-list">
                {FEATURES.map(({ icon: Icon, label }) => (
                  <li key={label} className="auth-feature-item">
                    <span className="auth-feature-icon" aria-hidden="true">
                      <Icon size={14} strokeWidth={2.3} />
                    </span>
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="auth-hero-meta">
            <span>One organization per business</span>
            <span aria-hidden="true">·</span>
            <span>Built for growing gyms</span>
          </div>
        </div>
      </aside>

      {/* Right Crisp Form Panel */}
      <main className="auth-panel">
        <div className="auth-panel-topbar">
          <div>{topLeft}</div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            {topRight}
            <button
              type="button"
              className="theme-toggle-btn"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-pressed={theme === 'dark'}
            >
              {theme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
            </button>
          </div>
        </div>

        <div className="auth-panel-center">
          <div className="auth-panel-inner" style={{ maxWidth }}>
            <div className="auth-form-header">
              <div className="auth-form-icon" aria-hidden="true">
                <FormIcon size={20} strokeWidth={2} />
              </div>
              <div>
                <span className="auth-form-eyebrow">{formEyebrow}</span>
                <h1 className="auth-form-title">{formTitle}</h1>
              </div>
            </div>
            <p className="auth-form-subtitle">{formSubtitle}</p>

            {children}

            <div className="auth-trust-row">
              <Lock size={13} aria-hidden="true" />
              <span>{trustText}</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
