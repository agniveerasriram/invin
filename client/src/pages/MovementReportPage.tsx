import React, { useEffect, useState } from 'react';
import { apiRequest, formatCurrency, formatDateTime } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface VelocityItem {
  product_id: number;
  sku: string;
  name: string;
  category_name: string | null;
  current_on_hand: number;
  units_in: number;
  units_out: number;
  net_adjustments: number;
  turnover_ratio: number;
  velocity_tier: 'FAST' | 'STEADY' | 'SLOW';
}

interface LedgerTx {
  id: number;
  type: string;
  quantity_change: number;
  unit_cost: number | null;
  reason: string | null;
  reference_id: string | null;
  timestamp: string;
  sku: string;
  product_name: string;
  warehouse_code: string;
  user_name: string;
}

export function MovementReportPage() {
  const { can } = useAuth();
  const canReadCost = can('products:read_cost');

  const [days, setDays] = useState('30');
  const [velocity, setVelocity] = useState<VelocityItem[]>([]);
  const [transactions, setTransactions] = useState<LedgerTx[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ velocity: VelocityItem[]; transactions: LedgerTx[] }>(
      `/api/reports/movement?days=${days}`,
    )
      .then((d) => {
        setVelocity(d.velocity);
        setTransactions(d.transactions);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load movement report'));
  }, [days]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Stock Movement &amp; Turnover Velocity</h1>
          <p className="page-subtitle">
            Analyze fast-moving vs slow-moving SKUs and inspect period ledger activity.
          </p>
        </div>
        <select
          aria-label="Select date range"
          value={days}
          onChange={(e) => setDays(e.target.value)}
        >
          <option value="14">Last 14 Days</option>
          <option value="30">Last 30 Days</option>
          <option value="90">Last 90 Days</option>
        </select>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}

      <section className="card" style={{ marginBlockEnd: '1.25rem' }} aria-labelledby="vel-heading">
        <h2 id="vel-heading" style={{ marginTop: 0, fontSize: '1.1rem' }}>
          SKU Movement Velocity ({days}d)
        </h2>
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="vel-heading">
          <table>
            <thead>
              <tr>
                <th scope="col">SKU</th>
                <th scope="col">Product</th>
                <th scope="col">On Hand</th>
                <th scope="col">Units In</th>
                <th scope="col">Units Out</th>
                <th scope="col">Net Adjust</th>
                <th scope="col">Turnover</th>
                <th scope="col">Velocity Tier</th>
              </tr>
            </thead>
            <tbody>
              {velocity.map((v) => (
                <tr key={v.product_id}>
                  <th scope="row" className="mono">{v.sku}</th>
                  <td data-label="Product">{v.name}</td>
                  <td data-label="On Hand" className="num">{v.current_on_hand}</td>
                  <td data-label="In" className="num" style={{ color: 'var(--success-fg)' }}>+{v.units_in}</td>
                  <td data-label="Out" className="num" style={{ color: 'var(--danger-fg)' }}>-{v.units_out}</td>
                  <td data-label="Adjust" className="num">{v.net_adjustments}</td>
                  <td data-label="Turnover" className="num">{v.turnover_ratio}×</td>
                  <td data-label="Tier">
                    <span
                      className={`badge ${
                        v.velocity_tier === 'FAST'
                          ? 'badge-success'
                          : v.velocity_tier === 'STEADY'
                            ? 'badge-info'
                            : 'badge-neutral'
                      }`}
                    >
                      {v.velocity_tier}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card" aria-labelledby="mov-tx-heading">
        <h2 id="mov-tx-heading" style={{ marginTop: 0, fontSize: '1.1rem' }}>
          Transaction Feed
        </h2>
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="mov-tx-heading">
          <table>
            <thead>
              <tr>
                <th scope="col">Timestamp</th>
                <th scope="col">Type</th>
                <th scope="col">SKU</th>
                <th scope="col">Hub</th>
                <th scope="col">Delta</th>
                {canReadCost ? <th scope="col">Unit Cost</th> : null}
                <th scope="col">Reason / Ref</th>
                <th scope="col">Operator</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => (
                <tr key={t.id}>
                  <td>{formatDateTime(t.timestamp)}</td>
                  <td><span className="badge badge-neutral">{t.type}</span></td>
                  <td className="mono">{t.sku}</td>
                  <td className="mono">{t.warehouse_code}</td>
                  <td className="num">
                    <strong style={{ color: t.quantity_change >= 0 ? 'var(--success-fg)' : 'var(--danger-fg)' }}>
                      {t.quantity_change > 0 ? `+${t.quantity_change}` : t.quantity_change}
                    </strong>
                  </td>
                  {canReadCost ? (
                    <td className="num">{t.unit_cost !== null ? formatCurrency(t.unit_cost) : '—'}</td>
                  ) : null}
                  <td>{t.reference_id || t.reason || '—'}</td>
                  <td>{t.user_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
