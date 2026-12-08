import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Minus,
  Plus,
  Printer,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ProductDTO, StockTransactionDTO } from '@shared/types';
import { BarcodeGraphic } from '../components/BarcodeGraphic';
import { ModalDialog } from '../components/ModalDialog';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatCurrency, formatDateTime } from '../lib/api';

export function ProductDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can, announce } = useAuth();

  const [product, setProduct] = useState<ProductDTO | null>(null);
  const [transactions, setTransactions] = useState<StockTransactionDTO[]>([]);
  const [selectedWh, setSelectedWh] = useState<number>(0);
  const [customDelta, setCustomDelta] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const canReadCost = can('products:read_cost');
  const canAdjust = can('stock:adjust');
  const canAssignCodes = can('codes:assign_generate');
  const canDelete = can('products:delete');

  const loadDetail = useCallback(async () => {
    try {
      const data = await apiRequest<{ product: ProductDTO; transactions: StockTransactionDTO[] }>(
        `/api/products/${id}`,
      );
      setProduct(data.product);
      setTransactions(data.transactions);
      if (data.product.levels?.[0] && !selectedWh) {
        setSelectedWh(data.product.levels[0].warehouse_id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load product');
    }
  }, [id, selectedWh]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleAdjust = async (delta: number) => {
    if (!product) return;
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/inventory/quick-adjust', {
        method: 'POST',
        body: JSON.stringify({
          product_id: product.id,
          warehouse_id: selectedWh || undefined,
          delta,
          reason: `Product detail adjustment (${delta > 0 ? `+${delta}` : delta})`,
        }),
      });
      setFeedback(`Adjusted stock by ${delta > 0 ? `+${delta}` : delta}.`);
      announce(`Stock updated for ${product.name}`);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed');
    }
  };

  const handleAssignGeneratedBarcode = async () => {
    if (!product) return;
    setError(null);
    try {
      const codes = await apiRequest<{ barcode: string }>('/api/products/generate-codes');
      await apiRequest(`/api/products/${product.id}/assign-code`, {
        method: 'PATCH',
        body: JSON.stringify({ barcode: codes.barcode }),
      });
      setFeedback(`Assigned generated barcode ${codes.barcode}.`);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign barcode');
    }
  };

  const handleDelete = async () => {
    if (!product) return;
    try {
      await apiRequest(`/api/products/${product.id}`, { method: 'DELETE' });
      navigate('/inventory/products');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  if (error && !product) return <div className="alert alert-danger">{error}</div>;
  if (!product) return <div className="card">Loading product details...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <Link to="/inventory/products" className="flex-row" style={{ marginBlockEnd: '0.4rem', fontSize: '0.88rem' }}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to Product Catalog
          </Link>
          <div className="flex-row">
            <h1 className="page-title">{product.name}</h1>
            {product.stock_status === 'OUT_OF_STOCK' ? (
              <span className="badge badge-danger">Out of Stock</span>
            ) : product.stock_status === 'LOW_STOCK' ? (
              <span className="badge badge-warning">Low Stock</span>
            ) : (
              <span className="badge badge-success">In Stock</span>
            )}
          </div>
          <p className="page-subtitle">
            SKU: <span className="mono">{product.sku}</span> • Category:{' '}
            {product.category_name || 'Uncategorized'} • UOM: {product.unit_of_measure}
          </p>
        </div>

        <div className="flex-row no-print">
          <button type="button" className="btn" onClick={() => window.print()}>
            <Printer size={15} aria-hidden="true" /> Print Label
          </button>
          {canDelete ? (
            <button type="button" className="btn btn-danger" onClick={() => setDeleteOpen(true)}>
              <Trash2 size={15} aria-hidden="true" /> Delete
            </button>
          ) : null}
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Available Stock</span>
          <span className="kpi-value">{product.total_available}</span>
          <span className="hint">
            {product.total_on_hand} on hand • {product.total_reserved} reserved
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Reorder Threshold</span>
          <span className="kpi-value">{product.reorder_point}</span>
          <span className="hint">Alert triggers when available ≤ {product.reorder_point}</span>
        </div>
        {canReadCost ? (
          <div className="kpi-card">
            <span className="kpi-label">Cost Price</span>
            <span className="kpi-value">{formatCurrency(product.cost_price)}</span>
            <span className="hint">
              Gross margin:{' '}
              {product.selling_price > 0 && product.cost_price !== undefined
                ? `${(((product.selling_price - product.cost_price) / product.selling_price) * 100).toFixed(1)}%`
                : '—'}
            </span>
          </div>
        ) : null}
        <div className="kpi-card">
          <span className="kpi-label">Selling Price</span>
          <span className="kpi-value">{formatCurrency(product.selling_price)}</span>
          <span className="hint">Per {product.unit_of_measure}</span>
        </div>
      </div>

      <div className="grid-2" style={{ marginBlockEnd: '1.25rem' }}>
        {/* Assigned Barcodes & QR */}
        <section className="card" aria-labelledby="codes-heading">
          <div className="page-header" style={{ marginBlockEnd: '0.75rem' }}>
            <h2 id="codes-heading" style={{ margin: 0, fontSize: '1.1rem' }}>
              Assigned Codes &amp; Labels
            </h2>
            {!product.barcode && canAssignCodes ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={handleAssignGeneratedBarcode}>
                <Sparkles size={14} aria-hidden="true" /> Auto-Assign Barcode
              </button>
            ) : null}
          </div>

          <p className="hint" style={{ marginBlockEnd: '0.75rem' }}>
            Barcode:{' '}
            {product.barcode ? (
              <strong className="mono">{product.barcode}</strong>
            ) : (
              <span className="badge badge-purple">Unassigned</span>
            )}
          </p>

          <div className="flex-row">
            <BarcodeGraphic
              value={product.barcode || product.sku}
              mode="barcode"
              label={product.sku}
            />
            <BarcodeGraphic value={product.barcode || product.sku} mode="qr" />
          </div>

          {product.variants && product.variants.length > 0 ? (
            <div style={{ marginBlockStart: '1rem' }}>
              <h3 style={{ fontSize: '0.95rem', marginBlockEnd: '0.4rem' }}>Product Variants</h3>
              <ul style={{ margin: 0, paddingInlineStart: '1.2rem' }}>
                {product.variants.map((v) => (
                  <li key={v.sku_suffix}>
                    <strong>{v.name}</strong>{' '}
                    <span className="mono">({product.sku + v.sku_suffix})</span>{' '}
                    <span className="hint">
                      {Object.entries(v.attributes)
                        .map(([k, val]) => `${k}: ${val}`)
                        .join(' • ')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* Multi-Warehouse Levels & Quick Adjust */}
        <section className="card" aria-labelledby="levels-heading">
          <h2 id="levels-heading" style={{ margin: '0 0 0.75rem', fontSize: '1.1rem' }}>
            Warehouse &amp; Bin Distribution
          </h2>

          <div className="table-wrapper" style={{ marginBlockEnd: '1rem' }}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Warehouse</th>
                  <th scope="col">Bin</th>
                  <th scope="col">On Hand</th>
                  <th scope="col">Reserved</th>
                  <th scope="col">Available</th>
                </tr>
              </thead>
              <tbody>
                {product.levels && product.levels.length > 0 ? (
                  product.levels.map((lv) => (
                    <tr key={lv.id}>
                      <td>
                        <strong>{lv.warehouse_name}</strong>{' '}
                        <span className="mono">({lv.warehouse_code})</span>
                      </td>
                      <td className="mono">{lv.bin_code}</td>
                      <td className="num">{lv.quantity_on_hand}</td>
                      <td className="num">{lv.quantity_reserved}</td>
                      <td className="num">
                        <strong>{lv.quantity_available}</strong>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5}>No stock recorded at any warehouse yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {canAdjust && product.levels && product.levels.length > 0 ? (
            <div className="toolbar no-print" style={{ marginBlockEnd: 0 }}>
              <select
                aria-label="Target warehouse for adjustment"
                value={selectedWh}
                onChange={(e) => setSelectedWh(Number(e.target.value))}
              >
                {product.levels.map((lv) => (
                  <option key={lv.warehouse_id} value={lv.warehouse_id}>
                    {lv.warehouse_code} — {lv.warehouse_name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="1"
                aria-label="Adjustment quantity"
                value={customDelta}
                onChange={(e) => setCustomDelta(e.target.value)}
                style={{ inlineSize: '84px' }}
              />
              <button
                type="button"
                className="btn"
                onClick={() => handleAdjust(-Math.abs(Number(customDelta) || 1))}
              >
                <Minus size={14} aria-hidden="true" /> Deduct
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleAdjust(Math.abs(Number(customDelta) || 1))}
              >
                <Plus size={14} aria-hidden="true" /> Add
              </button>
            </div>
          ) : null}
        </section>
      </div>

      {/* Immutable Stock History */}
      <section className="card" aria-labelledby="history-heading">
        <h2 id="history-heading" style={{ margin: '0 0 0.75rem', fontSize: '1.1rem' }}>
          Immutable Stock Ledger History
        </h2>
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-labelledby="history-heading">
          <table>
            <thead>
              <tr>
                <th scope="col">Date / Time</th>
                <th scope="col">Type</th>
                <th scope="col">Warehouse</th>
                <th scope="col">Change</th>
                {canReadCost ? <th scope="col">Unit Cost</th> : null}
                <th scope="col">Reference</th>
                <th scope="col">Reason</th>
                <th scope="col">Operator</th>
              </tr>
            </thead>
            <tbody>
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={canReadCost ? 8 : 7}>No transactions recorded for this SKU yet.</td>
                </tr>
              ) : (
                transactions.map((t) => (
                  <tr key={t.id}>
                    <td data-label="Time">{formatDateTime(t.timestamp)}</td>
                    <td data-label="Type">
                      <span className="badge badge-neutral">{t.type}</span>
                    </td>
                    <td data-label="Warehouse">{t.warehouse_name}</td>
                    <td data-label="Change" className="num">
                      <strong style={{ color: t.quantity_change >= 0 ? 'var(--success-fg)' : 'var(--danger-fg)' }}>
                        {t.quantity_change > 0 ? `+${t.quantity_change}` : t.quantity_change}
                      </strong>
                    </td>
                    {canReadCost ? (
                      <td data-label="Unit Cost" className="num">
                        {t.unit_cost !== null && t.unit_cost !== undefined ? formatCurrency(t.unit_cost) : '—'}
                      </td>
                    ) : null}
                    <td data-label="Reference" className="mono">{t.reference_id || '—'}</td>
                    <td data-label="Reason">{t.reason || '—'}</td>
                    <td data-label="Operator">{t.user_name}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ModalDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Confirm Delete Product"
        footer={
          <>
            <button type="button" className="btn" autoFocus onClick={() => setDeleteOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={handleDelete}>
              Confirm Delete
            </button>
          </>
        }
      >
        <p>
          Remove <strong>{product.name}</strong> (<span className="mono">{product.sku}</span>)?
        </p>
      </ModalDialog>
    </div>
  );
}
