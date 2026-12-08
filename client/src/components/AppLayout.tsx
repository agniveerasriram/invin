import React, { Suspense, lazy, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Bot,
  Box,
  Boxes,
  Building2,
  ClipboardCheck,
  FileText,
  FolderTree,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Moon,
  PackageCheck,
  PackagePlus,
  RotateCcw,
  ScanBarcode,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Sun,
  Truck,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ROLE_LABELS, type Permission } from '@shared/rbac';
import type { ProductDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { BrandLogo } from './BrandLogo';
import { ModalDialog } from './ModalDialog';
import { PageLoader } from './PageLoader';

const InventoryAssistant = lazy(() =>
  import('./InventoryAssistant').then((m) => ({ default: m.InventoryAssistant })),
);
const ScanIdentifyHub = lazy(() =>
  import('./ScanIdentifyHub').then((m) => ({ default: m.ScanIdentifyHub })),
);

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  permission?: Permission;
  anyPermissions?: Permission[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

interface NotificationItem {
  id: string;
  severity: 'warning' | 'danger' | 'info';
  title: string;
  detail: string;
  route: string;
}

export function AppLayout() {
  const { user, companyName, logout, can, canAny } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [routeLoading, setRouteLoading] = useState(false);

  // Global search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ProductDTO[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  // Theme preference
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>(() => {
    const saved = localStorage.getItem('invin-theme');
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });

  // Mobile drawer dialog
  const mobileDrawerRef = useRef<HTMLDialogElement>(null);
  const drawerId = useId();
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (theme === 'system') {
      document.documentElement.removeAttribute('data-theme');
      localStorage.removeItem('invin-theme');
    } else {
      document.documentElement.setAttribute('data-theme', theme);
      localStorage.setItem('invin-theme', theme);
    }
  }, [theme]);

  useEffect(() => {
    setSearchOpen(false);
    setNotifOpen(false);
    if (mobileDrawerRef.current?.open) {
      mobileDrawerRef.current.close();
      setDrawerOpen(false);
    }
    setRouteLoading(true);
    const t = setTimeout(() => setRouteLoading(false), 260);
    return () => clearTimeout(t);
  }, [location.pathname, location.search]);

  useEffect(() => {
    let active = true;
    apiRequest<{ notifications: NotificationItem[] }>('/api/dashboard')
      .then((d) => {
        if (active) setNotifications(d.notifications || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [location.pathname]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<{ products: ProductDTO[] }>(`/api/products?q=${encodeURIComponent(q)}`)
        .then((d) => setSearchResults(d.products.slice(0, 6)))
        .catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const navGroups: NavGroup[] = [
    {
      label: 'Operations',
      items: [
        { to: '/dashboard', label: 'Dashboard', icon: <LayoutDashboard size={17} aria-hidden="true" /> },
        { to: '/scan', label: 'Scan & Identify', icon: <ScanBarcode size={17} aria-hidden="true" /> },
      ],
    },
    {
      label: 'Inventory',
      items: [
        { to: '/inventory/products', label: 'Product Catalog', icon: <Boxes size={17} aria-hidden="true" />, permission: 'products:read' },
        { to: '/inventory/products/create', label: 'Add Product', icon: <PackagePlus size={17} aria-hidden="true" />, permission: 'products:create' },
        { to: '/inventory/categories', label: 'Categories', icon: <FolderTree size={17} aria-hidden="true" />, permission: 'products:read' },
        { to: '/inventory/adjustments', label: 'Adjustments & Counts', icon: <ClipboardCheck size={17} aria-hidden="true" />, permission: 'products:read' },
        { to: '/inventory/transfers', label: 'Transfers', icon: <ArrowLeftRight size={17} aria-hidden="true" />, permission: 'warehouses:read' },
      ],
    },
    {
      label: 'Orders & Fulfillment',
      items: [
        { to: '/orders/purchase-orders', label: 'Purchase Orders', icon: <ShoppingCart size={17} aria-hidden="true" />, permission: 'orders:read' },
        { to: '/orders/sales-orders', label: 'Sales Orders', icon: <Box size={17} aria-hidden="true" />, permission: 'orders:read' },
        { to: '/orders/receiving', label: 'Receiving (GRN)', icon: <PackageCheck size={17} aria-hidden="true" />, permission: 'orders:read' },
        { to: '/orders/returns', label: 'Returns (RMA)', icon: <RotateCcw size={17} aria-hidden="true" />, permission: 'orders:read' },
      ],
    },
    {
      label: 'Warehouses & Partners',
      items: [
        { to: '/warehouses/locations', label: 'Locations', icon: <Building2 size={17} aria-hidden="true" />, permission: 'warehouses:read' },
        { to: '/warehouses/bins', label: 'Bin Mapping', icon: <MapPin size={17} aria-hidden="true" />, permission: 'warehouses:read' },
        { to: '/partners/suppliers', label: 'Suppliers', icon: <Truck size={17} aria-hidden="true" />, permission: 'partners:read' },
        { to: '/partners/customers', label: 'Customers', icon: <Users size={17} aria-hidden="true" />, permission: 'partners:read' },
      ],
    },
    {
      label: 'Reports & Analytics',
      items: [
        { to: '/reports/valuation', label: 'Valuation & ABC', icon: <BarChart3 size={17} aria-hidden="true" />, permission: 'reports:financial' },
        { to: '/reports/movement', label: 'Stock Movement', icon: <ArrowLeftRight size={17} aria-hidden="true" />, permission: 'reports:movement' },
        { to: '/reports/audit-logs', label: 'Audit Logs', icon: <FileText size={17} aria-hidden="true" />, permission: 'reports:audit' },
      ],
    },
    {
      label: 'Administration',
      items: [
        { to: '/settings/users-roles', label: 'Users, Roles & Billing', icon: <ShieldCheck size={17} aria-hidden="true" />, permission: 'settings:users_roles' },
        { to: '/settings/integrations', label: 'Integrations', icon: <Webhook size={17} aria-hidden="true" />, permission: 'settings:integrations' },
        { to: '/settings/preferences', label: 'Preferences', icon: <SlidersHorizontal size={17} aria-hidden="true" />, anyPermissions: ['settings:preferences', 'settings:users_roles'] },
      ],
    },
  ];

  const renderSidebarNav = () => (
    <nav className="sidebar-nav" aria-label="Primary">
      {navGroups.map((group) => {
        const visibleItems = group.items.filter((item) => {
          if (item.permission) return can(item.permission);
          if (item.anyPermissions) return canAny(item.anyPermissions);
          return true;
        });
        if (visibleItems.length === 0) return null;
        return (
          <div key={group.label} className="nav-group">
            <p className="nav-group-label">{group.label}</p>
            <ul className="nav-list">
              {visibleItems.map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} className="nav-link">
                    {item.icon}
                    <span>{item.label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  const roleBadgeClass =
    user?.role === 'ADMIN'
      ? 'badge-purple'
      : user?.role === 'MANAGER'
        ? 'badge-info'
        : user?.role === 'STAFF'
          ? 'badge-success'
          : 'badge-warning';

  const cycleTheme = () => {
    setTheme((prev) => (prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system'));
  };

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      {/* Persistent Left Sidebar (Desktop) */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <BrandLogo size={36} />
          <div style={{ minInlineSize: 0 }}>
            <div className="brand-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {companyName}
            </div>
            <div className="brand-sub">Invin IMS • Multi-Warehouse</div>
          </div>
        </div>
        {renderSidebarNav()}
      </aside>

      {/* Mobile Navigation Drawer */}
      <dialog
        ref={mobileDrawerRef}
        id={drawerId}
        className="mobile-drawer"
        aria-label="Navigation menu"
        onClose={() => setDrawerOpen(false)}
      >
        <div className="sidebar-brand" style={{ justifyContent: 'space-between' }}>
          <div className="flex-row" style={{ minInlineSize: 0 }}>
            <BrandLogo size={32} />
            <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {companyName}
            </strong>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            aria-label="Close navigation menu"
            autoFocus
            onClick={() => mobileDrawerRef.current?.close()}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {renderSidebarNav()}
      </dialog>

      <div className="app-main-col">
        {/* Top Utility Bar */}
        <header className="topbar">
          <button
            type="button"
            className="btn btn-icon mobile-menu-btn"
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
            aria-controls={drawerId}
            onClick={() => {
              mobileDrawerRef.current?.showModal();
              setDrawerOpen(true);
            }}
          >
            <Menu size={18} aria-hidden="true" />
          </button>

          <search className="global-search-wrap">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (searchQuery.trim()) {
                  setSearchOpen(false);
                  navigate(`/inventory/products?q=${encodeURIComponent(searchQuery.trim())}`);
                }
              }}
            >
              <label htmlFor="global-sku-search" className="visually-hidden">
                Global search by product name, SKU, or barcode
              </label>
              <Search size={16} className="global-search-icon" aria-hidden="true" />
              <input
                id="global-sku-search"
                type="search"
                className="global-search-input"
                placeholder="Search Product Name, SKU, or Barcode..."
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setSearchOpen(false);
                }}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </form>

            {searchOpen && searchQuery.trim() ? (
              <div className="global-search-dropdown" role="region" aria-label="Search suggestions">
                {searchResults.length === 0 ? (
                  <div style={{ padding: '0.75rem 1rem', fontSize: '0.88rem', color: 'var(--text-muted)' }}>
                    No matches for “{searchQuery.trim()}”
                  </div>
                ) : (
                  searchResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        inlineSize: '100%',
                        padding: '0.6rem 0.9rem',
                        border: 0,
                        borderBlockEnd: '1px solid var(--border-color)',
                        background: 'transparent',
                        color: 'inherit',
                        textAlign: 'start',
                        cursor: 'pointer',
                      }}
                      onClick={() => {
                        setSearchOpen(false);
                        navigate(`/inventory/products/${item.id}`);
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{item.name}</div>
                        <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                          {item.sku} • {item.barcode ?? 'Unassigned'}
                        </div>
                      </div>
                      <span className="badge badge-neutral num">Avail: {item.total_available}</span>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </search>

          <div className="topbar-actions">
            <button
              type="button"
              className="btn"
              onClick={() => setAssistantOpen(true)}
            >
              <Bot size={16} aria-hidden="true" />
              <span>AI Assistant</span>
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setScanModalOpen(true)}
            >
              <ScanBarcode size={16} aria-hidden="true" />
              <span>Scan / Identify</span>
            </button>

            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-icon"
                aria-label={`Notifications (${notifications.length})`}
                aria-expanded={notifOpen}
                onClick={() => setNotifOpen((o) => !o)}
              >
                <Bell size={17} aria-hidden="true" />
                {notifications.length > 0 ? (
                  <span className="badge badge-danger" style={{ padding: '0.1rem 0.4rem', fontSize: '0.7rem' }}>
                    {notifications.length}
                  </span>
                ) : null}
              </button>

              {notifOpen ? (
                <div
                  className="global-search-dropdown"
                  style={{ insetInlineStart: 'auto', insetInlineEnd: 0, inlineSize: 'min(340px, 90dvw)' }}
                  role="region"
                  aria-label="Notifications"
                >
                  <div style={{ padding: '0.65rem 0.9rem', fontWeight: 700, borderBlockEnd: '1px solid var(--border-color)' }}>
                    Operational Alerts ({notifications.length})
                  </div>
                  {notifications.length === 0 ? (
                    <div style={{ padding: '0.85rem', fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                      All stock levels and queues are clear.
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        style={{
                          display: 'block',
                          inlineSize: '100%',
                          textAlign: 'start',
                          padding: '0.65rem 0.9rem',
                          border: 0,
                          borderBlockEnd: '1px solid var(--border-color)',
                          background: 'transparent',
                          color: 'inherit',
                          cursor: 'pointer',
                        }}
                        onClick={() => {
                          setNotifOpen(false);
                          navigate(n.route);
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>{n.title}</div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{n.detail}</div>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </div>

            <button
              type="button"
              className="btn btn-icon"
              aria-label={`Color theme: ${theme}. Click to cycle.`}
              onClick={cycleTheme}
            >
              {theme === 'dark' ? (
                <Moon size={17} aria-hidden="true" />
              ) : theme === 'light' ? (
                <Sun size={17} aria-hidden="true" />
              ) : (
                <Settings size={17} aria-hidden="true" />
              )}
            </button>

            {user ? (
              <div className="flex-row" style={{ paddingInlineStart: '0.25rem' }}>
                <div style={{ textAlign: 'end', lineHeight: 1.2 }}>
                  <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>{user.name}</div>
                  <span className={`badge ${roleBadgeClass}`} data-testid="user-role-badge">
                    {ROLE_LABELS[user.role]}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Sign out"
                  onClick={async () => {
                    await logout();
                    navigate('/login');
                  }}
                >
                  <LogOut size={15} aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </div>
        </header>

        <main id="main-content" className="main-content" tabIndex={-1}>
          {routeLoading ? (
            <div className="route-progress-bar" role="progressbar" aria-label="Loading next page" />
          ) : null}
          <Suspense fallback={<PageLoader label="Loading page..." />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Quick Scan & Identify Modal */}
      <ModalDialog
        open={scanModalOpen}
        onClose={() => setScanModalOpen(false)}
        title="Quick Scan & Identify"
        wide
      >
        {scanModalOpen ? (
          <Suspense fallback={<p className="hint">Loading barcode scanner...</p>}>
            <ScanIdentifyHub onDone={() => setScanModalOpen(false)} />
          </Suspense>
        ) : null}
      </ModalDialog>

      {/* AI Inventory Assistant Modal */}
      <ModalDialog
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        title="Inventory AI Assistant"
        wide
      >
        {assistantOpen ? (
          <Suspense fallback={<p className="hint">Loading AI assistant...</p>}>
            <InventoryAssistant onNavigateDone={() => setAssistantOpen(false)} />
          </Suspense>
        ) : null}
      </ModalDialog>
    </div>
  );
}
