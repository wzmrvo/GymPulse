import { Navigate, Route, Routes } from 'react-router-dom';
import { BrandPulseLoader } from './components/BrandLogo';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage';
import { AdminBackupsPage } from './pages/admin/AdminBackupsPage';
import { AdminBrandsVerificationPage } from './pages/admin/AdminBrandsVerificationPage';
import { AdminConfigCenterPage } from './pages/admin/AdminConfigCenterPage';
import { AdminOrganizationsPage } from './pages/admin/AdminOrganizationsPage';
import { AdminOverviewPage } from './pages/admin/AdminOverviewPage';
import { AdminPlatformAnalyticsPage } from './pages/admin/AdminPlatformAnalyticsPage';
import { AdminPlatformConfigPage } from './pages/admin/AdminPlatformConfigPage';
import { AdminStorageDeletionPage } from './pages/admin/AdminStorageDeletionPage';
import { AdminSubscriptionsPage } from './pages/admin/AdminSubscriptionsPage';
import { AdminSystemPage } from './pages/admin/AdminSystemPage';
import { AdminInspectPage } from './pages/AdminInspectPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AttendancePage } from './pages/AttendancePage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { BranchesPage } from './pages/BranchesPage';
import { DashboardShellPage } from './pages/DashboardShellPage';
import { DataManagementPage } from './pages/DataManagementPage';
import { FinancePage } from './pages/FinancePage';
import { GymRankPage } from './pages/GymRankPage';
import { HelpCenterPage } from './pages/HelpCenterPage';
import { KioskCheckInPage } from './pages/KioskCheckInPage';
import { LoginPage } from './pages/LoginPage';
import { MembersPage } from './pages/MembersPage';
import { MembershipsPage } from './pages/MembershipsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { OnboardingWizardPage } from './pages/OnboardingWizardPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { PublicGymDirectoryPage } from './pages/PublicGymDirectoryPage';
import { PublicGymProfilePage } from './pages/PublicGymProfilePage';
import { PublicPricingPreviewPage } from './pages/PublicPricingPreviewPage';
import { RegisterGymPage } from './pages/RegisterGymPage';
import { RelationshipsPage } from './pages/RelationshipsPage';
import { RetentionBiPage } from './pages/RetentionBiPage';
import { StaffPage } from './pages/StaffPage';
import { SubscriptionPage } from './pages/SubscriptionPage';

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
    </Layout>
  );
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterGymPage />} />
          <Route path="/pricing" element={<PublicPricingPreviewPage />} />
          <Route path="/kiosk/:token" element={<KioskCheckInPage />} />
          <Route path="/gyms" element={<PublicGymDirectoryPage />} />
          <Route path="/gyms/:slug" element={<PublicGymProfilePage />} />
          <Route path="/*" element={<ProtectedRoutes />} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  );
}
