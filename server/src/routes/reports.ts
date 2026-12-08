import { Router } from 'express';
import { hasPermission } from '../../../shared/rbac.js';
import { getDb } from '../db/index.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { computeInventoryValuation } from '../services/valuation.js';

export const reportsRouter = Router();
reportsRouter.use(authenticate);

// Valuation (FIFO / LIFO / WAC), ABC analysis, Dead Stock (Admin, Manager, Auditor ONLY; 403 for Staff)
reportsRouter.get('/valuation', requirePermission('reports:financial'), async (_req, res, next) => {
  try {
    const db = await getDb();
    const report = await computeInventoryValuation(db);
    res.json(report);
  } catch (err) {
    next(err);
  }
});

// Movement & Turnover Report (Operational — strips cost prices for Warehouse Staff)
reportsRouter.get('/movement', requirePermission('reports:movement'), async (req, res, next) => {
  try {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    const canReadCost = hasPermission(req.user!.role, 'products:read_cost');
    const db = await getDb();

    const summaryRes = await db.query(
      `SELECT p.id AS product_id, p.sku, p.name, c.name AS category_name,
              COALESCE(SUM(il.quantity_on_hand), 0)::int AS current_on_hand,
              COALESCE(SUM(CASE WHEN st.quantity_change > 0 AND st.type IN ('IN', 'TRANSFER') THEN st.quantity_change ELSE 0 END), 0)::int AS units_in,
              COALESCE(SUM(CASE WHEN st.quantity_change < 0 AND st.type IN ('OUT', 'TRANSFER') THEN ABS(st.quantity_change) ELSE 0 END), 0)::int AS units_out,
              COALESCE(SUM(CASE WHEN st.type = 'ADJUST' THEN st.quantity_change ELSE 0 END), 0)::int AS net_adjustments
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN inventory_levels il ON il.product_id = p.id
       LEFT JOIN stock_transactions st ON st.product_id = p.id AND st.timestamp >= NOW() - ($1 || ' days')::interval
       WHERE p.is_active = TRUE
       GROUP BY p.id, c.name
       ORDER BY units_out DESC, units_in DESC`,
      [days],
    );

    const ledgerRes = await db.query(
      `SELECT st.id, st.type, st.quantity_change, st.reason, st.reference_type, st.reference_id, st.timestamp,
              ${canReadCost ? 'st.unit_cost,' : 'NULL::numeric AS unit_cost,'}
              p.sku, p.name AS product_name, w.name AS warehouse_name, w.code AS warehouse_code, u.name AS user_name
       FROM stock_transactions st
       JOIN products p ON p.id = st.product_id
       JOIN warehouses w ON w.id = st.warehouse_id
       JOIN users u ON u.id = st.user_id
       WHERE st.timestamp >= NOW() - ($1 || ' days')::interval
       ORDER BY st.timestamp DESC, st.id DESC
       LIMIT 100`,
      [days],
    );

    res.json({
      days,
      velocity: summaryRes.rows.map((r) => {
        const out = Number(r.units_out);
        const onHand = Number(r.current_on_hand);
        const turnover = onHand > 0 ? Number((out / onHand).toFixed(2)) : out > 0 ? 1 : 0;
        let velocity_tier: 'FAST' | 'STEADY' | 'SLOW' = 'SLOW';
        if (out >= 20 || turnover >= 0.5) velocity_tier = 'FAST';
        else if (out >= 5) velocity_tier = 'STEADY';
        return { ...r, turnover_ratio: turnover, velocity_tier };
      }),
      transactions: ledgerRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

// Immutable Audit Logs (Admin, Manager, Auditor ONLY; 403 for Staff)
reportsRouter.get('/audit-logs', requirePermission('reports:audit'), async (req, res, next) => {
  try {
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType : '';
    const db = await getDb();
    const params: unknown[] = [];
    let filter = '';
    if (entityType && entityType !== 'ALL') {
      params.push(entityType);
      filter = 'WHERE entity_type = $1';
    }

    const logsRes = await db.query(
      `SELECT * FROM audit_logs ${filter} ORDER BY created_at DESC, id DESC LIMIT 150`,
      params,
    );

    const ledgerRes = await db.query(
      `SELECT st.id, st.type, st.quantity_change, st.unit_cost, st.reason, st.reference_type, st.reference_id, st.timestamp,
              p.sku, p.name AS product_name, w.code AS warehouse_code, u.email AS user_email, u.role AS user_role
       FROM stock_transactions st
       JOIN products p ON p.id = st.product_id
       JOIN warehouses w ON w.id = st.warehouse_id
       JOIN users u ON u.id = st.user_id
       ORDER BY st.timestamp DESC, st.id DESC
       LIMIT 150`,
    );

    res.json({ auditLogs: logsRes.rows, stockLedger: ledgerRes.rows });
  } catch (err) {
    next(err);
  }
});
