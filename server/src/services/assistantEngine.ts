import { ROLE_LABELS, hasPermission, type Role } from '../../../shared/rbac.js';
import type { DbAdapter } from '../db/index.js';
import { computeInventoryValuation } from './valuation.js';

export interface AssistantLink {
  label: string;
  to: string;
}

export interface AssistantCard {
  title: string;
  rows: Array<{ label: string; value: string }>;
}

export interface AssistantReply {
  answer: string;
  cards?: AssistantCard[];
  links?: AssistantLink[];
  mode: 'live-inventory-engine' | 'llm-grounded';
}

function fmtMoney(n: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
}

export interface InventorySnapshot {
  role: Role;
  roleLabel: string;
  canReadCost: boolean;
  canSeeFinancials: boolean;
  canReadPartners: boolean;
  canReadAudit: boolean;
  products: Array<{
    id: number;
    sku: string;
    barcode: string | null;
    name: string;
    category_name: string | null;
    unit_of_measure: string;
    reorder_point: number;
    cost_price?: number;
    selling_price: number;
    total_on_hand: number;
    total_reserved: number;
    total_available: number;
    stock_status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
    locations: Array<{
      warehouse_id: number;
      warehouse_code: string;
      warehouse_name: string;
      bin_code: string;
      on_hand: number;
      reserved: number;
      available: number;
    }>;
  }>;
  warehouses: Array<{
    id: number;
    code: string;
    name: string;
    address: string;
    bin_code: string;
    capacity_units: number;
    total_units: number;
    sku_count: number;
    bin_count: number;
  }>;
  openOrders: Array<{
    id: number;
    order_number: string;
    type: 'PURCHASE' | 'SALES';
    status: string;
    partner_name: string;
    warehouse_code: string;
    expected_date: string | null;
    total_amount?: number;
  }>;
  pendingAdjustments: Array<{
    adjustment_number: string;
    sku: string;
    product_name: string;
    warehouse_code: string;
    quantity_delta: number;
    reason: string;
  }>;
  pendingTransfers: Array<{
    transfer_number: string;
    sku: string;
    product_name: string;
    from_code: string;
    to_code: string;
    quantity: number;
    status: string;
  }>;
  openRmas: Array<{
    rma_number: string;
    sku: string;
    product_name: string;
    quantity: number;
    condition: string;
    status: string;
  }>;
  recentTransactions: Array<{
    type: string;
    sku: string;
    product_name: string;
    warehouse_code: string;
    quantity_change: number;
    reason: string | null;
    reference_id: string | null;
    timestamp: string;
  }>;
  partners?: Array<{
    type: string;
    name: string;
    lead_time_days: number;
    payment_terms: string | null;
    email: string | null;
  }>;
  valuation?: {
    total_wac_value: number;
    total_fifo_value: number;
    total_lifo_value: number;
    total_retail_value: number;
    dead_stock_skus: string[];
    class_a_skus: Array<{ sku: string; name: string; wac_value: number }>;
  };
  preferences?: Record<string, unknown>;
}

/**
 * Build an RBAC-redacted live inventory snapshot from PostgreSQL.
 */
