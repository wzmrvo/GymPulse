import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { BrandPulseLoader } from './components/BrandLogo';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';

// Route-level code splitting (Phase 6.3 — keeps main entry chunk well under 500 kB)
const AdminAuditLogsPage = lazy(() => import('./pages/admin/AdminAuditLogsPage').then((m) => ({ default: m.AdminAuditLogsPage })));
const AdminBackupsPage = lazy(() => import('./pages/admin/AdminBackupsPage').then((m) => ({ default: m.AdminBackupsPage })));
const AdminBrandsVerificationPage = lazy(() => import('./pages/admin/AdminBrandsVerificationPage').then((m) => ({ default: m.AdminBrandsVerificationPage })));
const AdminConfigCenterPage = lazy(() => import('./pages/admin/AdminConfigCenterPage').then((m) => ({ default: m.AdminConfigCenterPage })));
const AdminOrganizationsPage = lazy(() => import('./pages/admin/AdminOrganizationsPage').then((m) => ({ default: m.AdminOrganizationsPage })));
const AdminOverviewPage = lazy(() => import('./pages/admin/AdminOverviewPage').then((m) => ({ default: m.AdminOverviewPage })));
const AdminPlatformAnalyticsPage = lazy(() => import('./pages/admin/AdminPlatformAnalyticsPage').then((m) => ({ default: m.AdminPlatformAnalyticsPage })));
const AdminPlatformConfigPage = lazy(() => import('./pages/admin/AdminPlatformConfigPage').then((m) => ({ default: m.AdminPlatformConfigPage })));
const AdminStorageDeletionPage = lazy(() => import('./pages/admin/AdminStorageDeletionPage').then((m) => ({ default: m.AdminStorageDeletionPage })));
const AdminSubscriptionsPage = lazy(() => import('./pages/admin/AdminSubscriptionsPage').then((m) => ({ default: m.AdminSubscriptionsPage })));
const AdminSystemPage = lazy(() => import('./pages/admin/AdminSystemPage').then((m) => ({ default: m.AdminSystemPage })));
const AdminInspectPage = lazy(() => import('./pages/AdminInspectPage').then((m) => ({ default: m.AdminInspectPage })));

