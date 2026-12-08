import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  Package,
  ScanBarcode,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ROLE_LABELS } from '@shared/rbac';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatCurrency, formatDateTime } from '../lib/api';

interface DashboardData {
  role: string;
  kpis: {
    total_units: number;
    active_skus: number;
    unassigned_barcodes: number;
    low_stock_count: number;
    pending_pos: number;
    pending_sos: number;
    pending_adjustments: number;
    pending_transfers: number;
    total_stock_value?: number;
    potential_revenue?: number;
  };
  lowStockItems: Array<{
    id: number;
    sku: string;
    name: string;
    category_name: string | null;
    reorder_point: number;
    total_available: number;
    unit_of_measure: string;
  }>;
  movementTrends: Array<{
    day: string;
    inbound: number;
    outbound: number;
    adjustments: number;
  }>;
  recentTransactions: Array<{
    id: number;
    type: string;
    quantity_change: number;
    reason: string | null;
    reference_id: string | null;
    timestamp: string;
    sku: string;
    product_name: string;
    warehouse_code: string;
    user_name: string;
  }>;
}

export function DashboardPage() {
  const { user, can, companyName, onboardingStatus, runCompanySetup, announce } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setupName, setSetupName] = useState('');
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupMsg, setSetupMsg] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<DashboardData>('/api/dashboard')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load dashboard'));
  }, []);

  if (error) return <div className="alert alert-danger">{error}</div>;
  if (!data) return <div className="card">Loading operational dashboard...</div>;

  const maxTrend = Math.max(
    10,
    ...data.movementTrends.flatMap((t) => [t.inbound, t.outbound, t.adjustments]),
  );

  const showOnboarding = onboardingStatus === 'PENDING' && can('settings:preferences');

  const handleSetupAction = async (action: 'CREATE_OR_RENAME' | 'SKIP' | 'ACCESS_EXISTING') => {
    setSetupBusy(true);
    setSetupMsg(null);
    try {
      await runCompanySetup({
        action,
        companyName: action === 'CREATE_OR_RENAME' ? setupName.trim() : undefined,
      });
      if (action === 'CREATE_OR_RENAME') {
        setSetupMsg(`Company inventory workspace named "${setupName.trim()}".`);
        announce(`Company named ${setupName.trim()}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update company setup');
    } finally {
      setSetupBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Operational Dashboard</h1>
          <p className="page-subtitle">
            <strong>{companyName}</strong> • Role: <strong>{user ? ROLE_LABELS[user.role] : ''}</strong>
          </p>
        </div>
        <div className="flex-row">
          <Link to="/scan" className="btn btn-primary">
            <ScanBarcode size={16} aria-hidden="true" /> Open Scanner
          </Link>
          {can('products:create') ? (
            <Link to="/inventory/products/create" className="btn">
              + Add Product
            </Link>
          ) : null}
        </div>
      </div>

      {setupMsg ? (
        <div className="alert alert-success" role="status" style={{ marginBlockEnd: '1rem' }}>
          {setupMsg}
        </div>
      ) : null}

      {showOnboarding ? (
        <section className="card onboarding-banner" aria-labelledby="company-setup-heading">
          <div className="flex-row" style={{ marginBlockEnd: '0.4rem' }}>
            <Building2 size={18} aria-hidden="true" />
            <h2 id="company-setup-heading" style={{ margin: 0, fontSize: '1.08rem' }}>
              Name Your Company Inventory
            </h2>
          </div>
          <p className="hint" style={{ margin: '0 0 0.75rem' }}>
            Create a custom company name for your inventory workspace, skip setup, or continue with the existing workspace.
          </p>
          <form
            className="flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              handleSetupAction('CREATE_OR_RENAME');
            }}
          >
            <label htmlFor="dash-company-name" className="visually-hidden">
              Company Name
            </label>
            <input
              id="dash-company-name"
              type="text"
              value={setupName}
              onChange={(e) => setSetupName(e.target.value)}
              placeholder="Enter your company name (e.g., Horizon Logistics)..."
              required
              style={{ flex: '1 1 260px' }}
            />
            <button type="submit" className="btn btn-primary" disabled={setupBusy || !setupName.trim()}>
              Save Company Name
            </button>
            <button
              type="button"
              className="btn"
              disabled={setupBusy}
              onClick={() => handleSetupAction('ACCESS_EXISTING')}
            >
              Access with Existing
            </button>
            <button
              type="button"
              className="btn"
              disabled={setupBusy}
              onClick={() => handleSetupAction('SKIP')}
            >
              Skip
            </button>
          </form>
        </section>
      ) : null}

      {/* Role-Customized KPI Grid */}
      <div className="kpi-grid">
        {data.kpis.total_stock_value !== undefined ? (
          <div className="kpi-card">
            <span className="kpi-label">Total Stock Value (Cost)</span>
            <span className="kpi-value">{formatCurrency(data.kpis.total_stock_value)}</span>
            <span className="hint">
              Retail potential: {formatCurrency(data.kpis.potential_revenue)}
            </span>
          </div>
        ) : null}

        <div className="kpi-card">
          <span className="kpi-label">Total Units On Hand</span>
          <span className="kpi-value">{data.kpis.total_units.toLocaleString()}</span>
          <span className="hint">{data.kpis.active_skus} active SKUs across hubs</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Low & Out-of-Stock Alerts</span>
          <span className="kpi-value" style={{ color: data.kpis.low_stock_count > 0 ? 'var(--warning-fg)' : undefined }}>
            {data.kpis.low_stock_count}
          </span>
          <span className="hint">{data.kpis.unassigned_barcodes} SKUs missing barcodes</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Pending Orders Pipeline</span>
          <span className="kpi-value">{data.kpis.pending_pos + data.kpis.pending_sos}</span>
          <span className="hint">
            {data.kpis.pending_pos} POs inbound • {data.kpis.pending_sos} SOs outbound
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Pending Queue Actions</span>
          <span className="kpi-value">
            {data.kpis.pending_adjustments + data.kpis.pending_transfers}
          </span>
          <span className="hint">
            {data.kpis.pending_adjustments} adjustments • {data.kpis.pending_transfers} transfers
          </span>
        </div>
      </div>

      <div className="grid-2" style={{ marginBlockEnd: '1.25rem' }}>
        {/* Stock Movement Trend Chart */}
        <section className="card" aria-labelledby="trend-heading">
          <div className="page-header" style={{ marginBlockEnd: '0.75rem' }}>
            <h2 id="trend-heading" style={{ margin: 0, fontSize: '1.1rem' }}>
              14-Day Stock Movement Trends
            </h2>
            <div className="flex-row" style={{ fontSize: '0.78rem' }}>
              <span className="badge badge-success">
                <ArrowUpRight size={13} aria-hidden="true" /> Inbound
              </span>
              <span className="badge badge-info">
                <ArrowDownRight size={13} aria-hidden="true" /> Outbound
              </span>
            </div>
          </div>

          <figure style={{ margin: 0 }}>
            <svg
              role="img"
              aria-label="14-day bar chart comparing daily inbound and outbound stock units"
              viewBox="0 0 560 200"
              style={{ inlineSize: '100%', blockSize: 'auto', display: 'block' }}
            >
              {data.movementTrends.length === 0 ? (
                <text x="280" y="100" textAnchor="middle" fill="currentColor" fontSize="14">
                  No movement recorded in the last 14 days
                </text>
              ) : (
                data.movementTrends.map((t, idx) => {
                  const groupW = 520 / Math.max(1, data.movementTrends.length);
                  const xBase = 24 + idx * groupW;
                  const barW = Math.min(18, groupW * 0.34);
                  const inH = (t.inbound / maxTrend) * 140;
                  const outH = (t.outbound / maxTrend) * 140;
                  return (
                    <g key={t.day}>
                      <rect
                        x={xBase}
                        y={162 - inH}
                        width={barW}
                        height={Math.max(2, inH)}
                        rx={3}
                        fill="#16a34a"
                      />
                      <rect
                        x={xBase + barW + 3}
                        y={162 - outH}
                        width={barW}
                        height={Math.max(2, outH)}
                        rx={3}
                        fill="#2563eb"
                      />
                      <text
                        x={xBase + barW}
                        y={184}
                        textAnchor="middle"
                        fill="currentColor"
                        fontSize="10"
                        opacity={0.75}
                      >
                        {t.day.slice(5)}
                      </text>
                    </g>
                  );
                })
              )}
            </svg>
            <figcaption className="hint" style={{ marginBlockStart: '0.5rem' }}>
              Daily unit volume across all active warehouses (green = inbound receipts/transfers, blue = outbound shipments).
            </figcaption>
          </figure>
        </section>

        {/* Low Stock Alert Widget */}
        <section className="card" aria-labelledby="lowstock-heading">
          <div className="page-header" style={{ marginBlockEnd: '0.75rem' }}>
            <h2 id="lowstock-heading" style={{ margin: 0, fontSize: '1.1rem' }}>
              <AlertTriangle size={17} aria-hidden="true" /> Low-Stock Reorder Alerts
            </h2>
            <Link to="/inventory/products?stockStatus=LOW_STOCK" className="btn btn-sm">
              View All
            </Link>
          </div>

          {data.lowStockItems.length === 0 ? (
            <p className="hint">All SKUs are currently above their reorder threshold.</p>
          ) : (
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th scope="col">SKU / Product</th>
                    <th scope="col">Available</th>
                    <th scope="col">Reorder At</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lowStockItems.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <Link to={`/inventory/products/${item.id}`} style={{ fontWeight: 600 }}>
                          {item.name}
                        </Link>
                        <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                          {item.sku}
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${item.total_available <= 0 ? 'badge-danger' : 'badge-warning'} num`}>
                          {item.total_available} {item.unit_of_measure}
                        </span>
                      </td>
                      <td className="num">{item.reorder_point}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Recent Immutable Stock Ledger */}
      <section className="card" aria-labelledby="recent-tx-heading">
        <div className="page-header" style={{ marginBlockEnd: '0.75rem' }}>
          <h2 id="recent-tx-heading" style={{ margin: 0, fontSize: '1.1rem' }}>
            <Package size={17} aria-hidden="true" /> Recent Stock Transactions
          </h2>
          <Link to="/reports/movement" className="btn btn-sm">
            Movement Report
          </Link>
        </div>

        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="recent-tx-heading">
          <table>
            <thead>
              <tr>
                <th scope="col">Timestamp</th>
                <th scope="col">Type</th>
                <th scope="col">SKU</th>
                <th scope="col">Product</th>
                <th scope="col">Hub</th>
                <th scope="col">Delta</th>
                <th scope="col">Reference</th>
                <th scope="col">Operator</th>
              </tr>
            </thead>
            <tbody>
              {data.recentTransactions.map((tx) => (
                <tr key={tx.id}>
                  <td data-label="Time">{formatDateTime(tx.timestamp)}</td>
                  <td data-label="Type">
                    <span className="badge badge-neutral">{tx.type}</span>
                  </td>
                  <td data-label="SKU" className="mono">{tx.sku}</td>
                  <td data-label="Product">{tx.product_name}</td>
                  <td data-label="Hub" className="mono">{tx.warehouse_code}</td>
                  <td data-label="Delta" className="num">
                    <strong style={{ color: tx.quantity_change >= 0 ? 'var(--success-fg)' : 'var(--danger-fg)' }}>
                      {tx.quantity_change > 0 ? `+${tx.quantity_change}` : tx.quantity_change}
                    </strong>
                  </td>
                  <td data-label="Reference" className="mono">{tx.reference_id || tx.reason || '—'}</td>
                  <td data-label="Operator">{tx.user_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