export async function buildRbacInventorySnapshot(
  db: DbAdapter,
  role: Role,
  includeValuation = true,
): Promise<InventorySnapshot> {
  const canReadCost = hasPermission(role, 'products:read_cost');
  const canSeeFinancials = hasPermission(role, 'reports:financial');
  const canReadPartners = hasPermission(role, 'partners:read');
  const canReadAudit = hasPermission(role, 'reports:audit');

  const prodRes = await db.query<{
    id: number;
    sku: string;
    barcode: string | null;
    name: string;
    category_name: string | null;
    unit_of_measure: string;
    reorder_point: number;
    cost_price: string | number;
    selling_price: string | number;
    total_on_hand: number;
    total_reserved: number;
    total_available: number;
  }>(
    `SELECT p.id, p.sku, p.barcode, p.name, c.name AS category_name, p.unit_of_measure, p.reorder_point,
            ${canReadCost ? 'p.cost_price,' : '0 AS cost_price,'}
            p.selling_price,
            COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_on_hand,
            COALESCE(SUM(il.quantity_reserved), 0)::int AS total_reserved,
            COALESCE(SUM(il.quantity_available), 0)::int AS total_available
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN inventory_levels il ON il.product_id = p.id
     WHERE p.is_active = TRUE
     GROUP BY p.id, c.name
     ORDER BY p.id ASC`,
  );

  const levelsRes = await db.query<{
    product_id: number;
    warehouse_id: number;
    warehouse_code: string;
    warehouse_name: string;
    bin_code: string;
    quantity_on_hand: number;
    quantity_reserved: number;
    quantity_available: number;
  }>(
    `SELECT il.product_id, il.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
            COALESCE(wb.bin_code, w.bin_code) AS bin_code,
            il.quantity_on_hand, il.quantity_reserved, il.quantity_available
     FROM inventory_levels il
     JOIN warehouses w ON w.id = il.warehouse_id
     LEFT JOIN warehouse_bins wb ON wb.id = il.bin_id
     ORDER BY w.id ASC`,
  );

  const levelsByProd = new Map<number, InventorySnapshot['products'][number]['locations']>();
  for (const lv of levelsRes.rows) {
    if (!levelsByProd.has(lv.product_id)) levelsByProd.set(lv.product_id, []);
    levelsByProd.get(lv.product_id)!.push({
      warehouse_id: lv.warehouse_id,
      warehouse_code: lv.warehouse_code,
      warehouse_name: lv.warehouse_name,
      bin_code: lv.bin_code,
      on_hand: lv.quantity_on_hand,
      reserved: lv.quantity_reserved,
      available: lv.quantity_available,
    });
  }

  const products: InventorySnapshot['products'] = prodRes.rows.map((p) => {
    const status =
      p.total_available <= 0
        ? 'OUT_OF_STOCK'
        : p.total_available <= p.reorder_point
          ? 'LOW_STOCK'
          : 'IN_STOCK';
    return {
      id: p.id,
      sku: p.sku,
      barcode: p.barcode,
      name: p.name,
      category_name: p.category_name,
      unit_of_measure: p.unit_of_measure,
      reorder_point: p.reorder_point,
      ...(canReadCost ? { cost_price: Number(p.cost_price) } : {}),
      selling_price: Number(p.selling_price),
      total_on_hand: p.total_on_hand,
      total_reserved: p.total_reserved,
      total_available: p.total_available,
      stock_status: status,
      locations: levelsByProd.get(p.id) ?? [],
    };
  });

  const [whRes, ordRes, adjRes, trfRes, rmaRes, txRes, prefRes] = await Promise.all([
    db.query<InventorySnapshot['warehouses'][number]>(
      `SELECT w.id, w.code, w.name, w.address, w.bin_code, w.capacity_units,
              COALESCE(SUM(il.quantity_on_hand), 0)::int AS total_units,
              COUNT(DISTINCT il.product_id) FILTER (WHERE il.quantity_on_hand > 0)::int AS sku_count,
              (SELECT COUNT(*)::int FROM warehouse_bins wb WHERE wb.warehouse_id = w.id) AS bin_count
       FROM warehouses w
       LEFT JOIN inventory_levels il ON il.warehouse_id = w.id
       WHERE w.is_active = TRUE
       GROUP BY w.id
       ORDER BY w.id ASC`,
    ),
    db.query<{
      id: number;
      order_number: string;
      type: 'PURCHASE' | 'SALES';
      status: string;
      partner_name: string;
      warehouse_code: string;
      expected_date: string | null;
      total_amount: string | number;
    }>(
      `SELECT o.id, o.order_number, o.type, o.status, pt.name AS partner_name, w.code AS warehouse_code,
              o.expected_date::text, o.total_amount
       FROM orders o
       JOIN partners pt ON pt.id = o.partner_id
       JOIN warehouses w ON w.id = o.warehouse_id
       WHERE o.status IN ('DRAFT', 'APPROVED')
       ORDER BY o.created_at DESC`,
    ),
    db.query<InventorySnapshot['pendingAdjustments'][number]>(
      `SELECT sa.adjustment_number, p.sku, p.name AS product_name, w.code AS warehouse_code,
              sa.quantity_delta, sa.reason
       FROM stock_adjustments sa
       JOIN products p ON p.id = sa.product_id
       JOIN warehouses w ON w.id = sa.warehouse_id
       WHERE sa.status = 'PENDING'
       ORDER BY sa.created_at DESC`,
    ),
    db.query<InventorySnapshot['pendingTransfers'][number]>(
      `SELECT st.transfer_number, p.sku, p.name AS product_name,
              w1.code AS from_code, w2.code AS to_code, st.quantity, st.status
       FROM stock_transfers st
       JOIN products p ON p.id = st.product_id
       JOIN warehouses w1 ON w1.id = st.from_warehouse_id
       JOIN warehouses w2 ON w2.id = st.to_warehouse_id
       WHERE st.status IN ('PENDING', 'APPROVED', 'IN_TRANSIT')
       ORDER BY st.created_at DESC`,
    ),
    db.query<InventorySnapshot['openRmas'][number]>(
      `SELECT r.rma_number, p.sku, p.name AS product_name, r.quantity, r.condition, r.status
       FROM returns_rma r
       JOIN products p ON p.id = r.product_id
       WHERE r.status IN ('REQUESTED', 'APPROVED')
       ORDER BY r.created_at DESC`,
    ),
    db.query<InventorySnapshot['recentTransactions'][number]>(
      `SELECT st.type, p.sku, p.name AS product_name, w.code AS warehouse_code,
              st.quantity_change, st.reason, st.reference_id, st.timestamp::text
       FROM stock_transactions st
       JOIN products p ON p.id = st.product_id
       JOIN warehouses w ON w.id = st.warehouse_id
       ORDER BY st.timestamp DESC, st.id DESC
       LIMIT 12`,
    ),
    db.query<{ value: Record<string, unknown> }>(
      "SELECT value FROM system_settings WHERE key = 'preferences'",
    ),
  ]);

  const snapshot: InventorySnapshot = {
    role,
    roleLabel: ROLE_LABELS[role],
    canReadCost,
    canSeeFinancials,
    canReadPartners,
    canReadAudit,
    products,
    warehouses: whRes.rows,
    openOrders: ordRes.rows.map((o) => ({
      id: o.id,
      order_number: o.order_number,
      type: o.type,
      status: o.status,
      partner_name: o.partner_name,
      warehouse_code: o.warehouse_code,
      expected_date: o.expected_date,
      ...(canReadCost || o.type === 'SALES' ? { total_amount: Number(o.total_amount) } : {}),
    })),
    pendingAdjustments: adjRes.rows,
    pendingTransfers: trfRes.rows,
    openRmas: rmaRes.rows,
    recentTransactions: txRes.rows,
    preferences: prefRes.rows[0]?.value,
  };

  if (canReadPartners) {
    const partRes = await db.query<{
      type: string;
      name: string;
      lead_time_days: number;
      payment_terms: string | null;
      email: string | null;
    }>(
      'SELECT type, name, lead_time_days, payment_terms, email FROM partners WHERE is_active = TRUE ORDER BY type, name',
    );
    snapshot.partners = partRes.rows;
  }

  if (canSeeFinancials && includeValuation) {
    const val = await computeInventoryValuation(db);
    snapshot.valuation = {
      total_wac_value: val.summary.total_wac_value,
      total_fifo_value: val.summary.total_fifo_value,
      total_lifo_value: val.summary.total_lifo_value,
      total_retail_value: val.summary.total_retail_value,
      dead_stock_skus: val.items.filter((i) => i.is_dead_stock).map((i) => i.sku),
      class_a_skus: val.items
        .filter((i) => i.abc_class === 'A')
        .slice(0, 4)
        .map((i) => ({ sku: i.sku, name: i.name, wac_value: i.wac_value })),
    };
  }

  return snapshot;
}

