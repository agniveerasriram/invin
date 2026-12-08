import { Router } from 'express';
import { hasPermission } from '../../../shared/rbac.js';
import { getDb } from '../db/index.js';
import { authenticate } from '../middleware/auth.js';

export const dashboardRouter = Router();
dashboardRouter.use(authenticate);

dashboardRouter.get('/', async (req, res, next) => {
  try {
    const db = await getDb();
    const canSeeFinancials = hasPermission(req.user!.role, 'reports:financial');
    const canReadCost = hasPermission(req.user!.role, 'products:read_cost');

    const kpiRes = await db.query<{
      total_units: number;
      active_skus: number;
      unassigned_barcodes: number;
      total_stock_value: string | number;
      potential_revenue: string | number;
    }>(
      `SELECT
         COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_units,
         COUNT(DISTINCT p.id) FILTER (WHERE p.is_active = TRUE)::int AS active_skus,
         COUNT(DISTINCT p.id) FILTER (WHERE p.is_active = TRUE AND p.barcode IS NULL)::int AS unassigned_barcodes,
         COALESCE(SUM(il.quantity_on_hand * p.cost_price), 0)::numeric(14,2) AS total_stock_value,
         COALESCE(SUM(il.quantity_on_hand * p.selling_price), 0)::numeric(14,2) AS potential_revenue
       FROM products p
       LEFT JOIN inventory_levels il ON il.product_id = p.id
       WHERE p.is_active = TRUE`,
    );

    const pendingCounts = await db.query<{
      pending_pos: number;
      pending_sos: number;
      pending_adjustments: number;
      pending_transfers: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM orders WHERE type = 'PURCHASE' AND status IN ('DRAFT', 'APPROVED')) AS pending_pos,
         (SELECT COUNT(*)::int FROM orders WHERE type = 'SALES' AND status IN ('DRAFT', 'APPROVED')) AS pending_sos,
         (SELECT COUNT(*)::int FROM stock_adjustments WHERE status = 'PENDING') AS pending_adjustments,
         (SELECT COUNT(*)::int FROM stock_transfers WHERE status IN ('PENDING', 'APPROVED')) AS pending_transfers`,
    );

    const lowStockRes = await db.query(
      `SELECT
         p.id, p.sku, p.barcode, p.name, p.unit_of_measure, p.reorder_point,
         c.name AS category_name,
         COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_on_hand,
         COALESCE(SUM(il.quantity_available), 0)::int AS total_available
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN inventory_levels il ON il.product_id = p.id
       WHERE p.is_active = TRUE
       GROUP BY p.id, c.name
       HAVING COALESCE(SUM(il.quantity_available), 0) <= p.reorder_point
       ORDER BY COALESCE(SUM(il.quantity_available), 0) ASC, p.name ASC
       LIMIT 10`,
    );

    const trendsRes = await db.query<{
      day: string;
      inbound: number;
      outbound: number;
      adjustments: number;
    }>(
      `SELECT
         TO_CHAR(DATE_TRUNC('day', timestamp), 'YYYY-MM-DD') AS day,
         COALESCE(SUM(CASE WHEN quantity_change > 0 AND type IN ('IN', 'TRANSFER') THEN quantity_change ELSE 0 END), 0)::int AS inbound,
         COALESCE(SUM(CASE WHEN quantity_change < 0 AND type IN ('OUT', 'TRANSFER') THEN ABS(quantity_change) ELSE 0 END), 0)::int AS outbound,
         COALESCE(SUM(CASE WHEN type = 'ADJUST' THEN ABS(quantity_change) ELSE 0 END), 0)::int AS adjustments
       FROM stock_transactions
       WHERE timestamp >= NOW() - INTERVAL '14 days'
       GROUP BY DATE_TRUNC('day', timestamp)
       ORDER BY day ASC`,
    );

    const recentTxRes = await db.query(
      `SELECT st.id, st.type, st.quantity_change, st.reason, st.reference_id, st.timestamp,
              ${canReadCost ? 'st.unit_cost,' : 'NULL::numeric AS unit_cost,'}
              p.sku, p.name AS product_name, w.code AS warehouse_code, u.name AS user_name
       FROM stock_transactions st
       JOIN products p ON p.id = st.product_id
       JOIN warehouses w ON w.id = st.warehouse_id
       JOIN users u ON u.id = st.user_id
       ORDER BY st.timestamp DESC, st.id DESC
       LIMIT 10`,
    );

    const kpiRow = kpiRes.rows[0];
    const countsRow = pendingCounts.rows[0];

    const notifications: Array<{
      id: string;
      severity: 'warning' | 'danger' | 'info';
      title: string;
      detail: string;
      route: string;
    }> = [];

    for (const item of lowStockRes.rows) {
      const avail = Number(item.total_available);
      notifications.push({
        id: `low-${item.id}`,
        severity: avail <= 0 ? 'danger' : 'warning',
        title: avail <= 0 ? `Out of stock: ${item.sku}` : `Low stock: ${item.sku}`,
        detail: `${item.name} (${avail} available / reorder at ${item.reorder_point})`,
        route: `/inventory/products/${item.id}`,
      });
    }

    if (countsRow.pending_adjustments > 0 && hasPermission(req.user!.role, 'writeoffs:approve')) {
      notifications.push({
        id: 'pending-adj',
        severity: 'info',
        title: `${countsRow.pending_adjustments} pending stock adjustment(s)`,
        detail: 'Awaiting Manager or Admin approval.',
        route: '/inventory/adjustments',
      });
    }

    if (countsRow.pending_pos > 0) {
      notifications.push({
        id: 'pending-po',
        severity: 'info',
        title: `${countsRow.pending_pos} open purchase order(s)`,
        detail: 'View inbound pipeline or process GRN receiving.',
        route: '/orders/purchase-orders',
      });
    }

    res.json({
      role: req.user!.role,
      kpis: {
        total_units: kpiRow.total_units,
        active_skus: kpiRow.active_skus,
        unassigned_barcodes: kpiRow.unassigned_barcodes,
        low_stock_count: lowStockRes.rows.length,
        pending_pos: countsRow.pending_pos,
        pending_sos: countsRow.pending_sos,
        pending_adjustments: countsRow.pending_adjustments,
        pending_transfers: countsRow.pending_transfers,
        ...(canSeeFinancials
          ? {
              total_stock_value: Number(kpiRow.total_stock_value),
              potential_revenue: Number(kpiRow.potential_revenue),
            }
          : {}),
      },
      lowStockItems: lowStockRes.rows,
      movementTrends: trendsRes.rows,
      recentTransactions: recentTxRes.rows,
      notifications,
    });
  } catch (err) {
    next(err);
  }
});
