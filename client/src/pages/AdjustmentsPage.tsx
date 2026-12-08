import React, { useCallback, useEffect, useState } from 'react';
import { Check, ClipboardCheck, X } from 'lucide-react';
import type { ProductDTO, WarehouseDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDateTime } from '../lib/api';

interface AdjustmentRow {
  id: number;
  adjustment_number: string;
  sku: string;
  product_name: string;
  warehouse_name: string;
  warehouse_code: string;
  quantity_delta: number;
  reason: string;
  notes: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requested_by_name: string;
  approved_by_name: string | null;
  created_at: string;
}

export function AdjustmentsPage() {
  const { can } = useAuth();
  const canRequest = can('stock:adjust');
  const canApprove = can('writeoffs:approve');

  const [adjustments, setAdjustments] = useState<AdjustmentRow[]>([]);
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseDTO[]>([]);

  const [productId, setProductId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [delta, setDelta] = useState('-1');
  const [reason, setReason] = useState<'CYCLE_COUNT' | 'DAMAGE' | 'EXPIRED' | 'SHRINKAGE' | 'CORRECTION'>('CYCLE_COUNT');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [adjRes, prodRes, whRes] = await Promise.all([
        apiRequest<{ adjustments: AdjustmentRow[] }>('/api/inventory/adjustments'),
        apiRequest<{ products: ProductDTO[] }>('/api/products'),
        apiRequest<{ warehouses: WarehouseDTO[] }>('/api/warehouses'),
      ]);
      setAdjustments(adjRes.adjustments);
      setProducts(prodRes.products);
      setWarehouses(whRes.warehouses);
      if (!productId && prodRes.products[0]) setProductId(String(prodRes.products[0].id));
      if (!warehouseId && whRes.warehouses[0]) setWarehouseId(String(whRes.warehouses[0].id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load adjustments');
    }
  }, [productId, warehouseId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/inventory/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          product_id: Number(productId),
          warehouse_id: Number(warehouseId),
          quantity_delta: Number(delta),
          reason,
          notes: notes.trim() || undefined,
        }),
      });
      setNotes('');
      setFeedback('Stock adjustment submitted for Manager/Admin approval.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit adjustment');
    }
  };

  const handleDecision = async (id: number, decision: 'APPROVED' | 'REJECTED') => {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/inventory/adjustments/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setFeedback(`Adjustment ${decision.toLowerCase()}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Stock Adjustments &amp; Cycle Counts</h1>
          <p className="page-subtitle">
            Submit physical count discrepancies, damages, or write-offs for formal approval.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      {canRequest ? (
        <form className="card" style={{ marginBlockEnd: '1.25rem' }} onSubmit={handleSubmit}>
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>
            <ClipboardCheck size={17} aria-hidden="true" /> Request Cycle Count / Write-Off
          </h2>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="adj-prod">Product</label>
              <select
                id="adj-prod"
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                required
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name} (Avail: {p.total_available})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="adj-wh">Warehouse</label>
              <select
                id="adj-wh"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                required
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="adj-delta">Quantity Change (negative for write-off)</label>
              <input
                id="adj-delta"
                type="number"
                value={delta}
                onChange={(e) => setDelta(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="adj-reason">Reason</label>
              <select
                id="adj-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value as typeof reason)}
              >
                <option value="CYCLE_COUNT">Cycle Count Variance</option>
                <option value="DAMAGE">Damaged in Handling</option>
                <option value="EXPIRED">Expired / Obsolete</option>
                <option value="SHRINKAGE">Shrinkage / Loss</option>
                <option value="CORRECTION">Inventory Correction</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="adj-notes">Notes</label>
            <input
              id="adj-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Explain variance or damage details..."
            />
          </div>
          <button type="submit" className="btn btn-primary">
            Submit Adjustment Request
          </button>
        </form>
      ) : null}

      <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Stock adjustments log">
        <table>
          <thead>
            <tr>
              <th scope="col">Number</th>
              <th scope="col">Product</th>
              <th scope="col">Warehouse</th>
              <th scope="col">Delta</th>
              <th scope="col">Reason</th>
              <th scope="col">Status</th>
              <th scope="col">Requested By</th>
              <th scope="col">Created</th>
              {canApprove ? <th scope="col">Approval</th> : null}
            </tr>
          </thead>
          <tbody>
            {adjustments.map((a) => (
              <tr key={a.id}>
                <th scope="row" className="mono">{a.adjustment_number}</th>
                <td data-label="Product">
                  <strong>{a.product_name}</strong>
                  <div className="mono hint">{a.sku}</div>
                </td>
                <td data-label="Warehouse" className="mono">{a.warehouse_code}</td>
                <td data-label="Delta" className="num">
                  <strong style={{ color: a.quantity_delta >= 0 ? 'var(--success-fg)' : 'var(--danger-fg)' }}>
                    {a.quantity_delta > 0 ? `+${a.quantity_delta}` : a.quantity_delta}
                  </strong>
                </td>
                <td data-label="Reason">
                  {a.reason}
                  {a.notes ? <div className="hint">{a.notes}</div> : null}
                </td>
                <td data-label="Status">
                  <span
                    className={`badge ${
                      a.status === 'APPROVED'
                        ? 'badge-success'
                        : a.status === 'REJECTED'
                          ? 'badge-danger'
                          : 'badge-warning'
                    }`}
                  >
                    {a.status}
                  </span>
                </td>
                <td data-label="Requested By">{a.requested_by_name}</td>
                <td data-label="Created">{formatDateTime(a.created_at)}</td>
                {canApprove ? (
                  <td data-label="Approval">
                    {a.status === 'PENDING' ? (
                      <div className="flex-row">
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleDecision(a.id, 'APPROVED')}
                        >
                          <Check size={13} aria-hidden="true" /> Approve
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => handleDecision(a.id, 'REJECTED')}
                        >
                          <X size={13} aria-hidden="true" /> Reject
                        </button>
                      </div>
                    ) : (
                      <span className="hint">{a.approved_by_name || 'Resolved'}</span>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