export function generateDeterministicReply(query: string, snap: InventorySnapshot): AssistantReply {
  const ql = query.trim().toLowerCase();
  const cards: AssistantCard[] = [];
  const links: AssistantLink[] = [];
  const sections: string[] = [];

  const asksCostOrValuation =
    /\b(cost price|unit cost|margin|valuation|fifo|lifo|wac|abc analysis|stock value|inventory value|financial|worth)\b/i.test(
      ql,
    );
  const asksAudit = /\b(audit log|audit trail|who changed|security log)\b/i.test(ql);
  const asksPartners = /\b(supplier|vendor|customer|lead time|payment term)\b/i.test(ql);

  if (asksCostOrValuation && !snap.canSeeFinancials) {
    return {
      mode: 'live-inventory-engine',
      answer: `Cost prices, inventory valuation (FIFO/LIFO/WAC), and financial totals are restricted for the **${snap.roleLabel}** role under RBAC policy. I can still help you with operational stock counts, bin locations, low-stock alerts, order fulfillment, and warehouse transfers.`,
      links: [
        { label: 'Operational Product Catalog', to: '/inventory/products' },
        { label: 'Scan & Identify', to: '/scan' },
      ],
    };
  }

  if (asksAudit && !snap.canReadAudit) {
    return {
      mode: 'live-inventory-engine',
      answer: `System audit logs are restricted for the **${snap.roleLabel}** role. Contact an Inventory Manager, Admin, or Auditor for compliance audit trail queries.`,
      links: [{ label: 'Stock Movement Report', to: '/reports/movement' }],
    };
  }

  if (asksPartners && !snap.canReadPartners) {
    return {
      mode: 'live-inventory-engine',
      answer: `Supplier and customer directories are restricted for the **${snap.roleLabel}** role.`,
      links: [{ label: 'Open Receiving (GRN)', to: '/orders/receiving' }],
    };
  }

  const matchedProducts = snap.products.filter((p) => {
    if (ql.includes(p.sku.toLowerCase())) return true;
    if (p.barcode && ql.includes(p.barcode.toLowerCase())) return true;
    const words = p.name
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    const hits = words.filter((w) => ql.includes(w));
    return hits.length >= 2 || (words.length === 1 && hits.length === 1);
  });

  if (matchedProducts.length > 0) {
    for (const p of matchedProducts.slice(0, 3)) {
      const locText = p.locations.length
        ? p.locations
            .map((l) => `${l.warehouse_code} (${l.bin_code}): ${l.available} avail / ${l.on_hand} on hand`)
            .join('; ')
        : 'No stock assigned to warehouses yet';

      const rows: Array<{ label: string; value: string }> = [
        { label: 'SKU / Barcode', value: `${p.sku} • ${p.barcode ?? 'Unassigned'}` },
        { label: 'Category / UOM', value: `${p.category_name ?? 'Uncategorized'} (${p.unit_of_measure})` },
        {
          label: 'Total Stock',
          value: `${p.total_available} available (${p.total_on_hand} on hand, ${p.total_reserved} reserved) — ${p.stock_status.replace(/_/g, ' ')}`,
        },
        { label: 'Reorder Point', value: `${p.reorder_point} ${p.unit_of_measure}` },
        { label: 'Selling Price', value: fmtMoney(p.selling_price) },
      ];
      if (snap.canReadCost && p.cost_price !== undefined) {
        rows.push({ label: 'Cost Price', value: fmtMoney(p.cost_price) });
      }
      rows.push({ label: 'Warehouse & Bins', value: locText });

      cards.push({ title: p.name, rows });
      links.push({ label: `View ${p.sku}`, to: `/inventory/products/${p.id}` });
    }
    sections.push(
      `Found ${matchedProducts.length} matching SKU${matchedProducts.length > 1 ? 's' : ''} in live inventory.`,
    );
  }

  if (/\b(low|out of stock|shortage|reorder|replenish|restock|empty|alert|critical|stockout)\b/i.test(ql)) {
    const low = snap.products.filter((p) => p.stock_status !== 'IN_STOCK');
    if (low.length === 0) {
      sections.push('All active SKUs are currently healthy and above their reorder points.');
    } else {
      sections.push(
        `There are **${low.length} SKUs** at or below their reorder point (${low.filter((p) => p.stock_status === 'OUT_OF_STOCK').length} completely out of stock).`,
      );
      cards.push({
        title: 'Low & Out-of-Stock Reorder Queue',
        rows: low.map((p) => {
          const openPo = snap.openOrders.find((o) => o.type === 'PURCHASE');
          return {
            label: `${p.sku} — ${p.name}`,
            value: `${p.total_available} avail (reorder ≤ ${p.reorder_point} ${p.unit_of_measure})${openPo ? ' • Open POs exist' : ''}`,
          };
        }),
      });
      links.push({ label: 'Filter Low Stock Catalog', to: '/inventory/products?stockStatus=LOW_STOCK' });
      links.push({ label: 'Purchase Orders', to: '/orders/purchase-orders' });
    }
  }

  if (/\b(unassigned|missing barcode|no barcode|without barcode|bind)\b/i.test(ql)) {
    const unassigned = snap.products.filter((p) => p.barcode === null);
    sections.push(
      unassigned.length > 0
        ? `There are **${unassigned.length} SKUs** currently missing a barcode.`
        : 'Every active product currently has a barcode assigned.',
    );
    if (unassigned.length > 0) {
      cards.push({
        title: 'SKUs Missing Barcodes',
        rows: unassigned.map((p) => ({
          label: p.sku,
          value: `${p.name} (${p.total_on_hand} on hand)`,
        })),
      });
      links.push({ label: 'View Unassigned Barcodes', to: '/inventory/products?stockStatus=UNASSIGNED_BARCODE' });
      links.push({ label: 'Scan & Bind Code', to: '/scan' });
    }
  }

  if (/\b(warehouse|hub|location|bin|capacity|wh-nyc|wh-lax|wh-chi|storage)\b/i.test(ql)) {
    const whMatches = snap.warehouses.filter(
      (w) =>
        ql.includes(w.code.toLowerCase()) ||
        ql.includes(w.name.toLowerCase()) ||
        /\b(warehouse|hub|location|bin|capacity|all|storage)\b/i.test(ql),
    );
    const list = whMatches.length > 0 ? whMatches : snap.warehouses;
    sections.push(`Reporting live storage across **${list.length} active warehouse hub(s)**.`);
    cards.push({
      title: 'Warehouse Capacity & Stock Breakdown',
      rows: list.map((w) => {
        const pct = Math.round((w.total_units / Math.max(1, w.capacity_units)) * 100);
        return {
          label: `${w.code} — ${w.name}`,
          value: `${w.total_units.toLocaleString()} / ${w.capacity_units.toLocaleString()} units (${pct}%) • ${w.sku_count} SKUs • ${w.bin_count} bins`,
        };
      }),
    });
    links.push({ label: 'Warehouse Locations', to: '/warehouses/locations' });
    links.push({ label: 'Bin Mapping', to: '/warehouses/bins' });
  }

  if (/\b(order|po\b|so\b|purchase|sales|receiv|grn|ship|pick|pack|transfer|adjust|write-off|rma|return|pending)\b/i.test(ql)) {
    const pos = snap.openOrders.filter((o) => o.type === 'PURCHASE');
    const sos = snap.openOrders.filter((o) => o.type === 'SALES');
    sections.push(
      `Active queues: **${pos.length} open POs**, **${sos.length} open SOs**, **${snap.pendingAdjustments.length} pending adjustments**, **${snap.pendingTransfers.length} open transfers**, and **${snap.openRmas.length} open RMAs**.`,
    );
    if (snap.openOrders.length > 0) {
      cards.push({
        title: 'Open Purchase & Sales Orders',
        rows: snap.openOrders.map((o) => ({
          label: `${o.order_number} (${o.type} • ${o.status})`,
          value: `${o.partner_name} @ ${o.warehouse_code}${o.total_amount !== undefined ? ` • ${fmtMoney(o.total_amount)}` : ''}`,
        })),
      });
    }
    if (snap.pendingTransfers.length > 0 || snap.pendingAdjustments.length > 0) {
      cards.push({
        title: 'Pending Transfers & Adjustments',
        rows: [
          ...snap.pendingTransfers.map((t) => ({
            label: `${t.transfer_number} (${t.status})`,
            value: `${t.sku}: ${t.quantity} units ${t.from_code} → ${t.to_code}`,
          })),
          ...snap.pendingAdjustments.map((a) => ({
            label: `${a.adjustment_number} (${a.reason})`,
            value: `${a.sku} @ ${a.warehouse_code}: ${a.quantity_delta > 0 ? `+${a.quantity_delta}` : a.quantity_delta}`,
          })),
        ],
      });
    }
    links.push({ label: 'Purchase Orders', to: '/orders/purchase-orders' });
    links.push({ label: 'Sales Orders', to: '/orders/sales-orders' });
    links.push({ label: 'Receiving (GRN)', to: '/orders/receiving' });
  }

  if (asksCostOrValuation && snap.canSeeFinancials && snap.valuation) {
    sections.push(
      `Live valuation summary: **WAC ${fmtMoney(snap.valuation.total_wac_value)}**, **FIFO ${fmtMoney(snap.valuation.total_fifo_value)}**, **LIFO ${fmtMoney(snap.valuation.total_lifo_value)}**, with potential retail value of **${fmtMoney(snap.valuation.total_retail_value)}**.`,
    );
    cards.push({
      title: 'Financial Valuation & Top Class A SKUs',
      rows: [
        ...snap.valuation.class_a_skus.map((s) => ({
          label: `Class A • ${s.sku}`,
          value: `${s.name} — ${fmtMoney(s.wac_value)} (WAC)`,
        })),
        {
          label: 'Dead Stock (No 30d outbound)',
          value: snap.valuation.dead_stock_skus.length
            ? snap.valuation.dead_stock_skus.join(', ')
            : 'None',
        },
      ],
    });
    links.push({ label: 'Valuation & ABC Report', to: '/reports/valuation' });
  }

  if (asksPartners && snap.canReadPartners && snap.partners) {
    sections.push(`Directory holds **${snap.partners.length} active partners**.`);
    cards.push({
      title: 'Suppliers & Customers',
      rows: snap.partners.map((p) => ({
        label: `${p.type}: ${p.name}`,
        value: `Lead time: ${p.lead_time_days}d • Terms: ${p.payment_terms ?? 'N/A'}`,
      })),
    });
    links.push({ label: 'Suppliers', to: '/partners/suppliers' });
    links.push({ label: 'Customers', to: '/partners/customers' });
  }

  if (/\b(recent|activity|movement|ledger|transaction|history|today|latest)\b/i.test(ql)) {
    sections.push(`Showing the latest **${Math.min(6, snap.recentTransactions.length)} immutable stock ledger entries**.`);
    cards.push({
      title: 'Recent Stock Transactions',
      rows: snap.recentTransactions.slice(0, 6).map((t) => ({
        label: `${t.type} • ${t.sku} @ ${t.warehouse_code}`,
        value: `${t.quantity_change > 0 ? `+${t.quantity_change}` : t.quantity_change} (${t.reference_id || t.reason || 'Movement'})`,
      })),
    });
    links.push({ label: 'Movement Report', to: '/reports/movement' });
  }

  if (sections.length === 0) {
    const totalUnits = snap.products.reduce((s, p) => s + p.total_on_hand, 0);
    const lowCount = snap.products.filter((p) => p.stock_status === 'LOW_STOCK').length;
    const oosCount = snap.products.filter((p) => p.stock_status === 'OUT_OF_STOCK').length;
    const unassignedCount = snap.products.filter((p) => p.barcode === null).length;

    const overviewRows: Array<{ label: string; value: string }> = [
      { label: 'Active Catalog', value: `${snap.products.length} SKUs (${totalUnits.toLocaleString()} total units across ${snap.warehouses.length} hubs)` },
      { label: 'Stock Health', value: `${lowCount} Low Stock • ${oosCount} Out of Stock • ${unassignedCount} Unassigned Barcodes` },
      { label: 'Open Pipelines', value: `${snap.openOrders.length} Open Orders • ${snap.pendingAdjustments.length} Adjustments • ${snap.pendingTransfers.length} Transfers • ${snap.openRmas.length} RMAs` },
    ];
    if (snap.canSeeFinancials && snap.valuation) {
      overviewRows.push({
        label: 'Inventory Valuation (WAC)',
        value: `${fmtMoney(snap.valuation.total_wac_value)} (Retail: ${fmtMoney(snap.valuation.total_retail_value)})`,
      });
    }

    sections.push(
      `Here is your live **${snap.roleLabel}** inventory snapshot. Ask me about any SKU, barcode, low-stock item, warehouse/bin capacity, purchase/sales order, transfer, or valuation metric.`,
    );
    cards.push({ title: 'Live Inventory Snapshot', rows: overviewRows });
    links.push({ label: 'Dashboard', to: '/dashboard' });
    links.push({ label: 'Product Catalog', to: '/inventory/products' });
    links.push({ label: 'Scan & Identify', to: '/scan' });
  }

  const uniqueLinks = Array.from(new Map(links.map((l) => [l.to, l])).values()).slice(0, 4);

  return {
    mode: 'live-inventory-engine',
    answer: sections.join(' '),
    cards: cards.length ? cards : undefined,
    links: uniqueLinks.length ? uniqueLinks : undefined,
  };
}

