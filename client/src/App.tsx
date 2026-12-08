import React, { Suspense, lazy, useEffect } from 'react';
import { ShieldAlert } from 'lucide-react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { Permission } from '@shared/rbac';
import { AppLayout } from './components/AppLayout';
import { PageLoader } from './components/PageLoader';
import { AuthProvider, useAuth } from './context/AuthContext';

const AdjustmentsPage = lazy(() => import('./pages/AdjustmentsPage').then((m) => ({ default: m.AdjustmentsPage })));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })));
const BinsPage = lazy(() => import('./pages/BinsPage').then((m) => ({ default: m.BinsPage })));
const CategoriesPage = lazy(() => import('./pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })));
const CreateProductPage = lazy(() => import('./pages/CreateProductPage').then((m) => ({ default: m.CreateProductPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const IntegrationsPage = lazy(() => import('./pages/IntegrationsPage').then((m) => ({ default: m.IntegrationsPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const MovementReportPage = lazy(() => import('./pages/MovementReportPage').then((m) => ({ default: m.MovementReportPage })));
const OrdersPage = lazy(() => import('./pages/OrdersPage').then((m) => ({ default: m.OrdersPage })));
const PartnersPage = lazy(() => import('./pages/PartnersPage').then((m) => ({ default: m.PartnersPage })));
const PreferencesPage = lazy(() => import('./pages/PreferencesPage').then((m) => ({ default: m.PreferencesPage })));
const ProductDetailPage = lazy(() => import('./pages/ProductDetailPage').then((m) => ({ default: m.ProductDetailPage })));
const ProductListPage = lazy(() => import('./pages/ProductListPage').then((m) => ({ default: m.ProductListPage })));
const ReceivingPage = lazy(() => import('./pages/ReceivingPage').then((m) => ({ default: m.ReceivingPage })));
const ReturnsPage = lazy(() => import('./pages/ReturnsPage').then((m) => ({ default: m.ReturnsPage })));
const ScanPage = lazy(() => import('./pages/ScanPage').then((m) => ({ default: m.ScanPage })));
const TransfersPage = lazy(() => import('./pages/TransfersPage').then((m) => ({ default: m.TransfersPage })));
const UsersRolesPage = lazy(() => import('./pages/UsersRolesPage').then((m) => ({ default: m.UsersRolesPage })));
const ValuationReportPage = lazy(() => import('./pages/ValuationReportPage').then((m) => ({ default: m.ValuationReportPage })));
const WarehousesPage = lazy(() => import('./pages/WarehousesPage').then((m) => ({ default: m.WarehousesPage })));

function RouteTitleUpdater() {
  const { pathname } = useLocation();
  const { companyName } = useAuth();
  useEffect(() => {
    const seg = pathname.split('/').filter(Boolean).slice(-1)[0] || 'Dashboard';
    const label = seg.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    document.title = `${label} | ${companyName || 'Invin IMS'}`;
  }, [pathname, companyName]);
  return null;
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return <PageLoader fullScreen label="Restoring workspace session..." />;
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  return <>{children}</>;
}

function RequirePermission({
  permission,
  anyOf,
  children,
}: {
  permission?: Permission;
  anyOf?: Permission[];
  children: React.ReactNode;
}) {
  const { can, canAny, user } = useAuth();
  const allowed = permission ? can(permission) : anyOf ? canAny(anyOf) : true;
  if (!allowed) {
    return (
      <section className="card" role="alert">
        <div className="flex-row" style={{ marginBlockEnd: '0.5rem' }}>
          <ShieldAlert size={20} style={{ color: 'var(--danger-fg)' }} aria-hidden="true" />
          <h1 style={{ margin: 0, fontSize: '1.25rem' }}>Access Restricted by RBAC Policy</h1>
        </div>
        <p className="hint">
          Your signed-in role (<strong>{user?.role}</strong>) does not have permission to access this
          module.
        </p>
        <Link to="/dashboard" className="btn btn-primary">
          Return to Dashboard
        </Link>
      </section>
    );
  }
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <RouteTitleUpdater />
        <Suspense fallback={<PageLoader fullScreen label="Loading workspace..." />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />

            <Route
              path="/"
              element={
                <RequireAuth>
                  <AppLayout />
                </RequireAuth>
              }
            >
              <Route index element={<Navigate to="/dashboard" replace />} />
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="scan" element={<ScanPage />} />

              {/* Inventory */}
              <Route path="inventory/products" element={<ProductListPage />} />
              <Route
                path="inventory/products/create"
                element={
                  <RequirePermission permission="products:create">
                    <CreateProductPage />
                  </RequirePermission>
                }
              />
              <Route
                path="inventory/create"
                element={
                  <RequirePermission permission="products:create">
                    <CreateProductPage />
                  </RequirePermission>
                }
              />
              <Route path="inventory/products/:id" element={<ProductDetailPage />} />
              <Route path="inventory/categories" element={<CategoriesPage />} />
              <Route path="inventory/adjustments" element={<AdjustmentsPage />} />
              <Route path="inventory/transfers" element={<TransfersPage />} />

              {/* Orders */}
              <Route path="orders/purchase-orders" element={<OrdersPage orderType="PURCHASE" />} />
              <Route path="orders/sales-orders" element={<OrdersPage orderType="SALES" />} />
              <Route path="orders/receiving" element={<ReceivingPage />} />
              <Route path="orders/returns" element={<ReturnsPage />} />

              {/* Warehouses & Partners */}
              <Route path="warehouses/locations" element={<WarehousesPage />} />
              <Route path="warehouses/bins" element={<BinsPage />} />
              <Route
                path="partners/suppliers"
                element={
                  <RequirePermission permission="partners:read">
                    <PartnersPage partnerType="SUPPLIER" />
                  </RequirePermission>
                }
              />
              <Route
                path="partners/customers"
                element={
                  <RequirePermission permission="partners:read">
                    <PartnersPage partnerType="CUSTOMER" />
                  </RequirePermission>
                }
              />

              {/* Reports */}
              <Route
                path="reports/valuation"
                element={
                  <RequirePermission permission="reports:financial">
                    <ValuationReportPage />
                  </RequirePermission>
                }
              />
              <Route
                path="reports/movement"
                element={
                  <RequirePermission permission="reports:movement">
                    <MovementReportPage />
                  </RequirePermission>
                }
              />
              <Route
                path="reports/audit-logs"
                element={
                  <RequirePermission permission="reports:audit">
                    <AuditLogsPage />
                  </RequirePermission>
                }
              />

              {/* Settings */}
              <Route
                path="settings/users-roles"
                element={
                  <RequirePermission permission="settings:users_roles">
                    <UsersRolesPage />
                  </RequirePermission>
                }
              />
              <Route
                path="settings/integrations"
                element={
                  <RequirePermission permission="settings:integrations">
                    <IntegrationsPage />
                  </RequirePermission>
                }
              />
              <Route
                path="settings/preferences"
                element={
                  <RequirePermission anyOf={['settings:preferences', 'settings:users_roles']}>
                    <PreferencesPage />
                  </RequirePermission>
                }
              />

              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
