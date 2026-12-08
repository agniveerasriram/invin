import React, { useCallback, useEffect, useState } from 'react';
import { Check, RotateCcw, Trash2 } from 'lucide-react';
import type { ProductDTO, WarehouseDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDateTime } from '../lib/api';

interface RmaRow {
  id: number;
  rma_number: string;
  sku: string;
  product_name: string;
  warehouse_name: string;
  quantity: number;
  reason: string;
  condition: string;
  status: string;
  created_by_name: string;
  created_at: string;
}

export function ReturnsPage() {
  const { can } = useAuth();
  const canFulfill = can('orders:fulfill');
  const canApprove = can('orders:approve');

  const [returns, setReturns] = useState<RmaRow[]>([]);
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseDTO[]>([]);

  const [productId, setProductId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [condition, setCondition] = useState<'UNOPENED' | 'OPENED' | 'DAMAGED' | 'DEFECTIVE'>('UNOPENED');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [rmaRes, prodRes, whRes] = await Promise.all([
        apiRequest<{ returns: RmaRow[] }>('/api/orders/returns'),
        apiRequest<{ products: ProductDTO[] }>('/api/products'),
        apiRequest<{ warehouses: WarehouseDTO[] }>('/api/warehouses'),
      ]);
      setReturns(rmaRes.returns);
      setProducts(prodRes.products);
      setWarehouses(whRes.warehouses);
      if (!productId && prodRes.products[0]) setProductId(String(prodRes.products[0].id));
      if (!warehouseId && whRes.warehouses[0]) setWarehouseId(String(whRes.warehouses[0].id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load RMA records');
    }
  }, [productId, warehouseId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/orders/returns', {
        method: 'POST',
        body: JSON.stringify({
          product_id: Number(productId),
          warehouse_id: Number(warehouseId),
          quantity: Number(quantity),
          condition,
          reason: reason.trim(),
        }),
      });
      setReason('');
      setFeedback('RMA return request created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create RMA');
    }
  };

  const handleProcess = async (id: number, action: 'APPROVE' | 'RESTOCK' | 'WRITE_OFF') => {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/orders/returns/${id}/process`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setFeedback(`RMA ${action.toLowerCase().replace('_', ' ')} completed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process RMA');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Return Merchandise Authorizations (RMA)</h1>
          <p className="page-subtitle">
            Inspect customer returns to either restock salable items or write off damaged units.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      {canFulfill ? (
        <form className="card" style={{ marginBlockEnd: '1.25rem' }} onSubmit={handleCreate}>
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Log New RMA Return</h2>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="rma-prod">Product</label>
              <select
                id="rma-prod"
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                required
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="rma-wh">Return Warehouse</label>
              <select
                id="rma-wh"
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
              <label htmlFor="rma-qty">Quantity</label>
              <input
                id="rma-qty"
                type="number"
                min="1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="rma-cond">Condition</label>
              <select
                id="rma-cond"
                value={condition}
                onChange={(e) => setCondition(e.target.value as typeof condition)}
              >
                <option value="UNOPENED">Unopened / Mint</option>
                <option value="OPENED">Opened Box</option>
                <option value="DAMAGED">Damaged</option>
                <option value="DEFECTIVE">Defective</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="rma-reason">Return Reason *</label>
            <input
              id="rma-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Customer ordered wrong voltage"
              required
            />
          </div>
          <button type="submit" className="btn btn-primary">
            Create RMA
          </button>
        </form>
      ) : null}

      <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="RMA queue">
        <table>
          <thead>
            <tr>
              <th scope="col">RMA #</th>
              <th scope="col">Product</th>
              <th scope="col">Warehouse</th>
              <th scope="col">Qty</th>
              <th scope="col">Condition &amp; Reason</th>
              <th scope="col">Status</th>
              <th scope="col">Created</th>
              {canFulfill || canApprove ? <th scope="col">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {returns.map((r) => (
              <tr key={r.id}>
                <th scope="row" className="mono">{r.rma_number}</th>
                <td data-label="Product">
                  <strong>{r.product_name}</strong>
                  <div className="mono hint">{r.sku}</div>
                </td>
                <td data-label="Warehouse">{r.warehouse_name}</td>
                <td data-label="Qty" className="num">{r.quantity}</td>
                <td data-label="Reason">
                  <span className="badge badge-neutral">{r.condition}</span> {r.reason}
                </td>
                <td data-label="Status">
                  <span
                    className={`badge ${
                      r.status === 'RESTOCKED'
                        ? 'badge-success'
                        : r.status === 'WRITTEN_OFF'
                          ? 'badge-danger'
                          : r.status === 'APPROVED'
                            ? 'badge-info'
                            : 'badge-warning'
                    }`}
                  >
                    {r.status}
                  </span>
                </td>
                <td data-label="Created">{formatDateTime(r.created_at)}</td>
                {canFulfill || canApprove ? (
                  <td data-label="Actions">
                    <div className="flex-row">
                      {r.status === 'REQUESTED' && canApprove ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleProcess(r.id, 'APPROVE')}
                        >
                          <Check size={13} aria-hidden="true" /> Approve
                        </button>
                      ) : null}
                      {r.status === 'APPROVED' && canFulfill ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleProcess(r.id, 'RESTOCK')}
                        >
                          <RotateCcw size={13} aria-hidden="true" /> Restock
                        </button>
                      ) : null}
                      {r.status === 'APPROVED' && canApprove ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => handleProcess(r.id, 'WRITE_OFF')}
                        >
                          <Trash2 size={13} aria-hidden="true" /> Write Off
                        </button>
                      ) : null}
                    </div>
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
