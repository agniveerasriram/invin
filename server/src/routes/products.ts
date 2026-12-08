import { Router } from 'express';
import { z } from 'zod';
import { generateEan13Barcode, generateSku } from '../../../shared/codes.js';
import { hasPermission } from '../../../shared/rbac.js';
import type { ProductDTO } from '../../../shared/types.js';
import { getDb, type DbClient } from '../db/index.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { recordAudit, recordStockTransaction } from '../utils/audit.js';

export const productsRouter = Router();

productsRouter.use(authenticate);

const variantSchema = z.object({
  name: z.string().min(1).max(100),
  sku_suffix: z.string().min(1).max(32),
  attributes: z.record(z.string()).default({}),
});

const createProductSchema = z.object({
  name: z.string().trim().min(1).max(200),
  sku: z.string().trim().min(2).max(64),
  barcode: z.string().trim().max(64).nullable().optional(),
  description: z.string().max(1000).nullable().optional(),
  category_id: z.number().int().positive().nullable().optional(),
  unit_of_measure: z.string().trim().min(1).max(20).default('EA'),
  reorder_point: z.number().int().min(0).default(10),
  cost_price: z.number().min(0).default(0),
  selling_price: z.number().min(0).default(0),
  initial_stock: z.number().int().min(0).default(0),
  warehouse_id: z.number().int().positive().optional(),
  variants: z.array(variantSchema).default([]),
});

const updateProductSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  sku: z.string().trim().min(2).max(64).optional(),
  barcode: z.string().trim().max(64).nullable().optional(),
  description: z.string().max(1000).nullable().optional(),
  category_id: z.number().int().positive().nullable().optional(),
  unit_of_measure: z.string().trim().min(1).max(20).optional(),
  reorder_point: z.number().int().min(0).optional(),
  cost_price: z.number().min(0).optional(),
  selling_price: z.number().min(0).optional(),
  variants: z.array(variantSchema).optional(),
});

const assignCodeSchema = z.object({
  barcode: z.string().trim().min(2).max(64).optional(),
  sku: z.string().trim().min(2).max(64).optional(),
});

interface RawProductRow extends Record<string, unknown> {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  description: string | null;
  category_id: number | null;
  category_name: string | null;
  unit_of_measure: string;
  reorder_point: number;
  cost_price: string | number;
  selling_price: string | number;
  variants: unknown;
  is_active: boolean;
  total_on_hand: string | number;
  total_reserved: string | number;
  total_available: string | number;
  created_at: string;
  updated_at: string;
}

export function projectProduct(row: RawProductRow, canReadCost: boolean): ProductDTO {
  const onHand = Number(row.total_on_hand ?? 0);
  const reserved = Number(row.total_reserved ?? 0);
  const available = Number(row.total_available ?? 0);
  const reorder = Number(row.reorder_point ?? 0);

  let stock_status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' = 'IN_STOCK';
  if (available <= 0) stock_status = 'OUT_OF_STOCK';
  else if (available <= reorder) stock_status = 'LOW_STOCK';

  const base: ProductDTO = {
    id: row.id,
    sku: row.sku,
    barcode: row.barcode,
    name: row.name,
    description: row.description,
    category_id: row.category_id,
    category_name: row.category_name,
    unit_of_measure: row.unit_of_measure,
    reorder_point: reorder,
    selling_price: Number(row.selling_price ?? 0),
    variants: Array.isArray(row.variants) ? (row.variants as ProductDTO['variants']) : [],
    is_active: row.is_active,
    total_on_hand: onHand,
    total_reserved: reserved,
    total_available: available,
    stock_status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };

  if (canReadCost) {
    base.cost_price = Number(row.cost_price ?? 0);
  }
  return base;
}

