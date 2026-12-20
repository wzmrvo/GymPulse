import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { LoadingState } from './components/StateViews';
import { ToastProvider } from './components/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage';
import { AdminOrganizationsPage } from './pages/admin/AdminOrganizationsPage';
import { AdminOverviewPage } from './pages/admin/AdminOverviewPage';
import { AdminSystemPage } from './pages/admin/AdminSystemPage';
import { AdminInspectPage } from './pages/AdminInspectPage';
import { AttendancePage } from './pages/AttendancePage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { BranchesPage } from './pages/BranchesPage';
import { DashboardShellPage } from './pages/DashboardShellPage';
import { FinancePage } from './pages/FinancePage';
import { GymRankPage } from './pages/GymRankPage';
import { HelpCenterPage } from './pages/HelpCenterPage';
import { KioskCheckInPage } from './pages/KioskCheckInPage';
import { LoginPage } from './pages/LoginPage';
import { MembersPage } from './pages/MembersPage';
import { MembershipsPage } from './pages/MembershipsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { RegisterGymPage } from './pages/RegisterGymPage';
import { StaffPage } from './pages/StaffPage';

function ProtectedRoutes() {
  const { auth, loading } = useAuth();
  if (loading) {
    return (
      <div className="auth-page">
        <div style={{ width: '100%', maxWidth: 680 }}>
          <LoadingState label="Checking session..." />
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
            <Route path="/gymrank" element={<GymRankPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/organization" element={<OrganizationPage />} />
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
          <Route path="/kiosk/:token" element={<KioskCheckInPage />} />
          <Route path="/*" element={<ProtectedRoutes />} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  );
}
