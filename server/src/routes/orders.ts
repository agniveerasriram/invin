import { Router } from 'express';
import { z } from 'zod';
import { hasPermission } from '../../../shared/rbac.js';
import { getDb } from '../db/index.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { recordAudit, recordStockTransaction } from '../utils/audit.js';

export const ordersRouter = Router();
ordersRouter.use(authenticate);

ordersRouter.get('/', requirePermission('orders:read'), async (req, res, next) => {
  try {
    const type = typeof req.query.type === 'string' ? req.query.type.toUpperCase() : null;
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : null;
    const canReadCost = hasPermission(req.user!.role, 'products:read_cost');

    const db = await getDb();
    const params: unknown[] = [];
    const clauses: string[] = [];

    if (type === 'PURCHASE' || type === 'SALES') {
      params.push(type);
      clauses.push(`o.type = $${params.length}`);
    }
    if (status && status !== 'ALL') {
      params.push(status);
      clauses.push(`o.status = $${params.length}`);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const ordersRes = await db.query(
      `SELECT o.*, p.name AS partner_name, w.name AS warehouse_name, w.code AS warehouse_code,
              u1.name AS created_by_name, u2.name AS approved_by_name
       FROM orders o
       JOIN partners p ON p.id = o.partner_id
       JOIN warehouses w ON w.id = o.warehouse_id
       JOIN users u1 ON u1.id = o.created_by
       LEFT JOIN users u2 ON u2.id = o.approved_by
       ${whereSql}
       ORDER BY o.created_at DESC, o.id DESC`,
      params,
    );

    const orderIds = ordersRes.rows.map((o) => Number(o.id));
    const itemsByOrder = new Map<number, unknown[]>();
    if (orderIds.length > 0) {
      const itemsRes = await db.query(
        `SELECT oi.*, pr.sku, pr.name AS product_name, pr.unit_of_measure
         FROM order_items oi
         JOIN products pr ON pr.id = oi.product_id
         WHERE oi.order_id = ANY($1::int[])
         ORDER BY oi.id ASC`,
        [orderIds],
      );
      for (const item of itemsRes.rows) {
        const oid = Number(item.order_id);
        if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
        itemsByOrder.get(oid)!.push(item);
      }
    }

    const orders = ordersRes.rows.map((o) => {
      const hideFinancial = !canReadCost && o.type === 'PURCHASE';
      const rawItems = (itemsByOrder.get(Number(o.id)) ?? []) as Array<Record<string, unknown>>;
      const items = rawItems.map((it) =>
        hideFinancial ? { ...it, unit_price: undefined } : { ...it, unit_price: Number(it.unit_price) },
      );
      const base = {
        ...o,
        total_amount: hideFinancial ? undefined : Number(o.total_amount),
        items,
      };
      return base;
    });

    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

const createOrderSchema = z.object({
  type: z.enum(['PURCHASE', 'SALES']),
  partner_id: z.number().int().positive(),
  warehouse_id: z.number().int().positive(),
  expected_date: z.string().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  items: z
    .array(
      z.object({
        product_id: z.number().int().positive(),
        quantity_ordered: z.number().int().positive(),
        unit_price: z.number().min(0).optional(),
      }),
    )
    .min(1),
});

ordersRouter.post('/', requirePermission('orders:create'), async (req, res, next) => {
  try {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order payload', issues: parsed.error.issues });
      return;
    }

    const data = parsed.data;
    const prefix = data.type === 'PURCHASE' ? 'PO' : 'SO';
    const orderNumber = `${prefix}-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
    const db = await getDb();

    const created = await db.transaction(async (tx) => {
      const productIds = Array.from(new Set(data.items.map((it) => it.product_id)));
      const prodsRes = await tx.query<{
        id: number;
        cost_price: string | number;
        selling_price: string | number;
      }>(
        'SELECT id, cost_price, selling_price FROM products WHERE id = ANY($1::int[]) AND is_active = TRUE',
        [productIds],
      );
      const prodMap = new Map(prodsRes.rows.map((p) => [p.id, p]));

      let totalAmount = 0;
      const resolvedItems: Array<{ product_id: number; quantity_ordered: number; unit_price: number }> = [];

      for (const item of data.items) {
        const prod = prodMap.get(item.product_id);
        if (!prod) {
          const err = new Error(`Product ${item.product_id} not found`) as Error & { status?: number };
          err.status = 400;
          throw err;
        }
        const defaultPrice =
          data.type === 'PURCHASE' ? Number(prod.cost_price) : Number(prod.selling_price);
        const unitPrice = item.unit_price ?? defaultPrice;
        totalAmount += unitPrice * item.quantity_ordered;
        resolvedItems.push({
          product_id: item.product_id,
          quantity_ordered: item.quantity_ordered,
          unit_price: unitPrice,
        });
      }

      const ordRes = await tx.query<{ id: number }>(
        `INSERT INTO orders
          (order_number, type, partner_id, warehouse_id, status, expected_date, total_amount, notes, created_by)
         VALUES ($1, $2, $3, $4, 'DRAFT', $5, $6, $7, $8)
         RETURNING id`,
        [
          orderNumber,
          data.type,
          data.partner_id,
          data.warehouse_id,
          data.expected_date ?? null,
          totalAmount,
          data.notes ?? null,
          req.user!.id,
        ],
      );

      for (const it of resolvedItems) {
        await tx.query(
          `INSERT INTO order_items (order_id, product_id, quantity_ordered, quantity_fulfilled, unit_price)
           VALUES ($1, $2, $3, 0, $4)`,
          [ordRes.rows[0].id, it.product_id, it.quantity_ordered, it.unit_price],
        );
      }

      await recordAudit(tx, {
        user: req.user!,
        action: 'ORDER_CREATED',
        entityType: 'order',
        entityId: orderNumber,
        details: { type: data.type, totalAmount, itemCount: resolvedItems.length },
      });

      return { id: ordRes.rows[0].id, order_number: orderNumber, status: 'DRAFT', total_amount: totalAmount };
    });

    res.status(201).json({ order: created });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 400) {
      res.status(400).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});

ordersRouter.post('/:id/approve', requirePermission('orders:approve'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }

    const db = await getDb();
    const updated = await db.transaction(async (tx) => {
      const ordRes = await tx.query<{
        id: number;
        order_number: string;
        type: 'PURCHASE' | 'SALES';
        warehouse_id: number;
        status: string;
      }>('SELECT id, order_number, type, warehouse_id, status FROM orders WHERE id = $1 FOR UPDATE', [id]);

      const ord = ordRes.rows[0];
      if (!ord) {
        const err = new Error('Order not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (ord.status !== 'DRAFT') {
        const err = new Error(`Only DRAFT orders can be approved (current: ${ord.status}).`) as Error & {
          status?: number;
        };
        err.status = 400;
        throw err;
      }

      if (ord.type === 'SALES') {
        const itemsRes = await tx.query<{ product_id: number; quantity_ordered: number }>(
          'SELECT product_id, quantity_ordered FROM order_items WHERE order_id = $1',
          [id],
        );
        for (const item of itemsRes.rows) {
          const level = await tx.query<{ id: number; quantity_available: number }>(
            `SELECT id, quantity_available FROM inventory_levels
             WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE`,
            [item.product_id, ord.warehouse_id],
          );
          const avail = Number(level.rows[0]?.quantity_available ?? 0);
          if (!level.rows[0] || avail < item.quantity_ordered) {
            const err = new Error(
              `Insufficient available stock (${avail}) in warehouse for product #${item.product_id} (needs ${item.quantity_ordered}).`,
            ) as Error & { status?: number };
            err.status = 400;
            throw err;
          }
          await tx.query(
            'UPDATE inventory_levels SET quantity_reserved = quantity_reserved + $1, updated_at = NOW() WHERE id = $2',
            [item.quantity_ordered, level.rows[0].id],
          );
        }
      }

      const upd = await tx.query(
        `UPDATE orders SET status = 'APPROVED', approved_by = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [req.user!.id, id],
      );

      await recordAudit(tx, {
        user: req.user!,
        action: 'ORDER_APPROVED',
        entityType: 'order',
        entityId: ord.order_number,
        details: { type: ord.type },
      });

      return upd.rows[0];
    });

    res.json({ order: updated });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 404 || customErr.status === 400) {
      res.status(customErr.status).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});

ordersRouter.post('/:id/cancel', requirePermission('orders:approve'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }

    const db = await getDb();
    const updated = await db.transaction(async (tx) => {
      const ordRes = await tx.query<{
        id: number;
        order_number: string;
        type: 'PURCHASE' | 'SALES';
        warehouse_id: number;
        status: string;
      }>('SELECT id, order_number, type, warehouse_id, status FROM orders WHERE id = $1 FOR UPDATE', [id]);

      const ord = ordRes.rows[0];
      if (!ord) {
        const err = new Error('Order not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (ord.status === 'SHIPPED' || ord.status === 'RECEIVED' || ord.status === 'CANCELLED') {
        const err = new Error(`Cannot cancel order in ${ord.status} state.`) as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      if (ord.type === 'SALES' && ord.status === 'APPROVED') {
        const itemsRes = await tx.query<{
          product_id: number;
          quantity_ordered: number;
          quantity_fulfilled: number;
        }>('SELECT product_id, quantity_ordered, quantity_fulfilled FROM order_items WHERE order_id = $1', [id]);
        for (const item of itemsRes.rows) {
          const remaining = item.quantity_ordered - item.quantity_fulfilled;
          if (remaining > 0) {
            await tx.query(
              `UPDATE inventory_levels
               SET quantity_reserved = GREATEST(0, quantity_reserved - $1), updated_at = NOW()
               WHERE product_id = $2 AND warehouse_id = $3`,
              [remaining, item.product_id, ord.warehouse_id],
            );
          }
        }
      }

      const upd = await tx.query(
        `UPDATE orders SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'ORDER_CANCELLED',
        entityType: 'order',
        entityId: ord.order_number,
      });
      return upd.rows[0];
    });

    res.json({ order: updated });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 404 || customErr.status === 400) {
      res.status(customErr.status).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});