async function checkDuplicateSkuOrBarcode(
  db: DbClient,
  opts: { sku?: string | null; barcode?: string | null; excludeProductId?: number },
): Promise<{ field: 'sku' | 'barcode'; message: string } | null> {
  if (opts.sku) {
    const skuRes = await db.query<{ id: number }>(
      `SELECT id FROM products WHERE LOWER(sku) = LOWER($1) AND ($2::int IS NULL OR id <> $2)`,
      [opts.sku.trim(), opts.excludeProductId ?? null],
    );
    if (skuRes.rows.length > 0) {
      return { field: 'sku', message: `SKU "${opts.sku.trim()}" is already assigned to another product.` };
    }
  }
  if (opts.barcode) {
    const bcRes = await db.query<{ id: number }>(
      `SELECT id FROM products WHERE barcode = $1 AND ($2::int IS NULL OR id <> $2)`,
      [opts.barcode.trim(), opts.excludeProductId ?? null],
    );
    if (bcRes.rows.length > 0) {
      return { field: 'barcode', message: `Barcode "${opts.barcode.trim()}" is already assigned to another product.` };
    }
  }
  return null;
}

productsRouter.get('/', requirePermission('products:read'), async (req, res, next) => {
  try {
    const db = await getDb();
    const canReadCost = hasPermission(req.user!.role, 'products:read_cost');

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : null;
    const stockStatus = typeof req.query.stockStatus === 'string' ? req.query.stockStatus : 'ALL';
    const includeArchived = req.query.includeArchived === 'true';

    const params: unknown[] = [];
    const whereClauses: string[] = [];

    if (!includeArchived) {
      whereClauses.push('p.is_active = TRUE');
    }
    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      whereClauses.push(
        `(p.name ILIKE $${idx} OR p.sku ILIKE $${idx} OR COALESCE(p.barcode, '') ILIKE $${idx})`,
      );
    }
    if (categoryId && Number.isFinite(categoryId)) {
      params.push(categoryId);
      whereClauses.push(`p.category_id = $${params.length}`);
    }
    if (stockStatus === 'UNASSIGNED_BARCODE') {
      whereClauses.push('p.barcode IS NULL');
    }

    let whFilter = '';
    if (warehouseId && Number.isFinite(warehouseId)) {
      params.push(warehouseId);
      whFilter = `AND il.warehouse_id = $${params.length}`;
    }

    const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const sql = `
      SELECT
        p.id, p.sku, p.barcode, p.name, p.description, p.category_id,
        c.name AS category_name, p.unit_of_measure, p.reorder_point,
        ${canReadCost ? 'p.cost_price,' : '0 AS cost_price,'}
        p.selling_price, p.variants, p.is_active, p.created_at, p.updated_at,
        COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_on_hand,
        COALESCE(SUM(il.quantity_reserved), 0)::int AS total_reserved,
        COALESCE(SUM(il.quantity_available), 0)::int AS total_available
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN inventory_levels il ON il.product_id = p.id ${whFilter}
      ${whereSql}
      GROUP BY p.id, c.name
      ORDER BY p.updated_at DESC, p.id DESC
    `;

    const result = await db.query<RawProductRow>(sql, params);
    let items = result.rows.map((r) => projectProduct(r, canReadCost));

    if (stockStatus === 'LOW_STOCK') {
      items = items.filter((i) => i.stock_status === 'LOW_STOCK');
    } else if (stockStatus === 'OUT_OF_STOCK') {
      items = items.filter((i) => i.stock_status === 'OUT_OF_STOCK');
    } else if (stockStatus === 'IN_STOCK') {
      items = items.filter((i) => i.stock_status === 'IN_STOCK');
    }

    res.json({ products: items, total: items.length });
  } catch (err) {
    next(err);
  }
});

productsRouter.get(
  '/generate-codes',
  requirePermission('codes:assign_generate'),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
      let catName: string | null = null;
      if (categoryId && Number.isFinite(categoryId)) {
        const catRes = await db.query<{ name: string }>('SELECT name FROM categories WHERE id = $1', [
          categoryId,
        ]);
        catName = catRes.rows[0]?.name ?? null;
      }

      let sku = generateSku(catName);
      for (let attempt = 0; attempt < 10; attempt++) {
        const exists = await db.query('SELECT 1 FROM products WHERE LOWER(sku) = LOWER($1)', [sku]);
        if (exists.rows.length === 0) break;
        sku = generateSku(catName);
      }

      let barcode = generateEan13Barcode();
      for (let attempt = 0; attempt < 10; attempt++) {
        const exists = await db.query('SELECT 1 FROM products WHERE barcode = $1', [barcode]);
        if (exists.rows.length === 0) break;
        barcode = generateEan13Barcode();
      }

      res.json({ sku, barcode });
    } catch (err) {
      next(err);
    }
  },
);

