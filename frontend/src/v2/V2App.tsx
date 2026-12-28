import React, { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { V2AppShell } from './components/layout/V2AppShell';
import { LoadingState } from './components/common/States';
import { ErrorBoundary } from './components/common/States';
import { ToastProvider } from './components/common/Toast';
import type { Role } from '../auth/tokens';

import './styles/v2-theme.css';
import './styles/v2-animations.css';
import './styles/v2-responsive.css';
import './styles/v2-premium.css';

// ── Lazy-loaded V2 pages ──────────────────────────────────────────────────────

const V2CustomDashboardPage = lazy(() => import('./pages/V2CustomDashboardPage'));
const V2DashboardPage     = lazy(() => import('./pages/V2DashboardPage'));
const V2DevicesPage       = lazy(() => import('./pages/V2DevicesPage'));
const V2DeviceDetailPage  = lazy(() => import('./pages/V2DeviceDetailPage'));
const V2AlarmsPage        = lazy(() => import('./pages/V2AlarmsPage'));
const V2TopologyPage      = lazy(() => import('./pages/V2TopologyPage'));
const V2KpiPage           = lazy(() => import('./pages/V2KpiPage'));
const V2KpiOperationsSummaryPage = lazy(() => import('./pages/V2KpiOperationsSummaryPage'));
const V2KpiDrilldownPage = lazy(() => import('./pages/V2KpiDrilldownPage'));
const V2ConfigPage        = lazy(() => import('./pages/V2ConfigPage'));
const V2HierarchyPage     = lazy(() => import('./pages/V2HierarchyPage'));
const V2TroubleshootPage  = lazy(() => import('./pages/V2TroubleshootPage'));
const V2ReportsPage       = lazy(() => import('./pages/V2ReportsPage'));
const V2NotificationsPage = lazy(() => import('./pages/V2NotificationsPage'));
const V2AdminPage         = lazy(() => import('./pages/V2AdminPage'));
const V2GroupsPage        = lazy(() => import('./pages/V2GroupsPage'));
const V2ProfilePage       = lazy(() => import('./pages/V2ProfilePage'));
const V2NotFoundPage      = lazy(() => import('./pages/V2NotFoundPage'));
const V2UnifiedOnboardingPage = lazy(() => import('./pages/V2UnifiedOnboardingPage'));
const V2ReleaseValidationPage = lazy(() => import('./pages/V2ReleaseValidationPage'));
const V2CompliancePage    = lazy(() => import('./pages/V2CompliancePage'));
const V2DiscoveryPage     = lazy(() => import('./pages/V2DiscoveryPage'));
// WO-014: Adaptive device parameter panels page (metadata-driven, role-aware)
const AdaptiveDeviceParameterPanelsPage = lazy(
  () => import('./pages/AdaptiveDeviceParameterPanelsPage'),
);
// Framework Operations Dashboard — live multi-vendor health, adapter status, guided failures
const V2FrameworkOperationsPage = lazy(() => import('./pages/V2FrameworkOperationsPage'));
// Security, API, and Audit Settings — zero-trust controls, RBAC mapping, credential vault
const V2SecurityAuditPage = lazy(() => import('./pages/V2SecurityAuditPage'));
// Product Definition Lifecycle — upload XML/XLS/JSON, validate, stage, activate, rollback
const V2ProductDefinitionPage = lazy(() => import('./pages/V2ProductDefinitionPage'));
// Descriptor Registry — 9-state lifecycle (Draft→Purged), maker-checker, delete guard, wireframe build
const V2DescriptorPage = lazy(() => import('./pages/V2DescriptorPage'));
const V2MibBuilderPage     = lazy(() => import('./pages/V2MibBuilderPage'));
const V2MibBuilderV2Page   = lazy(() => import('./pages/V2MibBuilderV2Page'));
const V2DeviceTypesPage    = lazy(() => import('./pages/V2DeviceTypesPage'));
// Pre-MIB Node View Designer — design sections/labels/index levels before MIB upload (PV-01→PV-12)
const V2NodeViewDesignerPage = lazy(() => import('./pages/V2NodeViewDesignerPage'));
// In-app documentation — search, PDF export, full page coverage
const V2DocsPage = lazy(() => import('./pages/V2DocsPage'));
// WO-045: AI Insights — predictions, self-healing, action history
const V2AiInsightsPage = lazy(() => import('./pages/V2AiInsightsPage'));

// ── Auth guard ────────────────────────────────────────────────────────────────

interface V2ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: Role[];
}

function V2ProtectedRoute({ children, allowedRoles }: V2ProtectedRouteProps) {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();

  if (isLoading) return <LoadingState fullPage label="Authenticating…" />;
  // Pass current location as state so LoginPage can redirect back after login
  if (!isAuthenticated) return <Navigate to="/login" replace state={{ from: location }} />;

  if (allowedRoles && user) {
    const normalize = (r: string) => r.charAt(0).toUpperCase() + r.slice(1).toLowerCase();
    const userRole = String(user.role).toLowerCase();
    // Match by: exact string, case-insensitive, or normalized (for simple single-word roles)
    const permitted = allowedRoles.some(
      (r) => r === user.role || r.toLowerCase() === userRole || normalize(r) === normalize(String(user.role))
    );
    if (!permitted) return <Navigate to="/v2/dashboard" replace />;
  }

  return <>{children}</>;
}

