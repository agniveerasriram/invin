import type { DbClient } from '../db/index.js';

export interface SkuValuation {
  product_id: number;
  sku: string;
  name: string;
  category_name: string | null;
  on_hand: number;
  unit_cost: number;
  selling_price: number;
  wac_unit_cost: number;
  wac_value: number;
  fifo_value: number;
  lifo_value: number;
  retail_value: number;
  outbound_units: number;
  turnover_rate: number;
  is_dead_stock: boolean;
  abc_class: 'A' | 'B' | 'C';
}

export interface InventoryValuationReport {
  summary: {
    total_wac_value: number;
    total_fifo_value: number;
    total_lifo_value: number;
    total_retail_value: number;
    dead_stock_count: number;
  };
  items: SkuValuation[];
}

function consumeCostLayers(
  layers: Array<{ qty: number; cost: number }>,
  onHand: number,
  fallbackCost: number,
  fromLatest: boolean,
): number {
  let remaining = onHand;
  let value = 0;
  if (fromLatest) {
    for (let i = layers.length - 1; i >= 0 && remaining > 0; i--) {
      const take = Math.min(remaining, layers[i].qty);
      value += take * layers[i].cost;
      remaining -= take;
    }
  } else {
    for (let i = 0; i < layers.length && remaining > 0; i++) {
      const take = Math.min(remaining, layers[i].qty);
      value += take * layers[i].cost;
      remaining -= take;
    }
  }
  if (remaining > 0) value += remaining * fallbackCost;
  return value;
}

/**
 * Compute FIFO, LIFO, and Weighted Average Cost (WAC) inventory valuation,
 * ABC classification, turnover rates, and 30-day dead-stock flags.
 */
export async function computeInventoryValuation(db: DbClient): Promise<InventoryValuationReport> {
  const productsRes = await db.query<{
    id: number;
    sku: string;
    name: string;
    category_name: string | null;
    cost_price: string | number;
    selling_price: string | number;
    on_hand: number;
  }>(
    `SELECT p.id, p.sku, p.name, c.name AS category_name, p.cost_price, p.selling_price,
            COALESCE(SUM(il.quantity_on_hand), 0)::int AS on_hand
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN inventory_levels il ON il.product_id = p.id
     WHERE p.is_active = TRUE
     GROUP BY p.id, c.name
     ORDER BY p.id ASC`,
  );

  const txRes = await db.query<{
    product_id: number;
    type: string;
    quantity_change: number;
    unit_cost: string | number | null;
    timestamp: string;
  }>(
    `SELECT product_id, type, quantity_change, unit_cost, timestamp
     FROM stock_transactions
     ORDER BY timestamp ASC, id ASC`,
  );

  const txByProduct = new Map<number, typeof txRes.rows>();
  for (const t of txRes.rows) {
    if (!txByProduct.has(t.product_id)) txByProduct.set(t.product_id, []);
    txByProduct.get(t.product_id)!.push(t);
  }

  const thirtyDaysAgo = Date.now() - 30 * 86400 * 1000;

  const skuValuations: SkuValuation[] = productsRes.rows.map((p) => {
    const baseCost = Number(p.cost_price);
    const sellPrice = Number(p.selling_price);
    const onHand = Number(p.on_hand);
    const txs = txByProduct.get(p.id) ?? [];

    const inboundLots = txs
      .filter((t) => t.quantity_change > 0)
      .map((t) => ({
        qty: t.quantity_change,
        cost: t.unit_cost !== null ? Number(t.unit_cost) : baseCost,
      }));

    const totalInQty = inboundLots.reduce((acc, l) => acc + l.qty, 0);
    const totalInVal = inboundLots.reduce((acc, l) => acc + l.qty * l.cost, 0);
    const wacUnit = totalInQty > 0 ? totalInVal / totalInQty : baseCost;
    const wacValue = onHand * wacUnit;

    const fifoValue = consumeCostLayers(inboundLots, onHand, baseCost, true);
    const lifoValue = consumeCostLayers(inboundLots, onHand, baseCost, false);

    const outboundTxs = txs.filter((t) => t.type === 'OUT' && t.quantity_change < 0);
    const outboundUnits = outboundTxs.reduce((acc, t) => acc + Math.abs(t.quantity_change), 0);
    const hasRecentOutbound = outboundTxs.some(
      (t) => new Date(t.timestamp).getTime() >= thirtyDaysAgo,
    );
    const isDeadStock = onHand > 0 && !hasRecentOutbound;
    const cogs = outboundUnits * wacUnit;
    const turnoverRate = wacValue > 0 ? Number((cogs / wacValue).toFixed(2)) : 0;

    return {
      product_id: p.id,
      sku: p.sku,
      name: p.name,
      category_name: p.category_name,
      on_hand: onHand,
      unit_cost: baseCost,
      selling_price: sellPrice,
      wac_unit_cost: Number(wacUnit.toFixed(2)),
      wac_value: Number(wacValue.toFixed(2)),
      fifo_value: Number(fifoValue.toFixed(2)),
      lifo_value: Number(lifoValue.toFixed(2)),
      retail_value: Number((onHand * sellPrice).toFixed(2)),
      outbound_units: outboundUnits,
      turnover_rate: turnoverRate,
      is_dead_stock: isDeadStock,
      abc_class: 'C',
    };
  });

  const sorted = [...skuValuations].sort((a, b) => b.wac_value - a.wac_value);
  const totalWac = sorted.reduce((acc, s) => acc + s.wac_value, 0);
  let cumulative = 0;
  for (let idx = 0; idx < sorted.length; idx++) {
    const item = sorted[idx];
    cumulative += item.wac_value;
    const pct = totalWac > 0 ? (cumulative / totalWac) * 100 : 100;
    if (pct <= 80 || idx === 0) item.abc_class = 'A';
    else if (pct <= 95) item.abc_class = 'B';
    else item.abc_class = 'C';
  }

  return {
    summary: {
      total_wac_value: Number(totalWac.toFixed(2)),
      total_fifo_value: Number(sorted.reduce((acc, s) => acc + s.fifo_value, 0).toFixed(2)),
      total_lifo_value: Number(sorted.reduce((acc, s) => acc + s.lifo_value, 0).toFixed(2)),
      total_retail_value: Number(sorted.reduce((acc, s) => acc + s.retail_value, 0).toFixed(2)),
      dead_stock_count: sorted.filter((s) => s.is_dead_stock).length,
    },
    items: sorted,
  };
}
