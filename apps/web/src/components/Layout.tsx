import type { BranchDto } from '@gympulse/shared';
import {
  Activity,
  BarChart3,
  Building2,
  CreditCard,
  DatabaseBackup,
  GitBranch,
  GitMerge,
  HardDrive,
  HelpCircle,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  ScrollText,
  Search,
  Server,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sun,
  Tags,
  Trophy,
  UserCog,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { apiRequest } from '../lib/api';
import { loadOfflineQueue } from '../lib/offline-queue';
import { BrandLogo } from './BrandLogo';
import { ConfirmDialog } from './ConfirmDialog';
import { VerifiedCheck } from './PlanBadge';

export function Layout({ children }: { children: ReactNode }) {
  const { auth, logout, selectedBranchId, setSelectedBranchId } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('gp_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [branches, setBranches] = useState<BranchDto[]>([]);
  const [quickSearch, setQuickSearch] = useState('');
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [offlineCount, setOfflineCount] = useState(() => loadOfflineQueue().length);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [subBannerStatus, setSubBannerStatus] = useState<{ status: string; planName: string } | null>(null);

  useEffect(() => {
    if (!auth || auth.role === 'super_admin' || !auth.organization) return;
    apiRequest<{ data: BranchDto[] }>('/branches?status=active')
      .then((res) => setBranches(res.data))
      .catch(() => setBranches([]));
  }, [auth]);

  useEffect(() => {
    if (!auth || (auth.role !== 'owner' && auth.role !== 'branch_manager') || !auth.organization) {
      setSubBannerStatus(null);
      return;
    }
    apiRequest<{ data: { subscription: { status: string; plan: { name: string } } } }>('/subscription')
      .then((res) => {
        const st = res.data.subscription.status;
        if (st === 'preview' || st === 'pending_payment') {
          setSubBannerStatus({ status: st, planName: res.data.subscription.plan.name });
        } else {
          setSubBannerStatus(null);
        }
      })
      .catch(() => setSubBannerStatus(null));
  }, [auth]);

  useEffect(() => {
    const syncNetwork = () => {
      setIsOnline(navigator.onLine);
      setOfflineCount(loadOfflineQueue().length);
    };
    window.addEventListener('online', syncNetwork);
    window.addEventListener('offline', syncNetwork);
    return () => {
      window.removeEventListener('online', syncNetwork);
      window.removeEventListener('offline', syncNetwork);
    };
  }, []);

  if (!auth) return null;

  const isSuperAdmin = auth.role === 'super_admin';
  const isOwner = auth.role === 'owner';
  const isManagerOrOwner = auth.role === 'owner' || auth.role === 'branch_manager';
  const subSummary = auth.subscription ?? null;
  const subEntitlements = subSummary?.entitlements ?? {};
  const hasBasicInsights = !subSummary || Boolean(subEntitlements.basic_insights || subEntitlements.advanced_analytics);
  const hasBrandGovernance = !subSummary || Boolean(subEntitlements.brand_governance);
  const hasAuditLog = !subSummary || Boolean(subEntitlements.standard_audit_log);
  const isSoloBranchCapped = subSummary?.maxBranches === 1;

  // Progressive disclosure: hide branch switcher when org has only 1 active branch.
  const showBranchSwitcher = !isSuperAdmin && branches.length > 1;

  const initials =
    auth.user.fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('') || 'U';

  const handleLogout = async () => {
    setConfirmLogoutOpen(false);
    await logout();
    navigate('/login');
  };

  const handleQuickSearch = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = quickSearch.trim();
    if (!trimmed) return;
    navigate(`/members?q=${encodeURIComponent(trimmed)}`);
    setQuickSearch('');
  };

  const toggleSidebarCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('gp_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <div
        className={`sidebar-backdrop ${menuOpen ? 'open' : ''}`}
        onClick={() => setMenuOpen(false)}
        aria-hidden="true"
      />

      <aside className={`sidebar ${isSuperAdmin ? 'sidebar-admin' : ''} ${sidebarCollapsed ? 'is-collapsed' : ''} ${menuOpen ? 'open' : ''}`}>
        <div className="brand-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: sidebarCollapsed ? 'center' : 'space-between', gap: 6 }}>
            <BrandLogo
              variant="dark"
              size={30}
              showWordmark={!sidebarCollapsed}
              motion="hover"
              subtitle={isSuperAdmin || sidebarCollapsed ? undefined : 'Studio · MVP'}
            />
            <button
              type="button"
              className="sidebar-collapse-btn"
              onClick={toggleSidebarCollapse}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
            <button
              type="button"
              className="btn-ghost mobile-menu-btn"
              style={{ border: 'none', padding: 4, minHeight: 32 }}
              onClick={() => setMenuOpen(false)}
              aria-label="Close navigation menu"
            >
              <X size={18} />
            </button>
          </div>
          {isSuperAdmin && (
            <div className="brand-sub" style={{ paddingLeft: 41, marginTop: 4 }}>
              <span className="admin-pill">Admin</span>
              <span>Platform Control</span>
            </div>
          )}
        </div>

        <nav className="nav-list" aria-label="Main navigation">
          {isSuperAdmin ? (
            <>
              <div className="nav-section-label">Control Plane</div>
              <NavLink to="/" end className="nav-link" onClick={() => setMenuOpen(false)}>
                <LayoutDashboard size={17} aria-hidden="true" />
                <span>Overview</span>
              </NavLink>
              <NavLink to="/admin/organizations" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Building2 size={17} aria-hidden="true" />
                <span>Organizations</span>
              </NavLink>
              <NavLink to="/admin/brands-verification" className="nav-link" onClick={() => setMenuOpen(false)}>
                <ShieldCheck size={17} aria-hidden="true" />
                <span>Brands & Verified</span>
              </NavLink>
              <NavLink to="/admin/config-center" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Settings2 size={17} aria-hidden="true" />
                <span>Config Engine</span>
              </NavLink>
              <NavLink to="/admin/analytics" className="nav-link" onClick={() => setMenuOpen(false)}>
                <BarChart3 size={17} aria-hidden="true" />
                <span>BI & Integrations</span>
              </NavLink>
              <div className="nav-section-label">Monetization & Storage</div>
              <NavLink to="/admin/subscriptions" className="nav-link" onClick={() => setMenuOpen(false)}>
                <CreditCard size={17} aria-hidden="true" />
                <span>Subscriptions</span>
              </NavLink>
              <NavLink to="/admin/storage" className="nav-link" onClick={() => setMenuOpen(false)}>
                <HardDrive size={17} aria-hidden="true" />
                <span>Storage & Deletion</span>
              </NavLink>
              <NavLink to="/admin/backups" className="nav-link" onClick={() => setMenuOpen(false)}>
                <DatabaseBackup size={17} aria-hidden="true" />
                <span>Backups & Recovery</span>
              </NavLink>
              <div className="nav-section-label">Governance & Security</div>
              <NavLink to="/admin/gymrank" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Trophy size={17} aria-hidden="true" />
                <span>GymRank</span>
              </NavLink>
              <NavLink to="/admin/config" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Sliders size={17} aria-hidden="true" />
                <span>Rank / Roles / Support</span>
              </NavLink>
              <NavLink to="/admin/system" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Server size={17} aria-hidden="true" />
                <span>System & RLS</span>
              </NavLink>
              <NavLink to="/admin/audit-logs" className="nav-link" onClick={() => setMenuOpen(false)}>
                <ScrollText size={17} aria-hidden="true" />
                <span>Platform Audit</span>
              </NavLink>
              <NavLink to="/admin/inspect" className="nav-link" onClick={() => setMenuOpen(false)}>
                <ShieldAlert size={17} aria-hidden="true" />
                <span>Audited Inspect</span>
              </NavLink>
            </>
          ) : (
            <>
              <div className="nav-section-label">Operations</div>
              <NavLink to="/" end className="nav-link" onClick={() => setMenuOpen(false)}>
                <LayoutDashboard size={17} aria-hidden="true" />
                <span>Dashboard</span>
              </NavLink>
              <NavLink to="/attendance" className="nav-link" onClick={() => setMenuOpen(false)}>
                <QrCode size={17} aria-hidden="true" />
                <span>Attendance & QR</span>
              </NavLink>
              <NavLink to="/members" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Users size={17} aria-hidden="true" />
                <span>Members & ID</span>
              </NavLink>
              <NavLink to="/memberships" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Tags size={17} aria-hidden="true" />
                <span>Plans & Freezes</span>
              </NavLink>
              <NavLink to="/subscription-monitoring" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Activity size={17} aria-hidden="true" />
                <span>Renewals & SMS</span>
              </NavLink>
              <NavLink to="/finance" className="nav-link" onClick={() => setMenuOpen(false)}>
                <CreditCard size={17} aria-hidden="true" />
                <span>Payments & Finance</span>
              </NavLink>
              {isManagerOrOwner && (
                <NavLink to="/analytics" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <BarChart3 size={17} aria-hidden="true" />
                  <span>{hasBasicInsights ? 'Insights' : 'Value Report'}</span>
                </NavLink>
              )}
              {isManagerOrOwner && (
                <NavLink to="/retention" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <Activity size={17} aria-hidden="true" />
                  <span>Retention & Recovery</span>
                </NavLink>
              )}
              <NavLink to="/gymrank" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Trophy size={17} aria-hidden="true" />
                <span>GymRank</span>
              </NavLink>
              {isManagerOrOwner && (
                <NavLink to="/notifications" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <MessageSquare size={17} aria-hidden="true" />
                  <span>SMS Reminders</span>
                </NavLink>
              )}

              <div className="nav-section-label">Studio Setup</div>
              {isManagerOrOwner && (
                <NavLink to="/onboarding" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <Activity size={17} aria-hidden="true" />
                  <span>Onboarding Wizard</span>
                </NavLink>
              )}
              <NavLink to="/branches" className="nav-link" onClick={() => setMenuOpen(false)}>
                <GitBranch size={17} aria-hidden="true" />
                <span>Branches</span>
                {isSoloBranchCapped && (
                  <span style={{ marginLeft: 'auto', fontSize: '0.68rem', color: 'var(--slate-400)', fontWeight: 700 }}>
                    1/1
                  </span>
                )}
              </NavLink>
              {isManagerOrOwner && (
                <NavLink to="/staff" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <UserCog size={17} aria-hidden="true" />
                  <span>Staff & Roles</span>
                </NavLink>
              )}
              <NavLink to="/organization" className="nav-link" onClick={() => setMenuOpen(false)}>
                <Building2 size={17} aria-hidden="true" />
                <span>Gym Profile</span>
              </NavLink>
              {isOwner && (
                <NavLink to="/relationships" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <GitMerge size={17} aria-hidden="true" />
                  <span>Franchise</span>
                  {!hasBrandGovernance && (
                    <Lock size={12} style={{ marginLeft: 'auto', color: 'var(--slate-400)' }} aria-hidden="true" />
                  )}
                </NavLink>
              )}
              {isManagerOrOwner && (
                <NavLink to="/subscription" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <CreditCard size={17} aria-hidden="true" />
                  <span>Subscription</span>
                </NavLink>
              )}
              {isManagerOrOwner && (
                <NavLink to="/data-management" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <HardDrive size={17} aria-hidden="true" />
                  <span>Data & Storage</span>
                </NavLink>
              )}
              {isManagerOrOwner && (
                <NavLink to="/audit-logs" className="nav-link" onClick={() => setMenuOpen(false)}>
                  <ScrollText size={17} aria-hidden="true" />
                  <span>Audit Log</span>
                  {!hasAuditLog && (
                    <Lock size={12} style={{ marginLeft: 'auto', color: 'var(--slate-400)' }} aria-hidden="true" />
                  )}
                </NavLink>
              )}
              <NavLink to="/help" className="nav-link" onClick={() => setMenuOpen(false)}>
                <HelpCircle size={17} aria-hidden="true" />
                <span>Help & Learn</span>
              </NavLink>
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-row">
            <span className="sidebar-avatar" aria-hidden="true">
              {initials}
            </span>
            <div className="sidebar-user-meta">
              <div className="sidebar-user-name">{auth.user.fullName}</div>
              <div className="sidebar-user-role">
                {auth.role.replace('_', ' ')} {isOwner ? '· full org' : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: '100%' }}
            onClick={() => setConfirmLogoutOpen(true)}
          >
            <LogOut size={15} aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="btn btn-secondary mobile-menu-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-label="Open navigation menu"
            >
              <Menu size={18} />
            </button>
            <span className="topbar-org-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                {isSuperAdmin ? 'Platform Control' : auth.organization?.name ?? 'GYMPULSE'}
              </span>
              {!isSuperAdmin && subSummary && (
                <VerifiedCheck
                  code={subSummary.planCode}
                  color={subSummary.badgeColor}
                  label={subSummary.planName}
                  size={18}
                />
              )}
            </span>
            {isSuperAdmin && (
              <span className="status-pill" style={{ background: 'var(--pulse-100)', color: 'var(--status-danger-ink)', borderColor: 'var(--status-danger-border)' }}>
                <ShieldCheck size={13} aria-hidden="true" />
                <span>RLS Guarded</span>
              </span>
            )}
          </div>

          <div className="topbar-right">
            {!isSuperAdmin && (
              <form className="topbar-search" onSubmit={handleQuickSearch} role="search">
                <span className="topbar-search-icon" aria-hidden="true">
                  <Search size={15} />
                </span>
                <input
                  type="search"
                  placeholder="Search member or ID..."
                  aria-label="Global member search"
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                />
              </form>
            )}

            {showBranchSwitcher && (
              <select
                id="branch-switcher"
                aria-label="Active branch filter"
                className="branch-select"
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
              >
                {auth.allBranches && <option value="ALL">All Branches</option>}
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            )}

            {!isSuperAdmin && (
              <span
                className={`status-pill ${isOnline && offlineCount === 0 ? 'status-pill-online' : 'status-pill-offline'}`}
                title={offlineCount > 0 ? `${offlineCount} offline scan(s) queued` : 'Network connection status'}
              >
                {isOnline ? <Wifi size={13} aria-hidden="true" /> : <WifiOff size={13} aria-hidden="true" />}
                <span>
                  {!isOnline
                    ? 'Offline'
                    : offlineCount > 0
                      ? `${offlineCount} Queued`
                      : 'Online'}
                </span>
              </span>
            )}

            {isSuperAdmin && (
              <span className="status-pill status-pill-online">
                <Activity size={13} aria-hidden="true" />
                <span>Live</span>
              </span>
            )}

            <button
              type="button"
              className="theme-toggle-btn"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-pressed={theme === 'dark'}
            >
              {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </button>
          </div>
        </header>

        {subBannerStatus && (
          <div
            role="status"
            style={{
              background: subBannerStatus.status === 'pending_payment' ? 'var(--status-warning-bg)' : 'var(--status-info-bg)',
              borderBottom: `1px solid ${subBannerStatus.status === 'pending_payment' ? 'var(--status-warning-border)' : 'var(--status-info-border)'}`,
              color: subBannerStatus.status === 'pending_payment' ? 'var(--status-warning-ink)' : 'var(--status-info-ink)',
              padding: '8px 20px',
              fontSize: '0.84rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <span>
              {subBannerStatus.status === 'pending_payment' ? (
                <><strong>Payment Pending Review:</strong> Your <strong>{subBannerStatus.planName}</strong> subscription is awaiting Super Admin confirmation. No paid charges have been settled yet.</>
              ) : (
                <><strong>Preview Mode:</strong> You are exploring <strong>{subBannerStatus.planName}</strong> before activation. Switch plans or submit payment anytime.</>
              )}
            </span>
            <Link to="/subscription" className="btn btn-primary btn-sm" style={{ textDecoration: 'none' }}>
              Manage Subscription
            </Link>
          </div>
        )}

        <main className="content">{children}</main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="mobile-bottom-nav" aria-label="Quick mobile navigation">
        {isSuperAdmin ? (
          <>
            <NavLink to="/" end className="mobile-nav-item">
              <LayoutDashboard size={19} aria-hidden="true" />
              <span>Overview</span>
            </NavLink>
            <NavLink to="/admin/organizations" className="mobile-nav-item">
              <Building2 size={19} aria-hidden="true" />
              <span>Gyms</span>
            </NavLink>
            <NavLink to="/admin/system" className="mobile-nav-item">
              <Server size={19} aria-hidden="true" />
              <span>System</span>
            </NavLink>
            <NavLink to="/admin/audit-logs" className="mobile-nav-item">
              <ScrollText size={19} aria-hidden="true" />
              <span>Audit</span>
            </NavLink>
          </>
        ) : (
          <>
            <NavLink to="/" end className="mobile-nav-item">
              <LayoutDashboard size={19} aria-hidden="true" />
              <span>Home</span>
            </NavLink>
            <NavLink to="/members" className="mobile-nav-item">
              <Users size={19} aria-hidden="true" />
              <span>Members</span>
            </NavLink>
            <NavLink to="/attendance" className="mobile-nav-item mobile-nav-item-center">
              <QrCode size={20} aria-hidden="true" />
              <span>Check-In</span>
            </NavLink>
            <NavLink to="/finance" className="mobile-nav-item">
              <CreditCard size={19} aria-hidden="true" />
              <span>Finance</span>
            </NavLink>
            <button
              type="button"
              className="mobile-nav-item"
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
              onClick={() => setMenuOpen(true)}
            >
              <Menu size={19} aria-hidden="true" />
              <span>More</span>
            </button>
          </>
        )}
      </nav>

      <ConfirmDialog
        open={confirmLogoutOpen}
        title="Sign out?"
        description={`Sign out of ${auth.user.fullName}'s session? Any unsaved changes on this page will be discarded.`}
        confirmLabel="Sign Out"
        danger
        onConfirm={() => void handleLogout()}
        onCancel={() => setConfirmLogoutOpen(false)}
      />
    </div>
  );
}
