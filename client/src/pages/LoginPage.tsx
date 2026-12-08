import React, { useState } from 'react';
import { Building2, Eye, EyeOff, FastForward, KeyRound, Lock, Shield, Sparkles } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../context/AuthContext';

const DEMO_ACCOUNTS = [
  { email: 'admin@invin.io', pass: 'Admin@123', role: 'Admin', desc: 'Full access, delete, users & billing' },
  { email: 'manager@invin.io', pass: 'Manager@123', role: 'Inventory Manager', desc: 'Catalog, codes, approvals, valuation' },
  { email: 'staff@invin.io', pass: 'Staff@123', role: 'Warehouse Staff', desc: 'Operational stock, scan, pick & pack (no cost)' },
  { email: 'auditor@invin.io', pass: 'Auditor@123', role: 'Auditor / Viewer', desc: 'Read-only catalog, financials & audit logs' },
];

export function LoginPage() {
  const { login, ssoLogin, registerCompany, companyName } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from || '/dashboard';

  const [mode, setMode] = useState<'existing' | 'create_company'>('existing');

  // Existing login state
  const [email, setEmail] = useState('admin@invin.io');
  const [password, setPassword] = useState('Admin@123');
  const [showPassword, setShowPassword] = useState(false);

  // Create Company Inventory state
  const [newCompanyName, setNewCompanyName] = useState('');
  const [warehouseName, setWarehouseName] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [inventoryMode, setInventoryMode] = useState<'existing' | 'fresh'>('existing');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await registerCompany({
        companyName: newCompanyName.trim(),
        adminName: adminName.trim(),
        email: adminEmail.trim(),
        password: adminPassword,
        currency,
        warehouseName: warehouseName.trim() || undefined,
        inventoryMode,
      });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Company creation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickRole = async (demoEmail: string, demoPass: string) => {
    setEmail(demoEmail);
    setPassword(demoPass);
    setError(null);
    setBusy(true);
    try {
      await login(demoEmail, demoPass);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSkipToDemo = () => handleQuickRole('admin@invin.io', 'Admin@123');

  const handleSso = async (provider: 'google' | 'okta' | 'azure_ad') => {
    setError(null);
    setBusy(true);
    try {
      await ssoLogin(provider, email);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SSO sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main
      style={{
        minBlockSize: '100dvb',
        display: 'grid',
        placeItems: 'center',
        padding: '1.5rem',
        background: 'var(--bg-canvas)',
      }}
    >
      <div
        style={{
          inlineSize: 'min(960px, 100%)',
          display: 'grid',
          gap: '1.5rem',
          gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))',
        }}
      >
        {/* Main Auth / Create Company Card */}
        <section className="card" aria-labelledby="signin-heading">
          <div className="flex-row" style={{ justifyContent: 'space-between', marginBlockEnd: '1rem' }}>
            <div className="flex-row">
              <BrandLogo size={42} />
              <div>
                <h1 id="signin-heading" style={{ margin: 0, fontSize: '1.3rem' }}>
                  {companyName}
                </h1>
                <p className="page-subtitle">Invin IMS • Multi-Warehouse Inventory</p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={handleSkipToDemo}
            >
              <FastForward size={14} aria-hidden="true" /> Skip Setup
            </button>
          </div>

          {/* Mode Tabs: Access Existing vs Create Company Inventory */}
          <div className="tabs-bar" role="tablist" aria-label="Workspace access mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'existing'}
              className="tab-btn"
              onClick={() => {
                setError(null);
                setMode('existing');
              }}
            >
              <span className="flex-row">
                <Lock size={15} aria-hidden="true" /> Access with Existing
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'create_company'}
              className="tab-btn"
              onClick={() => {
                setError(null);
                setMode('create_company');
              }}
            >
              <span className="flex-row">
                <Building2 size={15} aria-hidden="true" /> Create Company Inventory
              </span>
            </button>
          </div>

          {error ? (
            <div className="alert alert-danger" role="alert" style={{ marginBlockEnd: '1rem' }}>
              <span>{error}</span>
            </div>
          ) : null}

          {mode === 'existing' ? (
            <>
              <form onSubmit={handleSubmit}>
                <div className="field">
                  <label htmlFor="login-email">Work Email</label>
                  <input
                    id="login-email"
                    name="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    spellCheck={false}
                    required
                  />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label htmlFor="login-password">Password</label>
                    <Link to="/forgot-password" style={{ fontSize: '0.84rem' }}>
                      Forgot password?
                    </Link>
                  </div>
                  <div className="flex-row" style={{ flexWrap: 'nowrap' }}>
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                      style={{ flex: 1 }}
                    />
                    <button
                      type="button"
                      className="btn btn-icon"
                      aria-pressed={showPassword}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((s) => !s)}
                    >
                      {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy}
                  style={{ inlineSize: '100%' }}
                >
                  <Lock size={16} aria-hidden="true" />
                  {busy ? 'Signing in...' : 'Access Existing Workspace'}
                </button>
              </form>

              <div style={{ marginBlockStart: '1.25rem', paddingBlockStart: '1rem', borderBlockStart: '1px solid var(--border-color)' }}>
                <p className="hint" style={{ margin: '0 0 0.6rem' }}>
                  Enterprise Single Sign-On (uses email above):
                </p>
                <div className="flex-row">
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleSso('google')}>
                    <KeyRound size={14} aria-hidden="true" /> Google SSO
                  </button>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleSso('okta')}>
                    <Shield size={14} aria-hidden="true" /> Okta SAML
                  </button>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleSso('azure_ad')}>
                    Entra ID
                  </button>
                </div>
              </div>
            </>
          ) : (
            <form onSubmit={handleCreateCompany}>
              <div className="field">
                <label htmlFor="comp-name">Your Company Name *</label>
                <input
                  id="comp-name"
                  type="text"
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  placeholder="e.g., Nova Robotics Logistics"
                  required
                />
              </div>

              <div className="grid-2">
                <div className="field">
                  <label htmlFor="comp-wh">Primary Warehouse (Optional)</label>
                  <input
                    id="comp-wh"
                    type="text"
                    value={warehouseName}
                    onChange={(e) => setWarehouseName(e.target.value)}
                    placeholder="e.g., Central Depot"
                  />
                </div>
                <div className="field">
                  <label htmlFor="comp-curr">Currency</label>
                  <select
                    id="comp-curr"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="INR">INR (₹)</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label htmlFor="comp-inv-mode">Starting Catalog Option</label>
                <select
                  id="comp-inv-mode"
                  value={inventoryMode}
                  onChange={(e) => setInventoryMode(e.target.value as 'existing' | 'fresh')}
                >
                  <option value="existing">Access with Existing Sample Inventory</option>
                  <option value="fresh">Start with Fresh Empty Company Inventory</option>
                </select>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label htmlFor="comp-admin-name">Your Full Name *</label>
                  <input
                    id="comp-admin-name"
                    type="text"
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    autoComplete="name"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="comp-admin-email">Admin Email *</label>
                  <input
                    id="comp-admin-email"
                    type="email"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    autoComplete="email"
                    required
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="comp-admin-pass">Admin Password (8+ chars) *</label>
                <div className="flex-row" style={{ flexWrap: 'nowrap' }}>
                  <input
                    id="comp-admin-pass"
                    type={showAdminPassword ? 'text' : 'password'}
                    minLength={8}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn btn-icon"
                    aria-pressed={showAdminPassword}
                    aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowAdminPassword((s) => !s)}
                  >
                    {showAdminPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                  </button>
                </div>
              </div>

              <div className="flex-row">
                <button type="submit" className="btn btn-primary" disabled={busy} style={{ flex: 1 }}>
                  <Sparkles size={15} aria-hidden="true" />
                  {busy ? 'Creating Company...' : 'Create Company Inventory'}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setMode('existing');
                  }}
                >
                  Access Existing
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={handleSkipToDemo}
                >
                  Skip
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Role-Based Quick Demo Access */}
        <section className="card" aria-labelledby="demo-roles-heading">
          <h2 id="demo-roles-heading" style={{ marginTop: 0, fontSize: '1.15rem' }}>
            Access Existing via RBAC Demo Roles
          </h2>
          <p className="hint" style={{ marginBlockEnd: '1rem' }}>
            Skip custom setup or test all 4 database-enforced RBAC roles in one click:
          </p>
          <div style={{ display: 'grid', gap: '0.65rem' }}>
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => handleQuickRole(acc.email, acc.pass)}
                style={{
                  justifyContent: 'space-between',
                  textAlign: 'start',
                  padding: '0.7rem 0.9rem',
                  blockSize: 'auto',
                }}
              >
                <div>
                  <div style={{ fontWeight: 700 }}>{acc.role}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                    {acc.desc}
                  </div>
                </div>
                <span className="mono badge badge-neutral" style={{ fontSize: '0.72rem' }}>
                  {acc.email}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
