import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Download,
  Edit3,
  Minus,
  Plus,
  Printer,
  ScanBarcode,
  Trash2,
  Upload,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { CategoryDTO, ProductDTO, WarehouseDTO } from '@shared/types';
import { ModalDialog } from '../components/ModalDialog';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatCurrency } from '../lib/api';

const BarcodeGraphic = lazy(() =>
  import('../components/BarcodeGraphic').then((m) => ({ default: m.BarcodeGraphic })),
);
const ScanIdentifyHub = lazy(() =>
  import('../components/ScanIdentifyHub').then((m) => ({ default: m.ScanIdentifyHub })),
);

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

export function ProductListPage() {
  const { can, announce } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [q, setQ] = useState(searchParams.get('q') ?? '');
  const [categoryId, setCategoryId] = useState(searchParams.get('categoryId') ?? '');
  const [stockStatus, setStockStatus] = useState(searchParams.get('stockStatus') ?? 'ALL');
  const [warehouseId, setWarehouseId] = useState(searchParams.get('warehouseId') ?? '');

  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modals
  const [scanOpen, setScanOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'sku,barcode,name,category,unit_of_measure,reorder_point,cost_price,selling_price,initial_stock\nSKU-NEW-9001,2901239876543,Sample Pallet Jack Wheel,Hardware & Fasteners,EA,10,24.50,49.00,25',
  );
  const [importBusy, setImportBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ProductDTO | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [editTarget, setEditTarget] = useState<ProductDTO | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    sku: '',
    barcode: '',
    reorder_point: 10,
    cost_price: 0,
    selling_price: 0,
  });
  const [editBusy, setEditBusy] = useState(false);

  const canReadCost = can('products:read_cost');
  const canCreate = can('products:create');
  const canEdit = can('products:edit');
  const canDelete = can('products:delete');
  const canAdjust = can('stock:adjust');

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (categoryId) params.set('categoryId', categoryId);
      if (stockStatus && stockStatus !== 'ALL') params.set('stockStatus', stockStatus);
      if (warehouseId) params.set('warehouseId', warehouseId);

      const data = await apiRequest<{ products: ProductDTO[] }>(
        `/api/products?${params.toString()}`,
      );
      setProducts(data.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load products');
    } finally {
      setLoading(false);
    }
  }, [q, categoryId, stockStatus, warehouseId]);

  useEffect(() => {
    Promise.all([
      apiRequest<{ categories: CategoryDTO[] }>('/api/categories'),
      apiRequest<{ warehouses: WarehouseDTO[] }>('/api/warehouses'),
    ])
      .then(([catRes, whRes]) => {
        setCategories(catRes.categories);
        setWarehouses(whRes.warehouses);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const nextQ = searchParams.get('q') ?? '';
    if (nextQ !== q) setQ(nextQ);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadProducts();
    }, 120);
    return () => clearTimeout(t);
  }, [loadProducts]);

  const handleQuickAdjust = async (product: ProductDTO, delta: number) => {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/inventory/quick-adjust', {
        method: 'POST',
        body: JSON.stringify({
          product_id: product.id,
          warehouse_id: warehouseId ? Number(warehouseId) : undefined,
          delta,
          reason: `Catalog quick ${delta > 0 ? '+1' : '-1'}`,
        }),
      });
      setFeedback(`Updated stock for ${product.sku} (${delta > 0 ? '+1' : '-1'}).`);
      announce(`Updated stock for ${product.name}`);
      await loadProducts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stock adjustment failed');
    }
  };

  const openEditModal = (p: ProductDTO) => {
    setEditTarget(p);
    setEditForm({
      name: p.name,
      sku: p.sku,
      barcode: p.barcode ?? '',
      reorder_point: p.reorder_point,
      cost_price: p.cost_price ?? 0,
      selling_price: p.selling_price,
    });
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/products/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name,
          sku: editForm.sku,
          barcode: editForm.barcode.trim() || null,
          reorder_point: Number(editForm.reorder_point),
          cost_price: Number(editForm.cost_price),
          selling_price: Number(editForm.selling_price),
        }),
      });
      setEditTarget(null);
      setFeedback(`Saved changes to ${editForm.sku}.`);
      await loadProducts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setEditBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/products/${deleteTarget.id}`, { method: 'DELETE' });
      setFeedback(`Removed ${deleteTarget.sku} (${deleteTarget.name}).`);
      setDeleteTarget(null);
      await loadProducts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportBusy(true);
    setError(null);
    try {
      const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) throw new Error('CSV must include header row and at least 1 data row.');

      const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
      const rows = lines.slice(1).map((line) => {
        const vals = parseCsvLine(line);
        const rec: Record<string, string> = {};
        headers.forEach((h, i) => {
          rec[h] = vals[i] ?? '';
        });
        return {
          sku: rec.sku || '',
          barcode: rec.barcode || null,
          name: rec.name || '',
          category: rec.category || undefined,
          unit_of_measure: rec.unit_of_measure || 'EA',
          reorder_point: Number(rec.reorder_point || 10),
          cost_price: Number(rec.cost_price || 0),
          selling_price: Number(rec.selling_price || 0),
          initial_stock: Number(rec.initial_stock || 0),
        };
      });

      const res = await apiRequest<{
        created: number;
        errors: Array<{ row: number; sku: string; error: string }>;
      }>('/api/products/import/csv', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });

      setImportOpen(false);
      setFeedback(
        `CSV import complete: ${res.created} created${res.errors.length ? `, ${res.errors.length} skipped due to duplicates/errors` : ''}.`,
      );
      await loadProducts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk CSV import failed');
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Master Product Catalog</h1>
          <p className="page-subtitle">
            {canReadCost
              ? 'Full SKU catalog with pricing, reorder thresholds, and warehouse stock levels.'
              : 'Operational warehouse product view (cost pricing restricted by RBAC policy).'}
          </p>
        </div>

        <div className="flex-row no-print">
          <button type="button" className="btn" onClick={() => setScanOpen(true)}>
            <ScanBarcode size={16} aria-hidden="true" /> Scan / Identify
          </button>
          <button type="button" className="btn" onClick={() => setLabelsOpen(true)}>
            <Printer size={16} aria-hidden="true" /> Barcode Labels
          </button>
          <a href="/api/products/export/csv" className="btn" download>
            <Download size={16} aria-hidden="true" /> Export CSV
          </a>
          {canCreate ? (
            <>
              <button type="button" className="btn" onClick={() => setImportOpen(true)}>
                <Upload size={16} aria-hidden="true" /> Bulk CSV Import
              </button>
              <Link to="/inventory/products/create" className="btn btn-primary">
                <Plus size={16} aria-hidden="true" /> Add Product
              </Link>
            </>
          ) : null}
        </div>
      </div>

      {/* Filters Toolbar */}
      <search>
        <form
          className="card toolbar no-print"
          onSubmit={(e) => {
            e.preventDefault();
            setSearchParams(q.trim() ? { q: q.trim() } : {});
          }}
        >
          <label htmlFor="catalog-search" className="visually-hidden">
            Search products by Name, SKU, or Barcode
          </label>
          <input
            id="catalog-search"
            type="search"
            placeholder="Filter by Name, SKU, or Barcode..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            style={{ flex: '1 1 240px' }}
          />

          <select
            aria-label="Filter by category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.parent_name ? `${c.parent_name} › ${c.name}` : c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by stock status"
            value={stockStatus}
            onChange={(e) => setStockStatus(e.target.value)}
          >
            <option value="ALL">All Stock Statuses</option>
            <option value="IN_STOCK">In Stock</option>
            <option value="LOW_STOCK">Low Stock</option>
            <option value="OUT_OF_STOCK">Out of Stock</option>
            <option value="UNASSIGNED_BARCODE">Unassigned Barcode</option>
          </select>

          <select
            aria-label="Filter by warehouse"
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
          >
            <option value="">All Warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>
        </form>
      </search>

      {error ? (
        <div className="alert alert-danger" role="alert" style={{ marginBlockEnd: '1rem' }}>
          {error}
        </div>
      ) : null}
      {feedback ? (
        <div className="alert alert-success" role="status" style={{ marginBlockEnd: '1rem' }}>
          {feedback}
        </div>
      ) : null}

      {/* Product Data Table */}
      <div
        className="table-wrapper responsive-stack"
        tabIndex={0}
        role="region"
        aria-labelledby="catalog-table-caption"
      >
        <table>
          <caption id="catalog-table-caption">
            Showing {products.length} active SKU{products.length === 1 ? '' : 's'}
          </caption>
          <thead>
            <tr>
              <th scope="col">SKU</th>
              <th scope="col">Barcode</th>
              <th scope="col">Product Name</th>
              <th scope="col">Category</th>
              <th scope="col">Stock Quantity</th>
              {canReadCost ? <th scope="col">Cost Price</th> : null}
              <th scope="col">Selling Price</th>
              {canAdjust || canEdit || canDelete ? <th scope="col">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={canReadCost ? 8 : 7}>Loading catalog...</td>
              </tr>
            ) : products.length === 0 ? (
              <tr>
                <td colSpan={canReadCost ? 8 : 7}>No products match your active filters.</td>
              </tr>
            ) : (
              products.map((p) => (
                <tr key={p.id}>
                  <th scope="row" className="mono">
                    <Link to={`/inventory/products/${p.id}`}>{p.sku}</Link>
                  </th>
                  <td data-label="Barcode">
                    {p.barcode ? (
                      <span className="mono">{p.barcode}</span>
                    ) : (
                      <span className="badge badge-purple">Unassigned</span>
                    )}
                  </td>
                  <td data-label="Product Name">
                    <Link to={`/inventory/products/${p.id}`} style={{ fontWeight: 600 }}>
                      {p.name}
                    </Link>
                  </td>
                  <td data-label="Category">{p.category_name || '—'}</td>
                  <td data-label="Stock Quantity">
                    <div className="flex-row">
                      <strong className="num">
                        {p.total_available} / {p.total_on_hand} {p.unit_of_measure}
                      </strong>
                      {p.stock_status === 'OUT_OF_STOCK' ? (
                        <span className="badge badge-danger">Out of Stock</span>
                      ) : p.stock_status === 'LOW_STOCK' ? (
                        <span className="badge badge-warning">Low Stock</span>
                      ) : null}
                    </div>
                  </td>
                  {canReadCost ? (
                    <td data-label="Cost Price" className="num">
                      {formatCurrency(p.cost_price)}
                    </td>
                  ) : null}
                  <td data-label="Selling Price" className="num">
                    {formatCurrency(p.selling_price)}
                  </td>
                  {canAdjust || canEdit || canDelete ? (
                    <td data-label="Actions" className="no-print">
                      <div className="flex-row">
                        {canAdjust ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Decrease stock for ${p.name} by 1`}
                              onClick={() => handleQuickAdjust(p, -1)}
                            >
                              <Minus size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Increase stock for ${p.name} by 1`}
                              onClick={() => handleQuickAdjust(p, 1)}
                            >
                              <Plus size={13} aria-hidden="true" />
                            </button>
                          </>
                        ) : null}
                        {canEdit ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`Edit ${p.name}`}
                            onClick={() => openEditModal(p)}
                          >
                            <Edit3 size={13} aria-hidden="true" /> Edit
                          </button>
                        ) : null}
                        {canDelete ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            aria-label={`Delete ${p.name}`}
                            onClick={() => setDeleteTarget(p)}
                          >
                            <Trash2 size={13} aria-hidden="true" /> Delete
                          </button>
                        ) : null}
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Scan & Identify Modal */}
      <ModalDialog open={scanOpen} onClose={() => setScanOpen(false)} title="Scan & Identify" wide>
        {scanOpen ? (
          <Suspense fallback={<p className="hint">Loading barcode scanner...</p>}>
            <ScanIdentifyHub
              onDone={() => {
                setScanOpen(false);
                loadProducts();
              }}
            />
          </Suspense>
        ) : null}
      </ModalDialog>

      {/* Edit Product Modal */}
      <ModalDialog
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={`Edit Product${editTarget ? ` — ${editTarget.sku}` : ''}`}
      >
        <form onSubmit={handleEditSave}>
          <div className="field">
            <label htmlFor="edit-name">Product Name</label>
            <input
              id="edit-name"
              type="text"
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              required
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="edit-sku">SKU</label>
              <input
                id="edit-sku"
                type="text"
                className="mono"
                value={editForm.sku}
                onChange={(e) => setEditForm({ ...editForm, sku: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="edit-barcode">Barcode (blank = Unassigned)</label>
              <input
                id="edit-barcode"
                type="text"
                className="mono"
                value={editForm.barcode}
                onChange={(e) => setEditForm({ ...editForm, barcode: e.target.value })}
              />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="edit-cost">Cost Price</label>
              <input
                id="edit-cost"
                type="number"
                step="0.01"
                min="0"
                value={editForm.cost_price}
                onChange={(e) => setEditForm({ ...editForm, cost_price: Number(e.target.value) })}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="edit-sell">Selling Price</label>
              <input
                id="edit-sell"
                type="number"
                step="0.01"
                min="0"
                value={editForm.selling_price}
                onChange={(e) => setEditForm({ ...editForm, selling_price: Number(e.target.value) })}
                required
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="edit-reorder">Reorder Point</label>
            <input
              id="edit-reorder"
              type="number"
              min="0"
              value={editForm.reorder_point}
              onChange={(e) => setEditForm({ ...editForm, reorder_point: Number(e.target.value) })}
              required
            />
          </div>
          <div className="flex-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setEditTarget(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={editBusy}>
              {editBusy ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Delete Confirmation Dialog (Admin Only) */}
      <ModalDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Confirm Product Removal"
        footer={
          <>
            <button
              type="button"
              className="btn"
              autoFocus
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={deleteBusy}
              onClick={handleConfirmDelete}
            >
              {deleteBusy ? 'Deleting...' : 'Delete Product'}
            </button>
          </>
        }
      >
        <p>
          Are you sure you want to remove <strong>{deleteTarget?.name}</strong> (
          <span className="mono">{deleteTarget?.sku}</span>)? Products with historical stock
          ledger entries are safely archived to preserve audit integrity.
        </p>
      </ModalDialog>

      {/* Bulk CSV Import Modal */}
      <ModalDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Bulk CSV Product Import"
        wide
      >
        <form onSubmit={handleBulkImport}>
          <p className="hint">
            Paste CSV with headers:{' '}
            <code className="mono">
              sku,barcode,name,category,unit_of_measure,reorder_point,cost_price,selling_price,initial_stock
            </code>
          </p>
          <div className="field">
            <label htmlFor="csv-import-area">CSV Data</label>
            <textarea
              id="csv-import-area"
              className="mono"
              rows={7}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              required
            />
          </div>
          <div className="flex-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setImportOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={importBusy}>
              <Upload size={15} aria-hidden="true" />
              {importBusy ? 'Importing...' : 'Run Bulk Import'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Printable Barcode Label Sheet Modal */}
      <ModalDialog
        open={labelsOpen}
        onClose={() => setLabelsOpen(false)}
        title="Barcode & QR Label Sheet Generator"
        wide
        footer={
          <>
            <button type="button" className="btn" onClick={() => setLabelsOpen(false)}>
              Close
            </button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Printer size={15} aria-hidden="true" /> Print Labels
            </button>
          </>
        }
      >
        {labelsOpen ? (
          <Suspense fallback={<p className="hint">Generating barcode labels...</p>}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                gap: '0.85rem',
              }}
            >
              {products.slice(0, 12).map((p) => (
                <div
                  key={p.id}
                  className="card"
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem' }}
                >
                  <strong style={{ fontSize: '0.85rem', textAlign: 'center' }}>{p.name}</strong>
                  <BarcodeGraphic value={p.barcode || p.sku} mode="barcode" label={p.sku} />
                </div>
              ))}
            </div>
          </Suspense>
        ) : null}
      </ModalDialog>
    </div>
  );
}