const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const AttendancePage = lazy(() => import('./pages/AttendancePage').then((m) => ({ default: m.AttendancePage })));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })));
const BranchesPage = lazy(() => import('./pages/BranchesPage').then((m) => ({ default: m.BranchesPage })));
const DashboardShellPage = lazy(() => import('./pages/DashboardShellPage').then((m) => ({ default: m.DashboardShellPage })));
const DataManagementPage = lazy(() => import('./pages/DataManagementPage').then((m) => ({ default: m.DataManagementPage })));
const FinancePage = lazy(() => import('./pages/FinancePage').then((m) => ({ default: m.FinancePage })));
const GymRankPage = lazy(() => import('./pages/GymRankPage').then((m) => ({ default: m.GymRankPage })));
const HelpCenterPage = lazy(() => import('./pages/HelpCenterPage').then((m) => ({ default: m.HelpCenterPage })));
const KioskCheckInPage = lazy(() => import('./pages/KioskCheckInPage').then((m) => ({ default: m.KioskCheckInPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const MemberPortalPage = lazy(() => import('./pages/MemberPortalPage').then((m) => ({ default: m.MemberPortalPage })));
const MembersPage = lazy(() => import('./pages/MembersPage').then((m) => ({ default: m.MembersPage })));
const MembershipsPage = lazy(() => import('./pages/MembershipsPage').then((m) => ({ default: m.MembershipsPage })));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const OnboardingWizardPage = lazy(() => import('./pages/OnboardingWizardPage').then((m) => ({ default: m.OnboardingWizardPage })));
const OrganizationPage = lazy(() => import('./pages/OrganizationPage').then((m) => ({ default: m.OrganizationPage })));
const PublicGymDirectoryPage = lazy(() => import('./pages/PublicGymDirectoryPage').then((m) => ({ default: m.PublicGymDirectoryPage })));
const PublicGymProfilePage = lazy(() => import('./pages/PublicGymProfilePage').then((m) => ({ default: m.PublicGymProfilePage })));
const PublicPricingPreviewPage = lazy(() => import('./pages/PublicPricingPreviewPage').then((m) => ({ default: m.PublicPricingPreviewPage })));
const RegisterGymPage = lazy(() => import('./pages/RegisterGymPage').then((m) => ({ default: m.RegisterGymPage })));
const RelationshipsPage = lazy(() => import('./pages/RelationshipsPage').then((m) => ({ default: m.RelationshipsPage })));
const RetentionBiPage = lazy(() => import('./pages/RetentionBiPage').then((m) => ({ default: m.RetentionBiPage })));
const StaffPage = lazy(() => import('./pages/StaffPage').then((m) => ({ default: m.StaffPage })));
const SubscriptionPage = lazy(() => import('./pages/SubscriptionPage').then((m) => ({ default: m.SubscriptionPage })));
const SubscriptionMonitoringPage = lazy(() => import('./pages/SubscriptionMonitoringPage').then((m) => ({ default: m.SubscriptionMonitoringPage })));

function PageFallback() {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '48px 16px' }}>
      <BrandPulseLoader size={30} label="Loading view..." />
    </div>
  );
}

function ProtectedRoutes() {
  const { auth, loading } = useAuth();
  if (loading) {
    return (
      <div className="auth-page">
        <div className="auth-card" style={{ display: 'flex', justifyContent: 'center', padding: 40, maxWidth: 320 }}>
          <BrandPulseLoader size={34} label="Checking session..." />
        </div>
      </div>
    );
  }
  if (!auth) {
    return <Navigate to="/login" replace />;
  }

  const isSuperAdmin = auth.role === 'super_admin';

  return (
    <Layout>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          {isSuperAdmin ? (
            <>
              <Route path="/" element={<AdminOverviewPage />} />
              <Route path="/admin" element={<AdminOverviewPage />} />
              <Route path="/admin/organizations" element={<AdminOrganizationsPage />} />
              <Route path="/admin/brands-verification" element={<AdminBrandsVerificationPage />} />
              <Route path="/admin/config-center" element={<AdminConfigCenterPage />} />
              <Route path="/admin/analytics" element={<AdminPlatformAnalyticsPage />} />
              <Route path="/admin/subscriptions" element={<AdminSubscriptionsPage />} />
              <Route path="/admin/storage" element={<AdminStorageDeletionPage />} />
              <Route path="/admin/backups" element={<AdminBackupsPage />} />
              <Route path="/admin/gymrank" element={<GymRankPage />} />
              <Route path="/admin/config" element={<AdminPlatformConfigPage />} />
              <Route path="/admin/system" element={<AdminSystemPage />} />
              <Route path="/admin/audit-logs" element={<AdminAuditLogsPage />} />
              <Route path="/admin/inspect" element={<AdminInspectPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </>
          ) : (
            <>
              <Route path="/" element={<DashboardShellPage />} />
              <Route path="/attendance" element={<AttendancePage />} />
              <Route path="/members" element={<MembersPage />} />
              <Route path="/memberships" element={<MembershipsPage />} />
              <Route path="/subscription-monitoring" element={<SubscriptionMonitoringPage />} />
              <Route path="/finance" element={<FinancePage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/retention" element={<RetentionBiPage />} />
              <Route path="/gymrank" element={<GymRankPage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/organization" element={<OrganizationPage />} />
              <Route path="/relationships" element={<RelationshipsPage />} />
              <Route path="/subscription" element={<SubscriptionPage />} />
              <Route path="/onboarding" element={<OnboardingWizardPage />} />
              <Route path="/data-management" element={<DataManagementPage />} />
              <Route path="/branches" element={<BranchesPage />} />
              <Route path="/staff" element={<StaffPage />} />
              <Route path="/audit-logs" element={<AuditLogsPage />} />
              <Route path="/help" element={<HelpCenterPage />} />
              <Route path="/admin/*" element={<Navigate to="/" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </>
          )}
        </Routes>
      </Suspense>
    </Layout>
  );
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterGymPage />} />
            <Route path="/pricing" element={<PublicPricingPreviewPage />} />
            <Route path="/kiosk/:token" element={<KioskCheckInPage />} />
            <Route path="/portal" element={<MemberPortalPage />} />
            <Route path="/gyms" element={<PublicGymDirectoryPage />} />
            <Route path="/gyms/:slug" element={<PublicGymProfilePage />} />
            <Route path="/*" element={<ProtectedRoutes />} />
          </Routes>
        </Suspense>
      </ToastProvider>
    </AuthProvider>
  );
}
