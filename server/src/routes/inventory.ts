import { Router } from 'express';
import { z } from 'zod';
import { hasPermission } from '../../../shared/rbac.js';
import { getDb } from '../db/index.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { recordAudit, recordStockTransaction } from '../utils/audit.js';
import { projectProduct } from './products.js';

export const inventoryRouter = Router();

inventoryRouter.use(authenticate);

inventoryRouter.get('/lookup', requirePermission('products:read'), async (req, res, next) => {
  try {
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    if (!code) {
      res.status(400).json({ error: 'Query parameter "code" is required.' });
      return;
    }

    const db = await getDb();
    const canReadCost = hasPermission(req.user!.role, 'products:read_cost');

    const prodRes = await db.query(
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
         AND (LOWER(TRIM(p.sku)) = LOWER($1) OR TRIM(COALESCE(p.barcode, '')) = $1)
       GROUP BY p.id, c.name
       LIMIT 1`,
      [code],
    );

    if (!prodRes.rows[0]) {
      res.json({ found: false, code });
      return;
    }

    const productId = Number(prodRes.rows[0].id);
    const levelsRes = await db.query(
      `SELECT il.id, il.product_id, il.warehouse_id, w.name AS warehouse_name, w.code AS warehouse_code,
              il.bin_id, COALESCE(wb.bin_code, w.bin_code) AS bin_code,
              il.quantity_on_hand, il.quantity_reserved, il.quantity_available, il.batch_lot, il.expiry_date
       FROM inventory_levels il
       JOIN warehouses w ON w.id = il.warehouse_id
       LEFT JOIN warehouse_bins wb ON wb.id = il.bin_id
       WHERE il.product_id = $1
       ORDER BY w.id ASC`,
      [productId],
    );

    res.json({
      found: true,
      code,
      product: {
        ...projectProduct(prodRes.rows[0] as never, canReadCost),
        levels: levelsRes.rows,
      },
    });
  } catch (err) {
    next(err);
  }
});

const quickAdjustSchema = z.object({
  product_id: z.number().int().positive(),
  warehouse_id: z.number().int().positive().optional(),
  delta: z.number().int().refine((n) => n !== 0, 'Quantity change must be non-zero'),
  reason: z.string().trim().max(200).optional(),
});

inventoryRouter.post('/quick-adjust', requirePermission('stock:adjust'), async (req, res, next) => {
  try {
    const parsed = quickAdjustSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid stock adjustment request', issues: parsed.error.issues });
      return;
    }

    const { product_id, delta, reason } = parsed.data;
    const db = await getDb();

    const updated = await db.transaction(async (tx) => {
      const prod = await tx.query<{ id: number; sku: string; cost_price: string | number }>(
        'SELECT id, sku, cost_price FROM products WHERE id = $1 AND is_active = TRUE',
        [product_id],
      );
      if (!prod.rows[0]) {
        const err = new Error('Product not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }

      let warehouseId = parsed.data.warehouse_id;
      if (!warehouseId) {
        const existingWh = await tx.query<{ warehouse_id: number }>(
          'SELECT warehouse_id FROM inventory_levels WHERE product_id = $1 ORDER BY quantity_on_hand DESC LIMIT 1',
          [product_id],
        );
        if (existingWh.rows[0]) {
          warehouseId = existingWh.rows[0].warehouse_id;
        } else {
          const defaultWh = await tx.query<{ id: number }>(
            'SELECT id FROM warehouses WHERE is_active = TRUE ORDER BY id ASC LIMIT 1',
          );
          warehouseId = defaultWh.rows[0]?.id;
        }
      }

      if (!warehouseId) {
        const err = new Error('No active warehouse available') as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      const levelRes = await tx.query<{
        id: number;
        bin_id: number | null;
        quantity_on_hand: number;
        quantity_reserved: number;
      }>(
        `SELECT id, bin_id, quantity_on_hand, quantity_reserved
         FROM inventory_levels
         WHERE product_id = $1 AND warehouse_id = $2
         FOR UPDATE`,
        [product_id, warehouseId],
      );

      const currentOnHand = levelRes.rows[0]?.quantity_on_hand ?? 0;
      const currentReserved = levelRes.rows[0]?.quantity_reserved ?? 0;
      const nextOnHand = currentOnHand + delta;

      if (nextOnHand < 0) {
        const err = new Error('Insufficient stock on hand for deduction.') as Error & { status?: number };
        err.status = 400;
        throw err;
      }
      if (nextOnHand < currentReserved) {
        const err = new Error(
          `Cannot reduce on-hand stock below reserved quantity (${currentReserved}).`,
        ) as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      let binId = levelRes.rows[0]?.bin_id ?? null;
      if (!binId) {
        const firstBin = await tx.query<{ id: number }>(
          'SELECT id FROM warehouse_bins WHERE warehouse_id = $1 AND is_active = TRUE ORDER BY id ASC LIMIT 1',
          [warehouseId],
        );
        binId = firstBin.rows[0]?.id ?? null;
      }

      if (levelRes.rows[0]) {
        await tx.query(
          'UPDATE inventory_levels SET quantity_on_hand = $1, updated_at = NOW() WHERE id = $2',
          [nextOnHand, levelRes.rows[0].id],
        );
      } else {
        await tx.query(
          `INSERT INTO inventory_levels (product_id, warehouse_id, bin_id, quantity_on_hand, quantity_reserved)
           VALUES ($1, $2, $3, $4, 0)`,
          [product_id, warehouseId, binId, nextOnHand],
        );
      }

      await recordStockTransaction(tx, {
        productId: product_id,
        warehouseId,
        binId,
        type: 'ADJUST',
        quantityChange: delta,
        unitCost: Number(prod.rows[0].cost_price),
        reason: reason || (delta > 0 ? 'Quick Stock Increment' : 'Quick Stock Decrement'),
        referenceType: 'QUICK_ADJUST',
        referenceId: prod.rows[0].sku,
        userId: req.user!.id,
      });

      await recordAudit(tx, {
        user: req.user!,
        action: 'STOCK_QUICK_ADJUSTED',
        entityType: 'inventory_level',
        entityId: `${product_id}:${warehouseId}`,
        details: { delta, previousOnHand: currentOnHand, nextOnHand, reason },
      });

      const totalsRes = await tx.query<{
        total_on_hand: number;
        total_reserved: number;
        total_available: number;
      }>(
        `SELECT COALESCE(SUM(quantity_on_hand), 0)::int AS total_on_hand,
                COALESCE(SUM(quantity_reserved), 0)::int AS total_reserved,
                COALESCE(SUM(quantity_available), 0)::int AS total_available
         FROM inventory_levels WHERE product_id = $1`,
        [product_id],
      );

      const levelsRes = await tx.query(
        `SELECT il.id, il.product_id, il.warehouse_id, w.name AS warehouse_name, w.code AS warehouse_code,
                il.bin_id, COALESCE(wb.bin_code, w.bin_code) AS bin_code,
                il.quantity_on_hand, il.quantity_reserved, il.quantity_available
         FROM inventory_levels il
         JOIN warehouses w ON w.id = il.warehouse_id
         LEFT JOIN warehouse_bins wb ON wb.id = il.bin_id
         WHERE il.product_id = $1
         ORDER BY w.id ASC`,
        [product_id],
      );

      return { ...totalsRes.rows[0], levels: levelsRes.rows };
    });

    res.json(updated);
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 404 || customErr.status === 400) {
      res.status(customErr.status).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});

// Stock Adjustments & Write-Offs (Approval Workflow)
inventoryRouter.get('/adjustments', requirePermission('products:read'), async (req, res, next) => {
  try {
    const db = await getDb();
    const resRows = await db.query(
      `SELECT sa.*, p.sku, p.name AS product_name, w.name AS warehouse_name, w.code AS warehouse_code,
              u1.name AS requested_by_name, u2.name AS approved_by_name
       FROM stock_adjustments sa
       JOIN products p ON p.id = sa.product_id
       JOIN warehouses w ON w.id = sa.warehouse_id
       JOIN users u1 ON u1.id = sa.requested_by
       LEFT JOIN users u2 ON u2.id = sa.approved_by
       ORDER BY sa.created_at DESC, sa.id DESC`,
    );
    res.json({ adjustments: resRows.rows });
  } catch (err) {
    next(err);
  }
});

const createAdjustmentSchema = z.object({
  product_id: z.number().int().positive(),
  warehouse_id: z.number().int().positive(),
  quantity_delta: z.number().int().refine((n) => n !== 0),
  reason: z.enum(['CYCLE_COUNT', 'DAMAGE', 'EXPIRED', 'SHRINKAGE', 'CORRECTION']),
  notes: z.string().max(500).optional(),
});

inventoryRouter.post('/adjustments', requirePermission('stock:adjust'), async (req, res, next) => {
  try {
    const parsed = createAdjustmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid adjustment payload', issues: parsed.error.issues });
      return;
    }

    const db = await getDb();
    const adjNumber = `ADJ-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
    const row = await db.transaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO stock_adjustments
          (adjustment_number, product_id, warehouse_id, quantity_delta, reason, notes, status, requested_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7)
         RETURNING *`,
        [
          adjNumber,
          parsed.data.product_id,
          parsed.data.warehouse_id,
          parsed.data.quantity_delta,
          parsed.data.reason,
          parsed.data.notes ?? null,
          req.user!.id,
        ],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'ADJUSTMENT_REQUESTED',
        entityType: 'stock_adjustment',
        entityId: adjNumber,
        details: parsed.data,
      });
      return inserted.rows[0];
    });

    res.status(201).json({ adjustment: row });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post(
  '/adjustments/:id/decision',
  requirePermission('writeoffs:approve'),
  async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const decision = z.enum(['APPROVED', 'REJECTED']).safeParse(req.body?.decision);
      if (!Number.isFinite(id) || !decision.success) {
        res.status(400).json({ error: 'Valid adjustment ID and decision (APPROVED/REJECTED) required.' });
        return;
      }

      const db = await getDb();
      const updated = await db.transaction(async (tx) => {
        const adjRes = await tx.query<{
          id: number;
          adjustment_number: string;
          product_id: number;
          warehouse_id: number;
          quantity_delta: number;
          reason: string;
          status: string;
        }>('SELECT * FROM stock_adjustments WHERE id = $1 FOR UPDATE', [id]);

        const adj = adjRes.rows[0];
        if (!adj) {
          const err = new Error('Adjustment not found') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        if (adj.status !== 'PENDING') {
          const err = new Error(`Adjustment is already ${adj.status}`) as Error & { status?: number };
          err.status = 400;
          throw err;
        }

        if (decision.data === 'APPROVED') {
          const levelRes = await tx.query<{
            id: number;
            bin_id: number | null;
            quantity_on_hand: number;
            quantity_reserved: number;
          }>(
            `SELECT id, bin_id, quantity_on_hand, quantity_reserved
             FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE`,
            [adj.product_id, adj.warehouse_id],
          );

          const curOnHand = levelRes.rows[0]?.quantity_on_hand ?? 0;
          const curReserved = levelRes.rows[0]?.quantity_reserved ?? 0;
          const nextOnHand = curOnHand + adj.quantity_delta;
          if (nextOnHand < curReserved || nextOnHand < 0) {
            const err = new Error(
              `Insufficient available stock (${curOnHand - curReserved}) to apply adjustment.`,
            ) as Error & { status?: number };
            err.status = 400;
            throw err;
          }

          if (levelRes.rows[0]) {
            await tx.query(
              'UPDATE inventory_levels SET quantity_on_hand = $1, updated_at = NOW() WHERE id = $2',
              [nextOnHand, levelRes.rows[0].id],
            );
          } else {
            await tx.query(
              `INSERT INTO inventory_levels (product_id, warehouse_id, quantity_on_hand, quantity_reserved)
               VALUES ($1, $2, $3, 0)`,
              [adj.product_id, adj.warehouse_id, nextOnHand],
            );
          }

          const prod = await tx.query<{ cost_price: string | number }>(
            'SELECT cost_price FROM products WHERE id = $1',
            [adj.product_id],
          );

          await recordStockTransaction(tx, {
            productId: adj.product_id,
            warehouseId: adj.warehouse_id,
            binId: levelRes.rows[0]?.bin_id ?? null,
            type: 'ADJUST',
            quantityChange: adj.quantity_delta,
            unitCost: Number(prod.rows[0]?.cost_price ?? 0),
            reason: `Approved Write-Off / Count (${adj.reason})`,
            referenceType: 'ADJ',
            referenceId: adj.adjustment_number,
            userId: req.user!.id,
          });
        }

        const resUpd = await tx.query(
          `UPDATE stock_adjustments
           SET status = $1, approved_by = $2, resolved_at = NOW()
           WHERE id = $3 RETURNING *`,
          [decision.data, req.user!.id, id],
        );

        await recordAudit(tx, {
          user: req.user!,
          action: `ADJUSTMENT_${decision.data}`,
          entityType: 'stock_adjustment',
          entityId: adj.adjustment_number,
          details: { quantity_delta: adj.quantity_delta, reason: adj.reason },
        });

        return resUpd.rows[0];
      });

      res.json({ adjustment: updated });
    } catch (err) {
      const customErr = err as Error & { status?: number };
      if (customErr.status === 404 || customErr.status === 400) {
        res.status(customErr.status).json({ error: customErr.message });
        return;
      }
      next(err);
    }
  },
);

// Inter-Warehouse Transfers
inventoryRouter.get('/transfers', requirePermission('warehouses:read'), async (req, res, next) => {
  try {
    const db = await getDb();
    const resRows = await db.query(
      `SELECT st.*, p.sku, p.name AS product_name,
              w1.name AS from_warehouse_name, w1.code AS from_warehouse_code,
              w2.name AS to_warehouse_name, w2.code AS to_warehouse_code,
              u1.name AS requested_by_name, u2.name AS approved_by_name
       FROM stock_transfers st
       JOIN products p ON p.id = st.product_id
       JOIN warehouses w1 ON w1.id = st.from_warehouse_id
       JOIN warehouses w2 ON w2.id = st.to_warehouse_id
       JOIN users u1 ON u1.id = st.requested_by
       LEFT JOIN users u2 ON u2.id = st.approved_by
       ORDER BY st.created_at DESC, st.id DESC`,
    );
    res.json({ transfers: resRows.rows });
  } catch (err) {
    next(err);
  }
});

const createTransferSchema = z.object({
  product_id: z.number().int().positive(),
  from_warehouse_id: z.number().int().positive(),
  to_warehouse_id: z.number().int().positive(),
  quantity: z.number().int().positive(),
  notes: z.string().max(500).optional(),
});

inventoryRouter.post('/transfers', requirePermission('stock:transfer'), async (req, res, next) => {
  try {
    const parsed = createTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid transfer payload', issues: parsed.error.issues });
      return;
    }
    if (parsed.data.from_warehouse_id === parsed.data.to_warehouse_id) {
      res.status(400).json({ error: 'Source and destination warehouses must differ.' });
      return;
    }

    const db = await getDb();
    const trfNumber = `TRF-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
    const transfer = await db.transaction(async (tx) => {
      const srcLevel = await tx.query<{ quantity_available: number }>(
        'SELECT quantity_available FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2',
        [parsed.data.product_id, parsed.data.from_warehouse_id],
      );
      const avail = Number(srcLevel.rows[0]?.quantity_available ?? 0);
      if (avail < parsed.data.quantity) {
        const err = new Error(
          `Insufficient available stock (${avail}) at source warehouse.`,
        ) as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      const inserted = await tx.query(
        `INSERT INTO stock_transfers
          (transfer_number, product_id, from_warehouse_id, to_warehouse_id, quantity, status, notes, requested_by)
         VALUES ($1, $2, $3, $4, $5, 'PENDING', $6, $7)
         RETURNING *`,
        [
          trfNumber,
          parsed.data.product_id,
          parsed.data.from_warehouse_id,
          parsed.data.to_warehouse_id,
          parsed.data.quantity,
          parsed.data.notes ?? null,
          req.user!.id,
        ],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'TRANSFER_REQUESTED',
        entityType: 'stock_transfer',
        entityId: trfNumber,
        details: parsed.data,
      });
      return inserted.rows[0];
    });

    res.status(201).json({ transfer });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 400) {
      res.status(400).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});

inventoryRouter.post('/transfers/:id/action', authenticate, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const action = z.enum(['APPROVE', 'COMPLETE', 'CANCEL']).safeParse(req.body?.action);
    if (!Number.isFinite(id) || !action.success) {
      res.status(400).json({ error: 'Valid transfer ID and action (APPROVE/COMPLETE/CANCEL) required.' });
      return;
    }

    if (action.data === 'APPROVE' || action.data === 'CANCEL') {
      if (!hasPermission(req.user!.role, 'orders:approve')) {
        res.status(403).json({ error: 'Forbidden: Managers or Admins only can approve/cancel transfers.' });
        return;
      }
    } else if (!hasPermission(req.user!.role, 'stock:transfer')) {
      res.status(403).json({ error: 'Forbidden: insufficient permissions to complete transfer.' });
      return;
    }

    const db = await getDb();
    const updated = await db.transaction(async (tx) => {
      const trfRes = await tx.query<{
        id: number;
        transfer_number: string;
        product_id: number;
        from_warehouse_id: number;
        to_warehouse_id: number;
        quantity: number;
        status: string;
      }>('SELECT * FROM stock_transfers WHERE id = $1 FOR UPDATE', [id]);

      const trf = trfRes.rows[0];
      if (!trf) {
        const err = new Error('Transfer not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }

      if (action.data === 'APPROVE') {
        if (trf.status !== 'PENDING') {
          const err = new Error('Only PENDING transfers can be approved.') as Error & { status?: number };
          err.status = 400;
          throw err;
        }
        const upd = await tx.query(
          `UPDATE stock_transfers SET status = 'APPROVED', approved_by = $1 WHERE id = $2 RETURNING *`,
          [req.user!.id, id],
        );
        await recordAudit(tx, {
          user: req.user!,
          action: 'TRANSFER_APPROVED',
          entityType: 'stock_transfer',
          entityId: trf.transfer_number,
        });
        return upd.rows[0];
      }

      if (action.data === 'CANCEL') {
        if (trf.status === 'COMPLETED' || trf.status === 'CANCELLED') {
          const err = new Error(`Cannot cancel a ${trf.status} transfer.`) as Error & { status?: number };
          err.status = 400;
          throw err;
        }
        const upd = await tx.query(
          `UPDATE stock_transfers SET status = 'CANCELLED' WHERE id = $1 RETURNING *`,
          [id],
        );
        await recordAudit(tx, {
          user: req.user!,
          action: 'TRANSFER_CANCELLED',
          entityType: 'stock_transfer',
          entityId: trf.transfer_number,
        });
        return upd.rows[0];
      }

      // COMPLETE transfer atomically
      if (trf.status !== 'APPROVED' && trf.status !== 'IN_TRANSIT') {
        const err = new Error('Transfer must be APPROVED before completion.') as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      const srcLevel = await tx.query<{
        id: number;
        bin_id: number | null;
        quantity_on_hand: number;
        quantity_reserved: number;
      }>(
        `SELECT id, bin_id, quantity_on_hand, quantity_reserved
         FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE`,
        [trf.product_id, trf.from_warehouse_id],
      );

      const srcAvail =
        (srcLevel.rows[0]?.quantity_on_hand ?? 0) - (srcLevel.rows[0]?.quantity_reserved ?? 0);
      if (!srcLevel.rows[0] || srcAvail < trf.quantity) {
        const err = new Error(
          `Insufficient available stock (${srcAvail}) at source warehouse to complete transfer.`,
        ) as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      await tx.query(
        'UPDATE inventory_levels SET quantity_on_hand = quantity_on_hand - $1, updated_at = NOW() WHERE id = $2',
        [trf.quantity, srcLevel.rows[0].id],
      );

      const dstLevel = await tx.query<{ id: number; bin_id: number | null }>(
        'SELECT id, bin_id FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE',
        [trf.product_id, trf.to_warehouse_id],
      );

      let dstBinId = dstLevel.rows[0]?.bin_id ?? null;
      if (dstLevel.rows[0]) {
        await tx.query(
          'UPDATE inventory_levels SET quantity_on_hand = quantity_on_hand + $1, updated_at = NOW() WHERE id = $2',
          [trf.quantity, dstLevel.rows[0].id],
        );
      } else {
        const firstBin = await tx.query<{ id: number }>(
          'SELECT id FROM warehouse_bins WHERE warehouse_id = $1 AND is_active = TRUE ORDER BY id ASC LIMIT 1',
          [trf.to_warehouse_id],
        );
        dstBinId = firstBin.rows[0]?.id ?? null;
        await tx.query(
          `INSERT INTO inventory_levels (product_id, warehouse_id, bin_id, quantity_on_hand, quantity_reserved)
           VALUES ($1, $2, $3, $4, 0)`,
          [trf.product_id, trf.to_warehouse_id, dstBinId, trf.quantity],
        );
      }

      const prod = await tx.query<{ cost_price: string | number }>(
        'SELECT cost_price FROM products WHERE id = $1',
        [trf.product_id],
      );
      const cost = Number(prod.rows[0]?.cost_price ?? 0);

      await recordStockTransaction(tx, {
        productId: trf.product_id,
        warehouseId: trf.from_warehouse_id,
        binId: srcLevel.rows[0].bin_id,
        type: 'TRANSFER',
        quantityChange: -trf.quantity,
        unitCost: cost,
        reason: 'Inter-warehouse transfer outbound',
        referenceType: 'TRF',
        referenceId: trf.transfer_number,
        userId: req.user!.id,
      });

      await recordStockTransaction(tx, {
        productId: trf.product_id,
        warehouseId: trf.to_warehouse_id,
        binId: dstBinId,
        type: 'TRANSFER',
        quantityChange: trf.quantity,
        unitCost: cost,
        reason: 'Inter-warehouse transfer inbound',
        referenceType: 'TRF',
        referenceId: trf.transfer_number,
        userId: req.user!.id,
      });

      const upd = await tx.query(
        `UPDATE stock_transfers SET status = 'COMPLETED', completed_at = NOW() WHERE id = $1 RETURNING *`,
        [id],
      );

      await recordAudit(tx, {
        user: req.user!,
        action: 'TRANSFER_COMPLETED',
        entityType: 'stock_transfer',
        entityId: trf.transfer_number,
        details: { quantity: trf.quantity, from: trf.from_warehouse_id, to: trf.to_warehouse_id },
      });

      return upd.rows[0];
    });

    res.json({ transfer: updated });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 404 || customErr.status === 400) {
      res.status(customErr.status).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});
