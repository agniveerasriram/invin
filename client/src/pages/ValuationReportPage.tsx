import React, { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { apiRequest, formatCurrency } from '../lib/api';

interface ValuationItem {
  product_id: number;
  sku: string;
  name: string;
  category_name: string | null;
  on_hand: number;
  wac_unit_cost: number;
  wac_value: number;
  fifo_value: number;
  lifo_value: number;
  retail_value: number;
  turnover_rate: number;
  is_dead_stock: boolean;
  abc_class: 'A' | 'B' | 'C';
}

interface ValuationResponse {
  summary: {
    total_wac_value: number;
    total_fifo_value: number;
    total_lifo_value: number;
    total_retail_value: number;
    dead_stock_count: number;
  };
  items: ValuationItem[];
}

export function ValuationReportPage() {
  const [data, setData] = useState<ValuationResponse | null>(null);
  const [method, setMethod] = useState<'WAC' | 'FIFO' | 'LIFO'>('WAC');
  const [abcFilter, setAbcFilter] = useState<'ALL' | 'A' | 'B' | 'C'>('ALL');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<ValuationResponse>('/api/reports/valuation')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load valuation report'));
  }, []);

  if (error) return <div className="alert alert-danger">{error}</div>;
  if (!data) return <div className="card">Calculating FIFO, LIFO, and WAC valuations...</div>;

  const filtered = data.items.filter((i) => abcFilter === 'ALL' || i.abc_class === abcFilter);

  const exportCsv = () => {
    const headers = ['SKU', 'Product', 'ABC Class', 'On Hand', 'WAC Unit', 'WAC Value', 'FIFO Value', 'LIFO Value', 'Retail Value', 'Turnover', 'Dead Stock'];
    const rows = filtered.map((i) => [
      i.sku,
      `"${i.name.replace(/"/g, '""')}"`,
      i.abc_class,
      i.on_hand,
      i.wac_unit_cost.toFixed(2),
      i.wac_value.toFixed(2),
      i.fifo_value.toFixed(2),
      i.lifo_value.toFixed(2),
      i.retail_value.toFixed(2),
      i.turnover_rate,
      i.is_dead_stock ? 'YES' : 'NO',
    ]);
    const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'invin-valuation-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Inventory Valuation &amp; ABC Analysis</h1>
          <p className="page-subtitle">
            Financial valuation across FIFO, LIFO, and Weighted Average Cost (WAC) with dead-stock detection.
          </p>
        </div>
        <div className="flex-row no-print">
          <button type="button" className="btn" onClick={exportCsv}>
            <Download size={15} aria-hidden="true" /> Export CSV/Excel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            <Printer size={15} aria-hidden="true" /> Print / PDF
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Weighted Avg Cost (WAC)</span>
          <span className="kpi-value">{formatCurrency(data.summary.total_wac_value)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">FIFO Valuation</span>
          <span className="kpi-value">{formatCurrency(data.summary.total_fifo_value)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">LIFO Valuation</span>
          <span className="kpi-value">{formatCurrency(data.summary.total_lifo_value)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Potential Retail Value</span>
          <span className="kpi-value">{formatCurrency(data.summary.total_retail_value)}</span>
          <span className="hint">{data.summary.dead_stock_count} dead-stock SKUs (30d+)</span>
        </div>
      </div>

      <div className="toolbar no-print">
        <label htmlFor="val-method" style={{ fontWeight: 600, fontSize: '0.88rem' }}>
          Highlight Method:
        </label>
        <select
          id="val-method"
          value={method}
          onChange={(e) => setMethod(e.target.value as typeof method)}
        >
          <option value="WAC">Weighted Average Cost (WAC)</option>
          <option value="FIFO">First-In, First-Out (FIFO)</option>
          <option value="LIFO">Last-In, First-Out (LIFO)</option>
        </select>

        <select
          aria-label="Filter by ABC class"
          value={abcFilter}
          onChange={(e) => setAbcFilter(e.target.value as typeof abcFilter)}
        >
          <option value="ALL">All ABC Classes</option>
          <option value="A">Class A (Top 80% Value)</option>
          <option value="B">Class B (Next 15% Value)</option>
          <option value="C">Class C (Bottom 5% Value)</option>
        </select>
      </div>

      <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Valuation breakdown">
        <table>
          <thead>
            <tr>
              <th scope="col">SKU</th>
              <th scope="col">Product</th>
              <th scope="col">ABC</th>
              <th scope="col">On Hand</th>
              <th scope="col">WAC Unit</th>
              <th scope="col">Selected ({method})</th>
              <th scope="col">FIFO</th>
              <th scope="col">LIFO</th>
              <th scope="col">Turnover</th>
              <th scope="col">Health</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => {
              const selectedVal =
                method === 'FIFO'
                  ? item.fifo_value
                  : method === 'LIFO'
                    ? item.lifo_value
                    : item.wac_value;
              return (
                <tr key={item.product_id}>
                  <th scope="row" className="mono">{item.sku}</th>
                  <td data-label="Product">
                    <strong>{item.name}</strong>
                    <div className="hint">{item.category_name || 'Uncategorized'}</div>
                  </td>
                  <td data-label="ABC">
                    <span
                      className={`badge ${
                        item.abc_class === 'A'
                          ? 'badge-purple'
                          : item.abc_class === 'B'
                            ? 'badge-info'
                            : 'badge-neutral'
                      }`}
                    >
                      Class {item.abc_class}
                    </span>
                  </td>
                  <td data-label="On Hand" className="num">{item.on_hand}</td>
                  <td data-label="WAC Unit" className="num">{formatCurrency(item.wac_unit_cost)}</td>
                  <td data-label="Selected" className="num">
                    <strong>{formatCurrency(selectedVal)}</strong>
                  </td>
                  <td data-label="FIFO" className="num">{formatCurrency(item.fifo_value)}</td>
                  <td data-label="LIFO" className="num">{formatCurrency(item.lifo_value)}</td>
                  <td data-label="Turnover" className="num">{item.turnover_rate}×</td>
                  <td data-label="Health">
                    {item.is_dead_stock ? (
                      <span className="badge badge-warning">Dead Stock</span>
                    ) : (
                      <span className="badge badge-success">Active</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
