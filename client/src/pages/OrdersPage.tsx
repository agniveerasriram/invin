import React, { useCallback, useEffect, useState } from 'react';
import { Check, PackageCheck, Plus, Printer, Truck, X } from 'lucide-react';
import type { OrderDTO, PartnerDTO, ProductDTO, WarehouseDTO } from '@shared/types';
import { ModalDialog } from '../components/ModalDialog';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatCurrency } from '../lib/api';

interface OrdersPageProps {
  orderType: 'PURCHASE' | 'SALES';
}

export function OrdersPage({ orderType }: OrdersPageProps) {
  const { can } = useAuth();
  const canCreate = can('orders:create');
  const canApprove = can('orders:approve');
  const canFulfill = can('orders:fulfill');
  const canReadCost = can('products:read_cost');

  const isPO = orderType === 'PURCHASE';
  const showPrice = !isPO || canReadCost;

  const [orders, setOrders] = useState<OrderDTO[]>([]);
  const [partners, setPartners] = useState<PartnerDTO[]>([]);
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseDTO[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Create order modal
  const [createOpen, setCreateOpen] = useState(false);
  const [partnerId, setPartnerId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lineProductId, setLineProductId] = useState('');
  const [lineQty, setLineQty] = useState('10');
  const [slipOrder, setSlipOrder] = useState<OrderDTO | null>(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ type: orderType });
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      const ordRes = await apiRequest<{ orders: OrderDTO[] }>(`/api/orders?${qs.toString()}`);
      setOrders(ordRes.orders);

      if (canCreate) {
        const [partRes, prodRes, whRes] = await Promise.all([
          apiRequest<{ partners: PartnerDTO[] }>(
            `/api/partners?type=${isPO ? 'SUPPLIER' : 'CUSTOMER'}`,
          ),
          apiRequest<{ products: ProductDTO[] }>('/api/products'),
          apiRequest<{ warehouses: WarehouseDTO[] }>('/api/warehouses'),
        ]);
        setPartners(partRes.partners);
        setProducts(prodRes.products);
        setWarehouses(whRes.warehouses);
        if (!partnerId && partRes.partners[0]) setPartnerId(String(partRes.partners[0].id));
        if (!warehouseId && whRes.warehouses[0]) setWarehouseId(String(whRes.warehouses[0].id));
        if (!lineProductId && prodRes.products[0]) setLineProductId(String(prodRes.products[0].id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load orders');
    }
  }, [orderType, statusFilter, canCreate, isPO, partnerId, warehouseId, lineProductId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          type: orderType,
          partner_id: Number(partnerId),
          warehouse_id: Number(warehouseId),
          expected_date: expectedDate || null,
          notes: notes.trim() || null,
          items: [{ product_id: Number(lineProductId), quantity_ordered: Number(lineQty) }],
        }),
      });
      setCreateOpen(false);
      setNotes('');
      setFeedback(`${isPO ? 'Purchase' : 'Sales'} order created in DRAFT status.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order creation failed');
    }
  };

  const handleOrderAction = async (id: number, action: 'approve' | 'cancel' | 'receive' | 'ship') => {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/orders/${id}/${action}`, { method: 'POST' });
      setFeedback(`Order ${action} completed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} order`);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{isPO ? 'Purchase Orders (Inbound)' : 'Sales Orders (Outbound)'}</h1>
          <p className="page-subtitle">
            {isPO
              ? 'Manage supplier procurement pipeline: Draft → Approved → Received (GRN).'
              : 'Manage customer fulfillment pipeline: Draft → Approved (Reserved) → Picked & Shipped.'}
          </p>
        </div>
        {canCreate ? (
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus size={16} aria-hidden="true" /> Create {isPO ? 'Purchase Order' : 'Sales Order'}
          </button>
        ) : null}
      </div>

      <div className="toolbar no-print">
        <select
          aria-label="Filter orders by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="ALL">All Statuses</option>
          <option value="DRAFT">Draft</option>
          <option value="APPROVED">Approved</option>
          <option value={isPO ? 'RECEIVED' : 'SHIPPED'}>{isPO ? 'Received' : 'Shipped'}</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Orders list">
        <table>
          <thead>
            <tr>
              <th scope="col">Order #</th>
              <th scope="col">{isPO ? 'Supplier' : 'Customer'}</th>
              <th scope="col">Warehouse</th>
              <th scope="col">Line Items</th>
              <th scope="col">Status</th>
              {showPrice ? <th scope="col">Total</th> : null}
              <th scope="col">Order Date</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <tr>
                <td colSpan={showPrice ? 8 : 7}>No orders found.</td>
              </tr>
            ) : (
              orders.map((o) => (
                <tr key={o.id}>
                  <th scope="row" className="mono">{o.order_number}</th>
                  <td data-label="Partner">{o.partner_name}</td>
                  <td data-label="Warehouse">{o.warehouse_name}</td>
                  <td data-label="Items">
                    {o.items?.map((it) => (
                      <div key={it.id} style={{ fontSize: '0.84rem' }}>
                        <span className="mono">{it.sku}</span> × {it.quantity_ordered} ({it.quantity_fulfilled} done)
                      </div>
                    ))}
                  </td>
                  <td data-label="Status">
                    <span
                      className={`badge ${
                        o.status === 'RECEIVED' || o.status === 'SHIPPED'
                          ? 'badge-success'
                          : o.status === 'CANCELLED'
                            ? 'badge-danger'
                            : o.status === 'APPROVED'
                              ? 'badge-info'
                              : 'badge-warning'
                      }`}
                    >
                      {o.status}
                    </span>
                  </td>
                  {showPrice ? (
                    <td data-label="Total" className="num">
                      <strong>{formatCurrency(o.total_amount)}</strong>
                    </td>
                  ) : null}
                  <td data-label="Date">{String(o.order_date).slice(0, 10)}</td>
                  <td data-label="Actions" className="no-print">
                    <div className="flex-row">
                      {o.status === 'DRAFT' && canApprove ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleOrderAction(o.id, 'approve')}
                        >
                          <Check size={13} aria-hidden="true" /> Approve
                        </button>
                      ) : null}
                      {o.status === 'APPROVED' && canFulfill && isPO ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleOrderAction(o.id, 'receive')}
                        >
                          <PackageCheck size={13} aria-hidden="true" /> Receive GRN
                        </button>
                      ) : null}
                      {o.status === 'APPROVED' && canFulfill && !isPO ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleOrderAction(o.id, 'ship')}
                        >
                          <Truck size={13} aria-hidden="true" /> Pick &amp; Ship
                        </button>
                      ) : null}
                      {(o.status === 'DRAFT' || o.status === 'APPROVED') && canApprove ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => handleOrderAction(o.id, 'cancel')}
                        >
                          <X size={13} aria-hidden="true" /> Cancel
                        </button>
                      ) : null}
                      <button type="button" className="btn btn-sm" onClick={() => setSlipOrder(o)}>
                        <Printer size={13} aria-hidden="true" /> Slip
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create Order Modal */}
      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={`New ${isPO ? 'Purchase Order' : 'Sales Order'}`}
      >
        <form onSubmit={handleCreate}>
          <div className="field">
            <label htmlFor="ord-partner">{isPO ? 'Supplier' : 'Customer'}</label>
            <select
              id="ord-partner"
              value={partnerId}
              onChange={(e) => setPartnerId(e.target.value)}
              required
            >
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.payment_terms})
                </option>
              ))}
            </select>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="ord-wh">Target Warehouse</label>
              <select
                id="ord-wh"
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
            <div className="field">
              <label htmlFor="ord-exp">Expected Date</label>
              <input
                id="ord-exp"
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
              />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="ord-item">Product</label>
              <select
                id="ord-item"
                value={lineProductId}
                onChange={(e) => setLineProductId(e.target.value)}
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
              <label htmlFor="ord-qty">Quantity</label>
              <input
                id="ord-qty"
                type="number"
                min="1"
                value={lineQty}
                onChange={(e) => setLineQty(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="ord-notes">Notes</label>
            <input
              id="ord-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div className="flex-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Create Order (Draft)
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Packing / Order Slip Modal */}
      <ModalDialog
        open={Boolean(slipOrder)}
        onClose={() => setSlipOrder(null)}
        title={`Order Packing Slip — ${slipOrder?.order_number ?? ''}`}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setSlipOrder(null)}>
              Close
            </button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Printer size={15} aria-hidden="true" /> Print Slip
            </button>
          </>
        }
      >
        {slipOrder ? (
          <div>
            <p>
              <strong>Partner:</strong> {slipOrder.partner_name} <br />
              <strong>Warehouse:</strong> {slipOrder.warehouse_name} <br />
              <strong>Status:</strong> {slipOrder.status}
            </p>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Product</th>
                    <th scope="col">Ordered</th>
                    <th scope="col">Fulfilled</th>
                  </tr>
                </thead>
                <tbody>
                  {slipOrder.items?.map((it) => (
                    <tr key={it.id}>
                      <td className="mono">{it.sku}</td>
                      <td>{it.product_name}</td>
                      <td className="num">{it.quantity_ordered}</td>
                      <td className="num">{it.quantity_fulfilled}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