// GRN Receiving for Approved Purchase Orders
ordersRouter.post('/:id/receive', requirePermission('orders:fulfill'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }

    const db = await getDb();
    const result = await db.transaction(async (tx) => {
      const ordRes = await tx.query<{
        id: number;
        order_number: string;
        type: string;
        warehouse_id: number;
        status: string;
      }>('SELECT id, order_number, type, warehouse_id, status FROM orders WHERE id = $1 FOR UPDATE', [id]);

      const ord = ordRes.rows[0];
      if (!ord) {
        const err = new Error('Order not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (ord.type !== 'PURCHASE' || ord.status !== 'APPROVED') {
        const err = new Error('Only APPROVED Purchase Orders can be received.') as Error & {
          status?: number;
        };
        err.status = 400;
        throw err;
      }

      const itemsRes = await tx.query<{
        id: number;
        product_id: number;
        quantity_ordered: number;
        quantity_fulfilled: number;
        unit_price: string | number;
      }>('SELECT * FROM order_items WHERE order_id = $1', [id]);

      const firstBin = await tx.query<{ id: number }>(
        'SELECT id FROM warehouse_bins WHERE warehouse_id = $1 AND is_active = TRUE ORDER BY id ASC LIMIT 1',
        [ord.warehouse_id],
      );

      for (const item of itemsRes.rows) {
        const toReceive = item.quantity_ordered - item.quantity_fulfilled;
        if (toReceive <= 0) continue;

        const level = await tx.query<{ id: number; bin_id: number | null }>(
          'SELECT id, bin_id FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE',
          [item.product_id, ord.warehouse_id],
        );

        let binId = level.rows[0]?.bin_id ?? firstBin.rows[0]?.id ?? null;
        if (level.rows[0]) {
          await tx.query(
            'UPDATE inventory_levels SET quantity_on_hand = quantity_on_hand + $1, updated_at = NOW() WHERE id = $2',
            [toReceive, level.rows[0].id],
          );
        } else {
          await tx.query(
            `INSERT INTO inventory_levels (product_id, warehouse_id, bin_id, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, $4, 0)`,
            [item.product_id, ord.warehouse_id, binId, toReceive],
          );
        }

        await tx.query(
          'UPDATE order_items SET quantity_fulfilled = quantity_ordered WHERE id = $1',
          [item.id],
        );

        await recordStockTransaction(tx, {
          productId: item.product_id,
          warehouseId: ord.warehouse_id,
          binId,
          type: 'IN',
          quantityChange: toReceive,
          unitCost: Number(item.unit_price),
          reason: 'Goods Receipt Note (GRN) Quality Passed',
          referenceType: 'PO',
          referenceId: ord.order_number,
          userId: req.user!.id,
        });
      }

      const upd = await tx.query(
        `UPDATE orders SET status = 'RECEIVED', updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id],
      );

      await recordAudit(tx, {
        user: req.user!,
        action: 'ORDER_GRN_RECEIVED',
        entityType: 'order',
        entityId: ord.order_number,
      });

      return upd.rows[0];
    });

    res.json({ order: result });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 404 || customErr.status === 400) {
      res.status(customErr.status).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});

// Pick, Pack & Ship for Approved Sales Orders
ordersRouter.post('/:id/ship', requirePermission('orders:fulfill'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid order ID' });
      return;
    }

    const db = await getDb();
    const result = await db.transaction(async (tx) => {
      const ordRes = await tx.query<{
        id: number;
        order_number: string;
        type: string;
        warehouse_id: number;
        status: string;
      }>('SELECT id, order_number, type, warehouse_id, status FROM orders WHERE id = $1 FOR UPDATE', [id]);

      const ord = ordRes.rows[0];
      if (!ord) {
        const err = new Error('Order not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (ord.type !== 'SALES' || ord.status !== 'APPROVED') {
        const err = new Error('Only APPROVED Sales Orders can be picked & shipped.') as Error & {
          status?: number;
        };
        err.status = 400;
        throw err;
      }

      const itemsRes = await tx.query<{
        id: number;
        product_id: number;
        quantity_ordered: number;
        quantity_fulfilled: number;
      }>('SELECT * FROM order_items WHERE order_id = $1', [id]);

      for (const item of itemsRes.rows) {
        const toShip = item.quantity_ordered - item.quantity_fulfilled;
        if (toShip <= 0) continue;

        const level = await tx.query<{
          id: number;
          bin_id: number | null;
          quantity_on_hand: number;
          quantity_reserved: number;
        }>(
          `SELECT id, bin_id, quantity_on_hand, quantity_reserved
           FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE`,
          [item.product_id, ord.warehouse_id],
        );

        if (!level.rows[0] || level.rows[0].quantity_on_hand < toShip) {
          const err = new Error(`Insufficient on-hand stock for product #${item.product_id}`) as Error & {
            status?: number;
          };
          err.status = 400;
          throw err;
        }

        await tx.query(
          `UPDATE inventory_levels
           SET quantity_on_hand = quantity_on_hand - $1,
               quantity_reserved = GREATEST(0, quantity_reserved - $1),
               updated_at = NOW()
           WHERE id = $2`,
          [toShip, level.rows[0].id],
        );

        await tx.query(
          'UPDATE order_items SET quantity_fulfilled = quantity_ordered WHERE id = $1',
          [item.id],
        );

        const prod = await tx.query<{ cost_price: string | number }>(
          'SELECT cost_price FROM products WHERE id = $1',
          [item.product_id],
        );

        await recordStockTransaction(tx, {
          productId: item.product_id,
          warehouseId: ord.warehouse_id,
          binId: level.rows[0].bin_id,
          type: 'OUT',
          quantityChange: -toShip,
          unitCost: Number(prod.rows[0]?.cost_price ?? 0),
          reason: 'Sales Order Pick, Pack & Dispatch',
          referenceType: 'SO',
          referenceId: ord.order_number,
          userId: req.user!.id,
        });
      }

      const upd = await tx.query(
        `UPDATE orders SET status = 'SHIPPED', updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id],
      );

      await recordAudit(tx, {
        user: req.user!,
        action: 'ORDER_SHIPPED',
        entityType: 'order',
        entityId: ord.order_number,
      });

      return upd.rows[0];
    });

    res.json({ order: result });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 404 || customErr.status === 400) {
      res.status(customErr.status).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});

// Returns (RMA)
ordersRouter.get('/returns', requirePermission('orders:read'), async (_req, res, next) => {
  try {
    const db = await getDb();
    const resRows = await db.query(
      `SELECT r.*, p.sku, p.name AS product_name, w.name AS warehouse_name, o.order_number,
              u1.name AS created_by_name, u2.name AS approved_by_name
       FROM returns_rma r
       JOIN products p ON p.id = r.product_id
       JOIN warehouses w ON w.id = r.warehouse_id
       LEFT JOIN orders o ON o.id = r.order_id
       JOIN users u1 ON u1.id = r.created_by
       LEFT JOIN users u2 ON u2.id = r.approved_by
       ORDER BY r.created_at DESC, r.id DESC`,
    );
    res.json({ returns: resRows.rows });
  } catch (err) {
    next(err);
  }
});

const createRmaSchema = z.object({
  order_id: z.number().int().positive().nullable().optional(),
  product_id: z.number().int().positive(),
  warehouse_id: z.number().int().positive(),
  quantity: z.number().int().positive(),
  reason: z.string().trim().min(2).max(300),
  condition: z.enum(['UNOPENED', 'OPENED', 'DAMAGED', 'DEFECTIVE']).default('UNOPENED'),
});

ordersRouter.post('/returns', requirePermission('orders:fulfill'), async (req, res, next) => {
  try {
    const parsed = createRmaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid RMA payload', issues: parsed.error.issues });
      return;
    }

    const db = await getDb();
    const rmaNumber = `RMA-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
    const created = await db.transaction(async (tx) => {
      const r = await tx.query(
        `INSERT INTO returns_rma (rma_number, order_id, product_id, warehouse_id, quantity, reason, condition, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'REQUESTED', $8)
         RETURNING *`,
        [
          rmaNumber,
          parsed.data.order_id ?? null,
          parsed.data.product_id,
          parsed.data.warehouse_id,
          parsed.data.quantity,
          parsed.data.reason,
          parsed.data.condition,
          req.user!.id,
        ],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: 'RMA_CREATED',
        entityType: 'rma',
        entityId: rmaNumber,
        details: parsed.data,
      });
      return r.rows[0];
    });

    res.status(201).json({ rma: created });
  } catch (err) {
    next(err);
  }
});

