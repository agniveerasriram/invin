import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';

export const warehousesRouter = Router();
warehousesRouter.use(authenticate);

warehousesRouter.get('/', requirePermission('warehouses:read'), async (_req, res, next) => {
  try {
    const db = await getDb();
    const result = await db.query(
      `SELECT w.*,
              COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_units,
              COUNT(DISTINCT il.product_id) FILTER (WHERE il.quantity_on_hand > 0)::int AS sku_count
       FROM warehouses w
       LEFT JOIN inventory_levels il ON il.warehouse_id = w.id
       GROUP BY w.id
       ORDER BY w.id ASC`,
    );

    const binsRes = await db.query(
      'SELECT * FROM warehouse_bins ORDER BY warehouse_id ASC, bin_code ASC',
    );
    const binsByWh = new Map<number, unknown[]>();
    for (const b of binsRes.rows) {
      const whId = Number(b.warehouse_id);
      if (!binsByWh.has(whId)) binsByWh.set(whId, []);
      binsByWh.get(whId)!.push(b);
    }

    const warehouses = result.rows.map((w) => ({
      ...w,
      bins: binsByWh.get(Number(w.id)) ?? [],
    }));

    res.json({ warehouses });
  } catch (err) {
    next(err);
  }
});

const warehouseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(24),
  address: z.string().trim().min(2).max(300),
  bin_code: z.string().trim().min(2).max(40),
  capacity_units: z.number().int().positive().default(10000),
  is_active: z.boolean().default(true),
});

warehousesRouter.post('/', requirePermission('warehouses:manage'), async (req, res, next) => {
  try {
    const parsed = warehouseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid warehouse data', issues: parsed.error.issues });
      return;
    }

    const db = await getDb();
    const existing = await db.query(
      'SELECT id FROM warehouses WHERE LOWER(name) = LOWER($1) OR LOWER(code) = LOWER($2)',
      [parsed.data.name, parsed.data.code],
    );
    if (existing.rows.length > 0) {
      res.status(409).json({ error: 'Warehouse name or code already exists.' });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const r = await tx.query<{ id: number }>(
        `INSERT INTO warehouses (name, code, address, bin_code, capacity_units, is_active)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          parsed.data.name,
          parsed.data.code.toUpperCase(),
          parsed.data.address,
          parsed.data.bin_code,
          parsed.data.capacity_units,
          parsed.data.is_active,
        ],
      );
      const parts = parsed.data.bin_code.split('-');
      await tx.query(
        `INSERT INTO warehouse_bins (warehouse_id, bin_code, aisle, rack, shelf, bin, capacity, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)`,
        [
          r.rows[0].id,
          parsed.data.bin_code,
          parts[0] || 'A1',
          parts[1] || 'R01',
          parts[2] || 'S1',
          parts[3] || 'B01',
          Math.min(1000, parsed.data.capacity_units),
        ],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'WAREHOUSE_CREATED',
        entityType: 'warehouse',
        entityId: r.rows[0].id,
        details: { code: parsed.data.code, name: parsed.data.name },
      });
      return r.rows[0];
    });

    res.status(201).json({ warehouse: created });
  } catch (err) {
    next(err);
  }
});

warehousesRouter.patch('/:id', requirePermission('warehouses:manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = warehouseSchema.partial().safeParse(req.body);
    if (!Number.isFinite(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid warehouse update payload' });
      return;
    }

    const db = await getDb();
    const updated = await db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE warehouses SET
           name = COALESCE($1, name),
           code = COALESCE($2, code),
           address = COALESCE($3, address),
           bin_code = COALESCE($4, bin_code),
           capacity_units = COALESCE($5, capacity_units),
           is_active = COALESCE($6, is_active)
         WHERE id = $7
         RETURNING *`,
        [
          parsed.data.name ?? null,
          parsed.data.code?.toUpperCase() ?? null,
          parsed.data.address ?? null,
          parsed.data.bin_code ?? null,
          parsed.data.capacity_units ?? null,
          parsed.data.is_active ?? null,
          id,
        ],
      );
      if (!r.rows[0]) return null;
      await recordAudit(tx, {
        user: req.user!,
        action: 'WAREHOUSE_UPDATED',
        entityType: 'warehouse',
        entityId: id,
        details: parsed.data as Record<string, unknown>,
      });
      return r.rows[0];
    });

    if (!updated) {
      res.status(404).json({ error: 'Warehouse not found' });
      return;
    }
    res.json({ warehouse: updated });
  } catch (err) {
    next(err);
  }
});

// Bin Mapping
warehousesRouter.get('/bins', requirePermission('warehouses:read'), async (req, res, next) => {
  try {
    const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : null;
    const db = await getDb();
    const params: unknown[] = [];
    let filter = '';
    if (warehouseId && Number.isFinite(warehouseId)) {
      params.push(warehouseId);
      filter = 'WHERE wb.warehouse_id = $1';
    }

    const result = await db.query(
      `SELECT wb.*, w.name AS warehouse_name, w.code AS warehouse_code,
              COALESCE(SUM(il.quantity_on_hand), 0)::int AS stored_units,
              COUNT(DISTINCT il.product_id) FILTER (WHERE il.quantity_on_hand > 0)::int AS sku_count
       FROM warehouse_bins wb
       JOIN warehouses w ON w.id = wb.warehouse_id
       LEFT JOIN inventory_levels il ON il.bin_id = wb.id
       ${filter}
       GROUP BY wb.id, w.name, w.code
       ORDER BY w.id ASC, wb.aisle ASC, wb.rack ASC, wb.shelf ASC, wb.bin ASC`,
      params,
    );
    res.json({ bins: result.rows });
  } catch (err) {
    next(err);
  }
});

const binSchema = z.object({
  warehouse_id: z.number().int().positive(),
  aisle: z.string().trim().min(1).max(16),
  rack: z.string().trim().min(1).max(16),
  shelf: z.string().trim().min(1).max(16),
  bin: z.string().trim().min(1).max(16),
  capacity: z.number().int().positive().default(500),
});

warehousesRouter.post('/bins', requirePermission('warehouses:manage'), async (req, res, next) => {
  try {
    const parsed = binSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid bin payload', issues: parsed.error.issues });
      return;
    }

    const { warehouse_id, aisle, rack, shelf, bin, capacity } = parsed.data;
    const bin_code = `${aisle.toUpperCase()}-${rack.toUpperCase()}-${shelf.toUpperCase()}-${bin.toUpperCase()}`;
    const db = await getDb();

    const dup = await db.query(
      'SELECT 1 FROM warehouse_bins WHERE warehouse_id = $1 AND bin_code = $2',
      [warehouse_id, bin_code],
    );
    if (dup.rows.length > 0) {
      res.status(409).json({ error: `Bin ${bin_code} already exists in this warehouse.` });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const r = await tx.query(
        `INSERT INTO warehouse_bins (warehouse_id, bin_code, aisle, rack, shelf, bin, capacity, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
         RETURNING *`,
        [warehouse_id, bin_code, aisle.toUpperCase(), rack.toUpperCase(), shelf.toUpperCase(), bin.toUpperCase(), capacity],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'BIN_CREATED',
        entityType: 'warehouse_bin',
        entityId: bin_code,
        details: { warehouse_id, capacity },
      });
      return r.rows[0];
    });

    res.status(201).json({ bin: created });
  } catch (err) {
    next(err);
  }
});