export async function tryOptionalLlmRefinement(
  query: string,
  snap: InventorySnapshot,
  grounded: AssistantReply,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = [],
): Promise<AssistantReply> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!geminiKey && !openaiKey) return grounded;

  const systemPrompt = [
    `You are Invin IMS AI Assistant for a user with role ${snap.roleLabel} (${snap.role}).`,
    `STRICT RBAC RULES: ${snap.canReadCost ? 'Cost prices ARE allowed.' : 'NEVER reveal cost prices, unit costs, valuation, or financial totals.'}`,
    `Answer concisely and accurately using ONLY the live database snapshot JSON below. Do not invent SKUs, numbers, or orders.`,
    `LIVE_INVENTORY_JSON:\n${JSON.stringify(snap)}`,
  ].join('\n');

  try {
    if (geminiKey) {
      const contents = [
        ...history.slice(-6).map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        { role: 'user', parts: [{ text: query }] },
      ];
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: { temperature: 0.2, maxOutputTokens: 500 },
          }),
          signal: AbortSignal.timeout(8000),
        },
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) return { ...grounded, answer: text, mode: 'llm-grounded' };
      }
    } else if (openaiKey) {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          temperature: 0.2,
          max_tokens: 500,
          messages: [
            { role: 'system', content: systemPrompt },
            ...history.slice(-6),
            { role: 'user', content: query },
          ],
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = json.choices?.[0]?.message?.content?.trim();
        if (text) return { ...grounded, answer: text, mode: 'llm-grounded' };
      }
    }
  } catch {
    // Gracefully fall back to deterministic live inventory response
  }

  return grounded;
}
