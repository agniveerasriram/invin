import React, { useEffect, useState } from 'react';
import { apiRequest, formatCurrency, formatDateTime } from '../lib/api';

interface AuditLogRow {
  id: number;
  user_email: string;
  user_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

interface StockLedgerRow {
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
  user_email: string;
  user_role: string;
}

export function AuditLogsPage() {
  const [tab, setTab] = useState<'audit' | 'ledger'>('audit');
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [stockLedger, setStockLedger] = useState<StockLedgerRow[]>([]);
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ auditLogs: AuditLogRow[]; stockLedger: StockLedgerRow[] }>(
      `/api/reports/audit-logs?entityType=${entityFilter}`,
    )
      .then((d) => {
        setAuditLogs(d.auditLogs);
        setStockLedger(d.stockLedger);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load audit logs'));
  }, [entityFilter]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Immutable Audit Trail &amp; Stock Ledger</h1>
          <p className="page-subtitle">
            Append-only PostgreSQL trigger-protected logs of every stock movement, RBAC change, and approval.
          </p>
        </div>
        {tab === 'audit' ? (
          <select
            aria-label="Filter audit logs by entity type"
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
          >
            <option value="ALL">All Entities</option>
            <option value="product">Products</option>
            <option value="inventory_level">Inventory Levels</option>
            <option value="order">Orders</option>
            <option value="stock_adjustment">Adjustments</option>
            <option value="stock_transfer">Transfers</option>
            <option value="user">Users &amp; Auth</option>
          </select>
        ) : null}
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}

      <div className="tabs-bar" role="tablist" aria-label="Audit log views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'audit'}
          className="tab-btn"
          onClick={() => setTab('audit')}
        >
          System &amp; Security Audit Trail ({auditLogs.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ledger'}
          className="tab-btn"
          onClick={() => setTab('ledger')}
        >
          Immutable Stock Ledger ({stockLedger.length})
        </button>
      </div>

      {tab === 'audit' ? (
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="System audit logs">
          <table>
            <thead>
              <tr>
                <th scope="col">Timestamp</th>
                <th scope="col">Actor</th>
                <th scope="col">Role</th>
                <th scope="col">Action</th>
                <th scope="col">Entity</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td>{formatDateTime(log.created_at)}</td>
                  <td>{log.user_email}</td>
                  <td><span className="badge badge-neutral">{log.user_role}</span></td>
                  <td className="mono"><strong>{log.action}</strong></td>
                  <td className="mono">{log.entity_type}{log.entity_id ? ` #${log.entity_id}` : ''}</td>
                  <td className="mono" style={{ fontSize: '0.78rem', maxInlineSize: '320px', overflowWrap: 'anywhere' }}>
                    {JSON.stringify(log.details)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Stock ledger">
          <table>
            <thead>
              <tr>
                <th scope="col">Timestamp</th>
                <th scope="col">Type</th>
                <th scope="col">SKU</th>
                <th scope="col">Hub</th>
                <th scope="col">Change</th>
                <th scope="col">Unit Cost</th>
                <th scope="col">Reference</th>
                <th scope="col">Actor</th>
              </tr>
            </thead>
            <tbody>
              {stockLedger.map((tx) => (
                <tr key={tx.id}>
                  <td>{formatDateTime(tx.timestamp)}</td>
                  <td><span className="badge badge-neutral">{tx.type}</span></td>
                  <td className="mono">{tx.sku}</td>
                  <td className="mono">{tx.warehouse_code}</td>
                  <td className="num">
                    <strong style={{ color: tx.quantity_change >= 0 ? 'var(--success-fg)' : 'var(--danger-fg)' }}>
                      {tx.quantity_change > 0 ? `+${tx.quantity_change}` : tx.quantity_change}
                    </strong>
                  </td>
                  <td className="num">{tx.unit_cost !== null ? formatCurrency(tx.unit_cost) : '—'}</td>
                  <td className="mono">{tx.reference_id || tx.reason || '—'}</td>
                  <td>{tx.user_email}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