function V2Fallback() {
  return <LoadingState label="Loading page…" />;
}

// ── V2 Route Configuration ────────────────────────────────────────────────────

export function V2App() {
  return (
    <ToastProvider>
      <V2ProtectedRoute>
        <V2AppShell>
          <ErrorBoundary>
            <Suspense fallback={<V2Fallback />}>
              <Routes>
                <Route index element={<Navigate to="/v2/dashboard" replace />} />
                <Route path="dashboard"       element={<V2DashboardPage />} />
                <Route path="dashboards"      element={<V2CustomDashboardPage />} />
                <Route path="devices"         element={<V2DevicesPage />} />
                <Route path="devices/:id"     element={<V2DeviceDetailPage />} />
                <Route path="alarms"          element={<V2AlarmsPage />} />
                <Route path="topology"        element={<V2TopologyPage />} />
                <Route path="kpi"             element={<V2KpiPage />} />
                <Route path="kpi/operations"  element={<V2KpiOperationsSummaryPage />} />
                <Route path="kpi/drilldown"  element={<V2KpiDrilldownPage />} />
                <Route
                  path="config"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator']}>
                      <V2ConfigPage />
                    </V2ProtectedRoute>
                  }
                />
                <Route
                  path="hierarchy"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator']}>
                      <V2HierarchyPage />
                    </V2ProtectedRoute>
                  }
                />
                <Route
                  path="troubleshoot"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator']}>
                      <V2TroubleshootPage />
                    </V2ProtectedRoute>
                  }
                />
                <Route path="reports"       element={<V2ReportsPage />} />
                <Route
                  path="release-validation"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator']}>
                      <V2ReleaseValidationPage />
                    </V2ProtectedRoute>
                  }
                />
                <Route
                  path="compliance"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator']}>
                      <V2CompliancePage />
                    </V2ProtectedRoute>
                  }
                />
                <Route path="groups"        element={<V2GroupsPage />} />
                <Route
                  path="notifications"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin']}>
                      <V2NotificationsPage />
                    </V2ProtectedRoute>
                  }
                />
                <Route
                  path="admin"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin']}>
                      <V2AdminPage />
                    </V2ProtectedRoute>
                  }
                />
                <Route path="profile" element={<V2ProfilePage />} />
                <Route
                  path="onboarding"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator']}>
                      <V2UnifiedOnboardingPage />
                    </V2ProtectedRoute>
                  }
                />
                <Route path="discovery" element={<V2DiscoveryPage />} />
                <Route
                  path="device-types"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin']}>
                      <V2DeviceTypesPage />
                    </V2ProtectedRoute>
                  }
                />
                {/*
                  WO-014: Adaptive device parameter panels — mounted at
                  /v2/devices/:id/framework-parameters so it is a sub-route
                  of the existing device detail page and shares the same id param.
                  Only reachable when productDefinitionId is present on the device.
                */}
                <Route
                  path="devices/:id/framework-parameters"
                  element={<AdaptiveDeviceParameterPanelsPage />}
                />
                {/* Framework Operations Dashboard — multi-vendor health and guided failures */}
                <Route path="framework" element={<V2FrameworkOperationsPage />} />
                {/* Security, API, and Audit Settings — zero-trust, RBAC, vault */}
                <Route
                  path="security-audit"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator']}>
                      <V2SecurityAuditPage />
                    </V2ProtectedRoute>
                  }
                />
                {/* Product Definition Lifecycle — upload/validate/stage/activate/rollback */}
                <Route
                  path="product-definitions"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator', 'descriptor_admin', 'descriptor_author']}>
                      <V2ProductDefinitionPage />
                    </V2ProtectedRoute>
                  }
                />
                {/* Descriptor Registry — 9-state lifecycle, maker-checker, delete guard, wireframe build */}
                <Route
                  path="descriptors"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'Operator', 'descriptor_admin', 'descriptor_author']}>
                      <V2DescriptorPage />
                    </V2ProtectedRoute>
                  }
                />
                {/* Custom UI Builder v2 — device-look screens; the classic builder below is unchanged */}
                <Route
                  path="mib-builder-v2"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin']}>
                      <V2MibBuilderV2Page />
                    </V2ProtectedRoute>
                  }
                />
                <Route
                  path="mib-builder/*"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin']}>
                      <V2MibBuilderPage />
                    </V2ProtectedRoute>
                  }
                />
                {/* Pre-MIB Node View Designer — design sections/labels/index levels before MIB upload */}
                <Route
                  path="node-view-designer"
                  element={
                    <V2ProtectedRoute allowedRoles={['Admin', 'descriptor_admin']}>
                      <V2NodeViewDesignerPage />
                    </V2ProtectedRoute>
                  }
                />
                {/* In-app documentation — /v2/docs/:slug? */}
                <Route path="docs/:slug?" element={<V2DocsPage />} />
                {/* WO-045: AI Insights — predictions, self-healing, action history */}
                <Route path="ai-insights" element={<V2AiInsightsPage />} />
                <Route path="*" element={<V2NotFoundPage />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </V2AppShell>
      </V2ProtectedRoute>
    </ToastProvider>
  );
}
