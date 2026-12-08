import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Sparkles } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { CategoryDTO, ProductDTO, WarehouseDTO } from '@shared/types';
import { BarcodeGraphic } from '../components/BarcodeGraphic';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';

export function CreateProductPage() {
  const { announce } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseDTO[]>([]);
  const [uoms, setUoms] = useState<string[]>(['EA', 'BOX', 'PACK', 'BUNDLE', 'ROLL', 'CASE']);

  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [sku, setSku] = useState(searchParams.get('sku') ?? '');
  const [barcode, setBarcode] = useState(searchParams.get('barcode') ?? '');
  const [initialStock, setInitialStock] = useState('0');
  const [warehouseId, setWarehouseId] = useState('');
  const [unitOfMeasure, setUnitOfMeasure] = useState('EA');
  const [reorderPoint, setReorderPoint] = useState('10');
  const [costPrice, setCostPrice] = useState('0');
  const [sellingPrice, setSellingPrice] = useState('0');
  const [description, setDescription] = useState('');

  const [fieldErrors, setFieldErrors] = useState<{ sku?: string; barcode?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      apiRequest<{ categories: CategoryDTO[] }>('/api/categories'),
      apiRequest<{ warehouses: WarehouseDTO[] }>('/api/warehouses'),
      apiRequest<{ preferences?: { unitsOfMeasure?: string[] } }>('/api/settings/preferences'),
    ])
      .then(([catRes, whRes, prefRes]) => {
        setCategories(catRes.categories);
        setWarehouses(whRes.warehouses);
        if (whRes.warehouses[0]) setWarehouseId(String(whRes.warehouses[0].id));
        if (prefRes.preferences?.unitsOfMeasure?.length) {
          setUoms(prefRes.preferences.unitsOfMeasure);
        }
      })
      .catch(() => {});
  }, []);

  const handleAutoGenerate = async (target: 'sku' | 'barcode' | 'both') => {
    setSubmitError(null);
    try {
      const qs = categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : '';
      const data = await apiRequest<{ sku: string; barcode: string }>(
        `/api/products/generate-codes${qs}`,
      );
      if (target === 'sku' || target === 'both') {
        setSku(data.sku);
        setFieldErrors((prev) => ({ ...prev, sku: undefined }));
      }
      if (target === 'barcode' || target === 'both') {
        setBarcode(data.barcode);
        setFieldErrors((prev) => ({ ...prev, barcode: undefined }));
      }
      announce('Generated unique identifier code.');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Code generation failed');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setFieldErrors({});
    setBusy(true);

    try {
      const data = await apiRequest<{ product: ProductDTO }>('/api/products', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          category_id: categoryId ? Number(categoryId) : null,
          sku: sku.trim(),
          barcode: barcode.trim() || null,
          initial_stock: Number(initialStock || 0),
          warehouse_id: warehouseId ? Number(warehouseId) : undefined,
          unit_of_measure: unitOfMeasure,
          reorder_point: Number(reorderPoint || 0),
          cost_price: Number(costPrice || 0),
          selling_price: Number(sellingPrice || 0),
          description: description.trim() || null,
        }),
      });
      announce(`Created product ${data.product.name}`);
      navigate(`/inventory/products/${data.product.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.field) {
        setFieldErrors({ [err.field]: err.message });
        document.getElementById(`prod-${err.field}`)?.focus();
      }
      setSubmitError(err instanceof Error ? err.message : 'Failed to create product');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <Link to="/inventory/products" className="flex-row" style={{ marginBlockEnd: '0.4rem', fontSize: '0.88rem' }}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to Product Catalog
          </Link>
          <h1 className="page-title">Create Inventory Product</h1>
          <p className="page-subtitle">
            Register a new SKU with optional barcode, initial warehouse stock, and duplicate protection.
          </p>
        </div>
      </div>

      {submitError ? (
        <div className="alert alert-danger" role="alert" style={{ marginBlockEnd: '1rem' }}>
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{submitError}</span>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="grid-2">
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Core Product Details</h2>

          <div className="field">
            <label htmlFor="prod-name">Product Name *</label>
            <input
              id="prod-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Zebra ZD421 Thermal Label Printer"
              required
            />
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="prod-category">Category</label>
              <select
                id="prod-category"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parent_name ? `${c.parent_name} › ${c.name}` : c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="prod-uom">Unit of Measure</label>
              <select
                id="prod-uom"
                value={unitOfMeasure}
                onChange={(e) => setUnitOfMeasure(e.target.value)}
              >
                {uoms.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="prod-cost">Cost Price (USD) *</label>
              <input
                id="prod-cost"
                type="number"
                step="0.01"
                min="0"
                value={costPrice}
                onChange={(e) => setCostPrice(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="prod-sell">Selling Price (USD) *</label>
              <input
                id="prod-sell"
                type="number"
                step="0.01"
                min="0"
                value={sellingPrice}
                onChange={(e) => setSellingPrice(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="prod-stock">Initial Stock Quantity *</label>
              <input
                id="prod-stock"
                type="number"
                min="0"
                value={initialStock}
                onChange={(e) => setInitialStock(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="prod-warehouse">Initial Warehouse</label>
              <select
                id="prod-warehouse"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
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
            <label htmlFor="prod-reorder">Low-Stock Reorder Point</label>
            <input
              id="prod-reorder"
              type="number"
              min="0"
              value={reorderPoint}
              onChange={(e) => setReorderPoint(e.target.value)}
              required
            />
          </div>

          <div className="field" style={{ marginBlockEnd: 0 }}>
            <label htmlFor="prod-desc">Description / Technical Notes</label>
            <textarea
              id="prod-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional dimensions, voltage, or handling instructions..."
            />
          </div>
        </div>

        {/* Identification & Barcode Generation Card */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div className="page-header" style={{ marginBlockEnd: '0.75rem' }}>
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>SKU &amp; Barcode Identification</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleAutoGenerate('both')}
              >
                <Sparkles size={14} aria-hidden="true" /> Generate Both
              </button>
            </div>

            <div className="field">
              <label htmlFor="prod-sku">SKU (Unique) *</label>
              <span id="sku-hint" className="hint">
                Unique internal Stock Keeping Unit identifier.
              </span>
              <div className="flex-row">
                <input
                  id="prod-sku"
                  type="text"
                  className={`mono${fieldErrors.sku ? ' user-invalid-fallback' : ''}`}
                  value={sku}
                  onChange={(e) => {
                    setSku(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, sku: undefined }));
                  }}
                  aria-describedby="sku-hint"
                  aria-invalid={fieldErrors.sku ? 'true' : 'false'}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleAutoGenerate('sku')}
                >
                  <Sparkles size={15} aria-hidden="true" /> Auto-Generate
                </button>
              </div>
              {fieldErrors.sku ? (
                <span className="error-msg" style={{ display: 'block' }}>
                  {fieldErrors.sku}
                </span>
              ) : null}
            </div>

            <div className="field">
              <label htmlFor="prod-barcode">Barcode (Unique, Optional)</label>
              <span id="barcode-hint" className="hint">
                Leave blank to mark as “Unassigned” and bind later during receiving/scanning.
              </span>
              <div className="flex-row">
                <input
                  id="prod-barcode"
                  type="text"
                  className={`mono${fieldErrors.barcode ? ' user-invalid-fallback' : ''}`}
                  value={barcode}
                  onChange={(e) => {
                    setBarcode(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, barcode: undefined }));
                  }}
                  aria-describedby="barcode-hint"
                  aria-invalid={fieldErrors.barcode ? 'true' : 'false'}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleAutoGenerate('barcode')}
                >
                  <Sparkles size={15} aria-hidden="true" /> Auto-Generate
                </button>
              </div>
              {fieldErrors.barcode ? (
                <span className="error-msg" style={{ display: 'block' }}>
                  {fieldErrors.barcode}
                </span>
              ) : null}
            </div>

            {barcode.trim() || sku.trim() ? (
              <div style={{ marginBlockStart: '1rem' }}>
                <p className="hint" style={{ marginBlockEnd: '0.5rem' }}>
                  Live Label Preview:
                </p>
                <div className="flex-row">
                  <BarcodeGraphic
                    value={barcode.trim() || sku.trim()}
                    mode="barcode"
                    label={sku.trim() || 'PREVIEW'}
                  />
                  <BarcodeGraphic value={barcode.trim() || sku.trim()} mode="qr" />
                </div>
              </div>
            ) : null}
          </div>

          <div
            className="flex-row"
            style={{
              justifyContent: 'flex-end',
              marginBlockStart: '1.5rem',
              paddingBlockStart: '1rem',
              borderBlockStart: '1px solid var(--border-color)',
            }}
          >
            <Link to="/inventory/products" className="btn">
              Cancel
            </Link>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Creating Product...' : 'Save & Create Product'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
