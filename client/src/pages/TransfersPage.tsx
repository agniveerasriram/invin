import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Check, PackageCheck, X } from 'lucide-react';
import type { ProductDTO, WarehouseDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDateTime } from '../lib/api';

interface TransferRow {
  id: number;
  transfer_number: string;
  sku: string;
  product_name: string;
  from_warehouse_code: string;
  from_warehouse_name: string;
  to_warehouse_code: string;
  to_warehouse_name: string;
  quantity: number;
  status: string;
  notes: string | null;
  requested_by_name: string;
  created_at: string;
}

export function TransfersPage() {
  const { can } = useAuth();
  const canTransfer = can('stock:transfer');
  const canApprove = can('orders:approve');

  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseDTO[]>([]);

  const [productId, setProductId] = useState('');
  const [fromWh, setFromWh] = useState('');
  const [toWh, setToWh] = useState('');
  const [quantity, setQuantity] = useState('5');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [trfRes, prodRes, whRes] = await Promise.all([
        apiRequest<{ transfers: TransferRow[] }>('/api/inventory/transfers'),
        apiRequest<{ products: ProductDTO[] }>('/api/products'),
        apiRequest<{ warehouses: WarehouseDTO[] }>('/api/warehouses'),
      ]);
      setTransfers(trfRes.transfers);
      setProducts(prodRes.products);
      setWarehouses(whRes.warehouses);
      if (!productId && prodRes.products[0]) setProductId(String(prodRes.products[0].id));
      if (!fromWh && whRes.warehouses[0]) setFromWh(String(whRes.warehouses[0].id));
      if (!toWh && whRes.warehouses[1]) setToWh(String(whRes.warehouses[1].id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load transfers');
    }
  }, [productId, fromWh, toWh]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/inventory/transfers', {
        method: 'POST',
        body: JSON.stringify({
          product_id: Number(productId),
          from_warehouse_id: Number(fromWh),
          to_warehouse_id: Number(toWh),
          quantity: Number(quantity),
          notes: notes.trim() || undefined,
        }),
      });
      setNotes('');
      setFeedback('Inter-warehouse transfer created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer request failed');
    }
  };

  const handleAction = async (id: number, action: 'APPROVE' | 'COMPLETE' | 'CANCEL') => {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/inventory/transfers/${id}/action`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setFeedback(`Transfer ${action.toLowerCase()} completed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer action failed');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Inter-Warehouse Stock Transfers</h1>
          <p className="page-subtitle">
            Rebalance inventory across hubs with atomic source deduction and destination receipt.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      {canTransfer ? (
        <form className="card" style={{ marginBlockEnd: '1.25rem' }} onSubmit={handleRequest}>
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>
            <ArrowLeftRight size={17} aria-hidden="true" /> Initiate Stock Transfer
          </h2>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="trf-prod">Product</label>
              <select
                id="trf-prod"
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
              <label htmlFor="trf-qty">Quantity</label>
              <input
                id="trf-qty"
                type="number"
                min="1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="trf-from">From Warehouse</label>
              <select
                id="trf-from"
                value={fromWh}
                onChange={(e) => setFromWh(e.target.value)}
                required
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="trf-to">To Warehouse</label>
              <select
                id="trf-to"
                value={toWh}
                onChange={(e) => setToWh(e.target.value)}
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
          <div className="field">
            <label htmlFor="trf-notes">Notes</label>
            <input
              id="trf-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Carrier, manifest, or balancing reason..."
            />
          </div>
          <button type="submit" className="btn btn-primary">
            Create Transfer Request
          </button>
        </form>
      ) : null}

      <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Transfers list">
        <table>
          <thead>
            <tr>
              <th scope="col">Transfer #</th>
              <th scope="col">Product</th>
              <th scope="col">Route</th>
              <th scope="col">Qty</th>
              <th scope="col">Status</th>
              <th scope="col">Requested</th>
              {canTransfer || canApprove ? <th scope="col">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {transfers.map((t) => (
              <tr key={t.id}>
                <th scope="row" className="mono">{t.transfer_number}</th>
                <td data-label="Product">
                  <strong>{t.product_name}</strong>
                  <div className="mono hint">{t.sku}</div>
                </td>
                <td data-label="Route" className="mono">
                  {t.from_warehouse_code} → {t.to_warehouse_code}
                </td>
                <td data-label="Qty" className="num"><strong>{t.quantity}</strong></td>
                <td data-label="Status">
                  <span
                    className={`badge ${
                      t.status === 'COMPLETED'
                        ? 'badge-success'
                        : t.status === 'CANCELLED'
                          ? 'badge-danger'
                          : t.status === 'APPROVED'
                            ? 'badge-info'
                            : 'badge-warning'
                    }`}
                  >
                    {t.status}
                  </span>
                </td>
                <td data-label="Requested">
                  {t.requested_by_name}
                  <div className="hint">{formatDateTime(t.created_at)}</div>
                </td>
                {canTransfer || canApprove ? (
                  <td data-label="Actions">
                    <div className="flex-row">
                      {t.status === 'PENDING' && canApprove ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => handleAction(t.id, 'APPROVE')}
                          >
                            <Check size={13} aria-hidden="true" /> Approve
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => handleAction(t.id, 'CANCEL')}
                          >
                            <X size={13} aria-hidden="true" /> Cancel
                          </button>
                        </>
                      ) : null}
                      {t.status === 'APPROVED' && canTransfer ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleAction(t.id, 'COMPLETE')}
                        >
                          <PackageCheck size={13} aria-hidden="true" /> Complete Transfer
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