productsRouter.get('/export/csv', requirePermission('products:read'), async (req, res, next) => {
  try {
    const db = await getDb();
    const canReadCost = hasPermission(req.user!.role, 'products:read_cost');
    const result = await db.query<RawProductRow>(
      `SELECT
         p.id, p.sku, p.barcode, p.name, p.description, p.category_id,
         c.name AS category_name, p.unit_of_measure, p.reorder_point,
         ${canReadCost ? 'p.cost_price,' : '0 AS cost_price,'}
         p.selling_price, p.variants, p.is_active, p.created_at, p.updated_at,
         COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_on_hand,
         COALESCE(SUM(il.quantity_reserved), 0)::int AS total_reserved,
         COALESCE(SUM(il.quantity_available), 0)::int AS total_available
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN inventory_levels il ON il.product_id = p.id
       WHERE p.is_active = TRUE
       GROUP BY p.id, c.name
       ORDER BY p.sku ASC`,
    );

    const escapeCsv = (val: unknown) => {
      const s = val === null || val === undefined ? '' : String(val);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const headers = [
      'SKU',
      'Barcode',
      'Product Name',
      'Category',
      'UOM',
      'On Hand',
      'Reserved',
      'Available',
      'Reorder Point',
      ...(canReadCost ? ['Cost Price'] : []),
      'Selling Price',
    ];

    const lines = [headers.map(escapeCsv).join(',')];
    for (const row of result.rows) {
      const p = projectProduct(row, canReadCost);
      lines.push(
        [
          p.sku,
          p.barcode ?? 'Unassigned',
          p.name,
          p.category_name ?? '',
          p.unit_of_measure,
          p.total_on_hand,
          p.total_reserved,
          p.total_available,
          p.reorder_point,
          ...(canReadCost ? [p.cost_price?.toFixed(2) ?? '0.00'] : []),
          p.selling_price.toFixed(2),
        ]
          .map(escapeCsv)
          .join(','),
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="invin-products-catalog.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  } catch (err) {
    next(err);
  }
});

const bulkImportSchema = z.object({
  warehouse_id: z.number().int().positive().optional(),
  rows: z.array(
    z.object({
      sku: z.string().trim().min(2).max(64),
      barcode: z.string().trim().max(64).nullable().optional(),
      name: z.string().trim().min(1).max(200),
      category: z.string().trim().optional(),
      unit_of_measure: z.string().trim().default('EA'),
      reorder_point: z.number().int().min(0).default(10),
      cost_price: z.number().min(0).default(0),
      selling_price: z.number().min(0).default(0),
      initial_stock: z.number().int().min(0).default(0),
    }),
  ),
});

productsRouter.post('/import/csv', requirePermission('products:create'), async (req, res, next) => {
  try {
    const parsed = bulkImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid CSV import payload', issues: parsed.error.issues });
      return;
    }

    const db = await getDb();
    const result = await db.transaction(async (tx) => {
      let targetWarehouseId = parsed.data.warehouse_id;
      if (!targetWarehouseId) {
        const wh = await tx.query<{ id: number }>(
          'SELECT id FROM warehouses WHERE is_active = TRUE ORDER BY id ASC LIMIT 1',
        );
        targetWarehouseId = wh.rows[0]?.id;
      }

      const catsRes = await tx.query<{ id: number; name: string }>('SELECT id, name FROM categories');
      const catByName = new Map(catsRes.rows.map((c) => [c.name.toLowerCase(), c.id]));

      let created = 0;
      const errors: Array<{ row: number; sku: string; error: string }> = [];

      for (let i = 0; i < parsed.data.rows.length; i++) {
        const item = parsed.data.rows[i];
        const cleanBarcode = item.barcode?.trim() ? item.barcode.trim() : null;
        const dup = await checkDuplicateSkuOrBarcode(tx, {
          sku: item.sku,
          barcode: cleanBarcode,
        });
        if (dup) {
          errors.push({ row: i + 1, sku: item.sku, error: dup.message });
          continue;
        }

        const catId = item.category ? catByName.get(item.category.toLowerCase()) ?? null : null;
        const prodRes = await tx.query<{ id: number }>(
          `INSERT INTO products (sku, barcode, name, category_id, unit_of_measure, reorder_point, cost_price, selling_price)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [
            item.sku.trim(),
            cleanBarcode,
            item.name.trim(),
            catId,
            item.unit_of_measure,
            item.reorder_point,
            item.cost_price,
            item.selling_price,
          ],
        );

        const productId = prodRes.rows[0].id;
        if (targetWarehouseId && item.initial_stock > 0) {
          await tx.query(
            `INSERT INTO inventory_levels (product_id, warehouse_id, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, 0)`,
            [productId, targetWarehouseId, item.initial_stock],
          );
          await recordStockTransaction(tx, {
            productId,
            warehouseId: targetWarehouseId,
            type: 'IN',
            quantityChange: item.initial_stock,
            unitCost: item.cost_price,
            reason: 'CSV Bulk Import Initial Stock',
            referenceType: 'IMPORT',
            referenceId: `IMP-${Date.now()}`,
            userId: req.user!.id,
          });
        }
        created++;
      }

      await recordAudit(tx, {
        user: req.user!,
        action: 'PRODUCTS_BULK_IMPORT',
        entityType: 'product',
        details: { created, failed: errors.length },
      });

      return { created, errors };
    });

    res.status(result.errors.length && result.created === 0 ? 409 : 201).json(result);
  } catch (err) {
    next(err);
  }
});

productsRouter.get('/:id', requirePermission('products:read'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid product ID' });
      return;
    }

    const db = await getDb();
    const canReadCost = hasPermission(req.user!.role, 'products:read_cost');

    const prodRes = await db.query<RawProductRow>(
      `SELECT
        p.id, p.sku, p.barcode, p.name, p.description, p.category_id,
        c.name AS category_name, p.unit_of_measure, p.reorder_point,
        ${canReadCost ? 'p.cost_price,' : '0 AS cost_price,'}
        p.selling_price, p.variants, p.is_active, p.created_at, p.updated_at,
        COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_on_hand,
        COALESCE(SUM(il.quantity_reserved), 0)::int AS total_reserved,
        COALESCE(SUM(il.quantity_available), 0)::int AS total_available
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN inventory_levels il ON il.product_id = p.id
       WHERE p.id = $1
       GROUP BY p.id, c.name`,
      [id],
    );

    if (!prodRes.rows[0]) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }

    const levelsRes = await db.query(
      `SELECT il.id, il.product_id, il.warehouse_id, w.name AS warehouse_name, w.code AS warehouse_code,
              il.bin_id, COALESCE(wb.bin_code, w.bin_code) AS bin_code,
              il.quantity_on_hand, il.quantity_reserved, il.quantity_available, il.batch_lot, il.expiry_date
       FROM inventory_levels il
       JOIN warehouses w ON w.id = il.warehouse_id
       LEFT JOIN warehouse_bins wb ON wb.id = il.bin_id
       WHERE il.product_id = $1
       ORDER BY w.id ASC`,
      [id],
    );

    const txRes = await db.query(
      `SELECT st.id, st.product_id, st.warehouse_id, w.name AS warehouse_name, st.bin_id,
              wb.bin_code, st.type, st.quantity_change,
              ${canReadCost ? 'st.unit_cost,' : 'NULL::numeric AS unit_cost,'}
              st.reason, st.reference_type, st.reference_id, st.user_id, u.name AS user_name, st.timestamp
       FROM stock_transactions st
       JOIN warehouses w ON w.id = st.warehouse_id
       LEFT JOIN warehouse_bins wb ON wb.id = st.bin_id
       JOIN users u ON u.id = st.user_id
       WHERE st.product_id = $1
       ORDER BY st.timestamp DESC, st.id DESC
       LIMIT 40`,
      [id],
    );

    res.json({
      product: {
        ...projectProduct(prodRes.rows[0], canReadCost),
        levels: levelsRes.rows,
      },
      transactions: txRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

productsRouter.post('/', requirePermission('products:create'), async (req, res, next) => {
  try {
    const parsed = createProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', issues: parsed.error.issues });
      return;
    }

    const data = parsed.data;
    const cleanBarcode = data.barcode?.trim() ? data.barcode.trim() : null;
    const db = await getDb();

    const product = await db.transaction(async (tx) => {
      const dup = await checkDuplicateSkuOrBarcode(tx, {
        sku: data.sku,
        barcode: cleanBarcode,
      });
      if (dup) {
        const err = new Error(dup.message) as Error & { status?: number; field?: string };
        err.status = 409;
        err.field = dup.field;
        throw err;
      }

      const prodRes = await tx.query<{ id: number }>(
        `INSERT INTO products
          (sku, barcode, name, description, category_id, unit_of_measure, reorder_point, cost_price, selling_price, variants)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
         RETURNING id`,
        [
          data.sku.trim(),
          cleanBarcode,
          data.name.trim(),
          data.description ?? null,
          data.category_id ?? null,
          data.unit_of_measure,
          data.reorder_point,
          data.cost_price,
          data.selling_price,
          JSON.stringify(data.variants),
        ],
      );
      const productId = prodRes.rows[0].id;

      let targetWhId = data.warehouse_id;
      if (!targetWhId) {
        const firstWh = await tx.query<{ id: number }>(
          'SELECT id FROM warehouses WHERE is_active = TRUE ORDER BY id ASC LIMIT 1',
        );
        targetWhId = firstWh.rows[0]?.id;
      }

      if (targetWhId) {
        const firstBin = await tx.query<{ id: number }>(
          'SELECT id FROM warehouse_bins WHERE warehouse_id = $1 AND is_active = TRUE ORDER BY id ASC LIMIT 1',
          [targetWhId],
        );
        await tx.query(
          `INSERT INTO inventory_levels (product_id, warehouse_id, bin_id, quantity_on_hand, quantity_reserved)
           VALUES ($1, $2, $3, $4, 0)`,
          [productId, targetWhId, firstBin.rows[0]?.id ?? null, data.initial_stock],
        );

        if (data.initial_stock > 0) {
          await recordStockTransaction(tx, {
            productId,
            warehouseId: targetWhId,
            binId: firstBin.rows[0]?.id ?? null,
            type: 'IN',
            quantityChange: data.initial_stock,
            unitCost: data.cost_price,
            reason: 'Initial Stock on Product Creation',
            referenceType: 'PRODUCT_CREATE',
            referenceId: data.sku.trim(),
            userId: req.user!.id,
          });
        }
      }

      await recordAudit(tx, {
        user: req.user!,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: productId,
        details: { sku: data.sku.trim(), barcode: cleanBarcode, initial_stock: data.initial_stock },
      });

      const fetched = await tx.query<RawProductRow>(
        `SELECT
          p.id, p.sku, p.barcode, p.name, p.description, p.category_id,
          c.name AS category_name, p.unit_of_measure, p.reorder_point,
          p.cost_price, p.selling_price, p.variants, p.is_active, p.created_at, p.updated_at,
          COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_on_hand,
          COALESCE(SUM(il.quantity_reserved), 0)::int AS total_reserved,
          COALESCE(SUM(il.quantity_available), 0)::int AS total_available
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN inventory_levels il ON il.product_id = p.id
         WHERE p.id = $1
         GROUP BY p.id, c.name`,
        [productId],
      );
      return projectProduct(fetched.rows[0], true);
    });

    res.status(201).json({ product });
  } catch (err) {
    const customErr = err as Error & { status?: number; field?: string };
    if (customErr.status === 409) {
      res.status(409).json({ error: customErr.message, field: customErr.field });
      return;
    }
    next(err);
  }
});

productsRouter.patch('/:id', requirePermission('products:edit'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid product ID' });
      return;
    }

    const parsed = updateProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', issues: parsed.error.issues });
      return;
    }

    const data = parsed.data;
    const db = await getDb();

    const updated = await db.transaction(async (tx) => {
      const existing = await tx.query<{ id: number; sku: string; barcode: string | null }>(
        'SELECT id, sku, barcode FROM products WHERE id = $1',
        [id],
      );
      if (!existing.rows[0]) {
        const err = new Error('Product not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }

      const cleanBarcode =
        data.barcode === undefined ? undefined : data.barcode?.trim() ? data.barcode.trim() : null;

      const dup = await checkDuplicateSkuOrBarcode(tx, {
        sku: data.sku,
        barcode: cleanBarcode ?? undefined,
        excludeProductId: id,
      });
      if (dup) {
        const err = new Error(dup.message) as Error & { status?: number; field?: string };
        err.status = 409;
        err.field = dup.field;
        throw err;
      }

      await tx.query(
        `UPDATE products SET
           name = COALESCE($1, name),
           sku = COALESCE($2, sku),
           barcode = CASE WHEN $3::boolean THEN $4 ELSE barcode END,
           description = COALESCE($5, description),
           category_id = CASE WHEN $6::boolean THEN $7 ELSE category_id END,
           unit_of_measure = COALESCE($8, unit_of_measure),
           reorder_point = COALESCE($9, reorder_point),
           cost_price = COALESCE($10, cost_price),
           selling_price = COALESCE($11, selling_price),
           variants = COALESCE($12::jsonb, variants),
           updated_at = NOW()
         WHERE id = $13`,
        [
          data.name ?? null,
          data.sku ?? null,
          data.barcode !== undefined,
          cleanBarcode ?? null,
          data.description === undefined ? null : data.description,
          data.category_id !== undefined,
          data.category_id ?? null,
          data.unit_of_measure ?? null,
          data.reorder_point ?? null,
          data.cost_price ?? null,
          data.selling_price ?? null,
          data.variants ? JSON.stringify(data.variants) : null,
          id,
        ],
      );

      await recordAudit(tx, {
        user: req.user!,
        action: 'PRODUCT_UPDATED',
        entityType: 'product',
        entityId: id,
        details: data as Record<string, unknown>,
      });

      const fetched = await tx.query<RawProductRow>(
        `SELECT
          p.id, p.sku, p.barcode, p.name, p.description, p.category_id,
          c.name AS category_name, p.unit_of_measure, p.reorder_point,
          p.cost_price, p.selling_price, p.variants, p.is_active, p.created_at, p.updated_at,
          COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_on_hand,
          COALESCE(SUM(il.quantity_reserved), 0)::int AS total_reserved,
          COALESCE(SUM(il.quantity_available), 0)::int AS total_available
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN inventory_levels il ON il.product_id = p.id
         WHERE p.id = $1
         GROUP BY p.id, c.name`,
        [id],
      );
      return projectProduct(fetched.rows[0], true);
    });

    res.json({ product: updated });
  } catch (err) {
    const customErr = err as Error & { status?: number; field?: string };
    if (customErr.status === 404) {
      res.status(404).json({ error: customErr.message });
      return;
    }
    if (customErr.status === 409) {
      res.status(409).json({ error: customErr.message, field: customErr.field });
      return;
    }
    next(err);
  }
});

productsRouter.patch(
  '/:id/assign-code',
  requirePermission('codes:assign_generate'),
  async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: 'Invalid product ID' });
        return;
      }

      const parsed = assignCodeSchema.safeParse(req.body);
      if (!parsed.success || (!parsed.data.barcode && !parsed.data.sku)) {
        res.status(400).json({ error: 'Provide barcode or sku to assign.' });
        return;
      }

      const db = await getDb();
      const updated = await db.transaction(async (tx) => {
        const existing = await tx.query<{ id: number; name: string }>(
          'SELECT id, name FROM products WHERE id = $1 AND is_active = TRUE',
          [id],
        );
        if (!existing.rows[0]) {
          const err = new Error('Product not found') as Error & { status?: number };
          err.status = 404;
          throw err;
        }

        const dup = await checkDuplicateSkuOrBarcode(tx, {
          sku: parsed.data.sku,
          barcode: parsed.data.barcode,
          excludeProductId: id,
        });
        if (dup) {
          const err = new Error(dup.message) as Error & { status?: number; field?: string };
          err.status = 409;
          err.field = dup.field;
          throw err;
        }

        await tx.query(
          `UPDATE products SET
             barcode = COALESCE($1, barcode),
             sku = COALESCE($2, sku),
             updated_at = NOW()
           WHERE id = $3`,
          [parsed.data.barcode?.trim() ?? null, parsed.data.sku?.trim() ?? null, id],
        );

        await recordAudit(tx, {
          user: req.user!,
          action: 'PRODUCT_CODE_ASSIGNED',
          entityType: 'product',
          entityId: id,
          details: parsed.data,
        });

        const fetched = await tx.query<RawProductRow>(
          `SELECT
            p.id, p.sku, p.barcode, p.name, p.description, p.category_id,
            c.name AS category_name, p.unit_of_measure, p.reorder_point,
            p.cost_price, p.selling_price, p.variants, p.is_active, p.created_at, p.updated_at,
            COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_on_hand,
            COALESCE(SUM(il.quantity_reserved), 0)::int AS total_reserved,
            COALESCE(SUM(il.quantity_available), 0)::int AS total_available
           FROM products p
           LEFT JOIN categories c ON c.id = p.category_id
           LEFT JOIN inventory_levels il ON il.product_id = p.id
           WHERE p.id = $1
           GROUP BY p.id, c.name`,
          [id],
        );
        return projectProduct(fetched.rows[0], true);
      });

      res.json({ product: updated });
    } catch (err) {
      const customErr = err as Error & { status?: number; field?: string };
      if (customErr.status === 404) {
        res.status(404).json({ error: customErr.message });
        return;
      }
      if (customErr.status === 409) {
        res.status(409).json({ error: customErr.message, field: customErr.field });
        return;
      }
      next(err);
    }
  },
);

productsRouter.delete('/:id', requirePermission('products:delete'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid product ID' });
      return;
    }

    const db = await getDb();
    const outcome = await db.transaction(async (tx) => {
      const existing = await tx.query<{ id: number; sku: string; name: string }>(
        'SELECT id, sku, name FROM products WHERE id = $1',
        [id],
      );
      if (!existing.rows[0]) {
        const err = new Error('Product not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }

      const refs = await tx.query<{ cnt: number }>(
        `SELECT (
           (SELECT COUNT(*)::int FROM stock_transactions WHERE product_id = $1) +
           (SELECT COUNT(*)::int FROM order_items WHERE product_id = $1)
         )::int AS cnt`,
        [id],
      );

      let mode: 'hard' | 'archived' = 'hard';
      if (Number(refs.rows[0]?.cnt ?? 0) > 0) {
        await tx.query('UPDATE products SET is_active = FALSE, updated_at = NOW() WHERE id = $1', [
          id,
        ]);
        mode = 'archived';
      } else {
        await tx.query('DELETE FROM products WHERE id = $1', [id]);
      }

      await recordAudit(tx, {
        user: req.user!,
        action: mode === 'archived' ? 'PRODUCT_ARCHIVED' : 'PRODUCT_DELETED',
        entityType: 'product',
        entityId: id,
        details: { sku: existing.rows[0].sku, name: existing.rows[0].name, mode },
      });

      return mode;
    });

    res.json({ deleted: true, mode: outcome });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 404) {
      res.status(404).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});