ordersRouter.post('/returns/:id/process', authenticate, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const action = z.enum(['APPROVE', 'RESTOCK', 'WRITE_OFF']).safeParse(req.body?.action);
    if (!Number.isFinite(id) || !action.success) {
      res.status(400).json({ error: 'Valid RMA ID and action required.' });
      return;
    }

    if (action.data === 'APPROVE' || action.data === 'WRITE_OFF') {
      if (!hasPermission(req.user!.role, 'orders:approve')) {
        res.status(403).json({ error: 'Forbidden: Admin or Manager role required to approve/write-off RMA.' });
        return;
      }
    } else if (!hasPermission(req.user!.role, 'orders:fulfill')) {
      res.status(403).json({ error: 'Forbidden: insufficient permissions to restock RMA.' });
      return;
    }

    const db = await getDb();
    const updated = await db.transaction(async (tx) => {
      const rmaRes = await tx.query<{
        id: number;
        rma_number: string;
        product_id: number;
        warehouse_id: number;
        quantity: number;
        status: string;
      }>('SELECT * FROM returns_rma WHERE id = $1 FOR UPDATE', [id]);

      const rma = rmaRes.rows[0];
      if (!rma) {
        const err = new Error('RMA not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }

      if (action.data === 'APPROVE') {
        if (rma.status !== 'REQUESTED') {
          const err = new Error('Only REQUESTED RMAs can be approved.') as Error & { status?: number };
          err.status = 400;
          throw err;
        }
        const upd = await tx.query(
          `UPDATE returns_rma SET status = 'APPROVED', approved_by = $1 WHERE id = $2 RETURNING *`,
          [req.user!.id, id],
        );
        await recordAudit(tx, {
          user: req.user!,
          action: 'RMA_APPROVED',
          entityType: 'rma',
          entityId: rma.rma_number,
        });
        return upd.rows[0];
      }

      if (rma.status !== 'APPROVED') {
        const err = new Error('RMA must be APPROVED before restock or write-off.') as Error & {
          status?: number;
        };
        err.status = 400;
        throw err;
      }

      if (action.data === 'RESTOCK') {
        const level = await tx.query<{ id: number; bin_id: number | null }>(
          'SELECT id, bin_id FROM inventory_levels WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE',
          [rma.product_id, rma.warehouse_id],
        );
        if (level.rows[0]) {
          await tx.query(
            'UPDATE inventory_levels SET quantity_on_hand = quantity_on_hand + $1, updated_at = NOW() WHERE id = $2',
            [rma.quantity, level.rows[0].id],
          );
        } else {
          await tx.query(
            `INSERT INTO inventory_levels (product_id, warehouse_id, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, 0)`,
            [rma.product_id, rma.warehouse_id, rma.quantity],
          );
        }

        const prod = await tx.query<{ cost_price: string | number }>(
          'SELECT cost_price FROM products WHERE id = $1',
          [rma.product_id],
        );
        await recordStockTransaction(tx, {
          productId: rma.product_id,
          warehouseId: rma.warehouse_id,
          binId: level.rows[0]?.bin_id ?? null,
          type: 'IN',
          quantityChange: rma.quantity,
          unitCost: Number(prod.rows[0]?.cost_price ?? 0),
          reason: 'Customer Return Restocked (RMA)',
          referenceType: 'RMA',
          referenceId: rma.rma_number,
          userId: req.user!.id,
        });
      }

      const nextStatus = action.data === 'RESTOCK' ? 'RESTOCKED' : 'WRITTEN_OFF';
      const upd = await tx.query(
        'UPDATE returns_rma SET status = $1 WHERE id = $2 RETURNING *',
        [nextStatus, id],
      );
      await recordAudit(tx, {
        user: req.user!,
        action: `RMA_${nextStatus}`,
        entityType: 'rma',
        entityId: rma.rma_number,
      });
      return upd.rows[0];
    });

    res.json({ rma: updated });
  } catch (err) {
    const customErr = err as Error & { status?: number };
    if (customErr.status === 404 || customErr.status === 400) {
      res.status(customErr.status).json({ error: customErr.message });
      return;
    }
    next(err);
  }
});
