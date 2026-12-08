import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, PackageCheck } from 'lucide-react';
import type { OrderDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

export function ReceivingPage() {
  const { can } = useAuth();
  const canFulfill = can('orders:fulfill');
  const [orders, setOrders] = useState<OrderDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<{ orders: OrderDTO[] }>('/api/orders?type=PURCHASE');
      setOrders(data.orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load receiving queue');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleReceive = async (id: number, num: string) => {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/orders/${id}/receive`, { method: 'POST' });
      setFeedback(`Goods Receipt Note (GRN) completed for ${num}. Stock incremented.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GRN receipt failed');
    }
  };

  const pending = orders.filter((o) => o.status === 'APPROVED');
  const completed = orders.filter((o) => o.status === 'RECEIVED');

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Goods Receiving &amp; Quality Check (GRN)</h1>
          <p className="page-subtitle">
            Dock check-in queue for approved Purchase Orders ready to enter warehouse stock.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <section className="card" style={{ marginBlockEnd: '1.25rem' }} aria-labelledby="grn-pending">
        <h2 id="grn-pending" style={{ marginTop: 0, fontSize: '1.1rem' }}>
          Awaiting Dock Receipt ({pending.length})
        </h2>
        {pending.length === 0 ? (
          <p className="hint">No approved Purchase Orders awaiting receiving.</p>
        ) : (
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th scope="col">PO #</th>
                  <th scope="col">Supplier</th>
                  <th scope="col">Destination Hub</th>
                  <th scope="col">Items</th>
                  <th scope="col">Expected</th>
                  {canFulfill ? <th scope="col">Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {pending.map((o) => (
                  <tr key={o.id}>
                    <th scope="row" className="mono">{o.order_number}</th>
                    <td>{o.partner_name}</td>
                    <td>{o.warehouse_name}</td>
                    <td>
                      {o.items?.map((it) => (
                        <div key={it.id} className="mono" style={{ fontSize: '0.84rem' }}>
                          {it.sku} — {it.product_name} (Qty: {it.quantity_ordered})
                        </div>
                      ))}
                    </td>
                    <td>{o.expected_date ? String(o.expected_date).slice(0, 10) : '—'}</td>
                    {canFulfill ? (
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleReceive(o.id, o.order_number)}
                        >
                          <PackageCheck size={14} aria-hidden="true" /> Pass QC &amp; Receive
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="grn-completed">
        <h2 id="grn-completed" style={{ marginTop: 0, fontSize: '1.1rem' }}>
          <CheckCircle2 size={17} aria-hidden="true" /> Completed Receipts ({completed.length})
        </h2>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th scope="col">PO #</th>
                <th scope="col">Supplier</th>
                <th scope="col">Warehouse</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {completed.length === 0 ? (
                <tr>
                  <td colSpan={4}>No completed GRNs yet.</td>
                </tr>
              ) : (
                completed.map((o) => (
                  <tr key={o.id}>
                    <th scope="row" className="mono">{o.order_number}</th>
                    <td>{o.partner_name}</td>
                    <td>{o.warehouse_name}</td>
                    <td>
                      <span className="badge badge-success">{o.status}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
