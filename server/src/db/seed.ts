import 'dotenv/config';
import { getDb, type DbAdapter } from './index.js';
import { hashPassword } from '../utils/crypto.js';
import { recordAudit, recordStockTransaction } from '../utils/audit.js';

const SEED_ADVISORY_LOCK_ID = 8842102;

export async function seedIfEmpty(db: DbAdapter): Promise<boolean> {
  const countRes = await db.query<{ cnt: string | number }>('SELECT COUNT(*)::int AS cnt FROM users');
  if (Number(countRes.rows[0]?.cnt ?? 0) > 0) {
    return false;
  }

  if (db.dialect === 'pg') {
    await db.query('SELECT pg_advisory_lock($1)', [SEED_ADVISORY_LOCK_ID]);
  }

  try {
    const recheck = await db.query<{ cnt: string | number }>('SELECT COUNT(*)::int AS cnt FROM users');
    if (Number(recheck.rows[0]?.cnt ?? 0) > 0) {
      return false;
    }

    await db.transaction(async (tx) => {
    // 1. Users (4 RBAC roles)
    const usersData = [
      { email: 'admin@invin.io', name: 'Elena Vance', password: 'Admin@123', role: 'ADMIN' },
      { email: 'manager@invin.io', name: 'Marcus Chen', password: 'Manager@123', role: 'MANAGER' },
      { email: 'staff@invin.io', name: 'Jordan Reyes', password: 'Staff@123', role: 'STAFF' },
      { email: 'auditor@invin.io', name: 'Priya Nair', password: 'Auditor@123', role: 'AUDITOR' },
    ];

    const userIds: Record<string, number> = {};
    for (const u of usersData) {
      const res = await tx.query<{ id: number }>(
        `INSERT INTO users (email, name, password_hash, role, is_active)
         VALUES ($1, $2, $3, $4, TRUE)
         RETURNING id`,
        [u.email, u.name, hashPassword(u.password), u.role],
      );
      userIds[u.role] = res.rows[0].id;
    }

    // 2. Hierarchical Categories
    const parentCats = [
      { name: 'Electronics & Sensors', slug: 'electronics-sensors', description: 'Industrial IoT, scanners, and automation modules', tags: ['electronics', 'iot'] },
      { name: 'Packaging & Shipping', slug: 'packaging-shipping', description: 'Cartons, mailers, void fill, and pallet wrap', tags: ['packaging', 'consumables'] },
      { name: 'Hardware & Fasteners', slug: 'hardware-fasteners', description: 'Precision mechanical parts, bearings, and bolts', tags: ['mechanical', 'hardware'] },
      { name: 'Safety & PPE', slug: 'safety-ppe', description: 'Warehouse protective equipment and compliance gear', tags: ['safety', 'ppe'] },
    ];

    const catIds: Record<string, number> = {};
    for (const c of parentCats) {
      const res = await tx.query<{ id: number }>(
        `INSERT INTO categories (name, slug, parent_id, description, tags)
         VALUES ($1, $2, NULL, $3, $4::jsonb)
         RETURNING id`,
        [c.name, c.slug, c.description, JSON.stringify(c.tags)],
      );
      catIds[c.slug] = res.rows[0].id;
    }

    const childCats = [
      { name: 'Barcode Hardware', slug: 'barcode-hardware', parent: 'electronics-sensors', description: 'Handheld and mounted laser/2D optical scanners', tags: ['scanner', 'hardware'] },
      { name: 'Industrial Sensors', slug: 'industrial-sensors', parent: 'electronics-sensors', description: 'Proximity, thermal, and RFID edge sensors', tags: ['sensors', 'rfid'] },
      { name: 'Corrugated Cartons', slug: 'corrugated-cartons', parent: 'packaging-shipping', description: 'Heavy-duty double-wall shipping boxes', tags: ['boxes', 'shipping'] },
    ];

    for (const c of childCats) {
      const res = await tx.query<{ id: number }>(
        `INSERT INTO categories (name, slug, parent_id, description, tags)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         RETURNING id`,
        [c.name, c.slug, catIds[c.parent], c.description, JSON.stringify(c.tags)],
      );
      catIds[c.slug] = res.rows[0].id;
    }

    // 3. Warehouses & Bins
    const warehousesData = [
      { name: 'North Distribution Hub', code: 'WH-NYC', address: '420 Port Newark Way, Newark, NJ 07114', bin_code: 'A1-R01-S1-B01', capacity_units: 25000 },
      { name: 'Pacific Fulfillment Center', code: 'WH-LAX', address: '1850 Inland Empire Blvd, Ontario, CA 91764', bin_code: 'B1-R02-S1-B01', capacity_units: 30000 },
      { name: 'Midwest Cross-Dock', code: 'WH-CHI', address: '910 Logistics Parkway, Joliet, IL 60433', bin_code: 'C1-R01-S2-B01', capacity_units: 18000 },
    ];

    const whIds: Record<string, number> = {};
    const primaryBinIds: Record<string, number> = {};

    for (const w of warehousesData) {
      const res = await tx.query<{ id: number }>(
        `INSERT INTO warehouses (name, code, address, bin_code, capacity_units, is_active)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         RETURNING id`,
        [w.name, w.code, w.address, w.bin_code, w.capacity_units],
      );
      whIds[w.code] = res.rows[0].id;
    }

    const binsSeed = [
      { wh: 'WH-NYC', bin_code: 'A1-R01-S1-B01', aisle: 'A1', rack: 'R01', shelf: 'S1', bin: 'B01', capacity: 1200 },
      { wh: 'WH-NYC', bin_code: 'A1-R01-S2-B04', aisle: 'A1', rack: 'R01', shelf: 'S2', bin: 'B04', capacity: 800 },
      { wh: 'WH-NYC', bin_code: 'A2-R03-S1-B02', aisle: 'A2', rack: 'R03', shelf: 'S1', bin: 'B02', capacity: 1500 },
      { wh: 'WH-NYC', bin_code: 'A3-R04-S3-B01', aisle: 'A3', rack: 'R04', shelf: 'S3', bin: 'B01', capacity: 600 },
      { wh: 'WH-LAX', bin_code: 'B1-R02-S1-B01', aisle: 'B1', rack: 'R02', shelf: 'S1', bin: 'B01', capacity: 1400 },
      { wh: 'WH-LAX', bin_code: 'B1-R02-S2-B03', aisle: 'B1', rack: 'R02', shelf: 'S2', bin: 'B03', capacity: 900 },
      { wh: 'WH-LAX', bin_code: 'B2-R01-S1-B02', aisle: 'B2', rack: 'R01', shelf: 'S1', bin: 'B02', capacity: 1600 },
      { wh: 'WH-CHI', bin_code: 'C1-R01-S2-B01', aisle: 'C1', rack: 'R01', shelf: 'S2', bin: 'B01', capacity: 1100 },
      { wh: 'WH-CHI', bin_code: 'C1-R03-S1-B02', aisle: 'C1', rack: 'R03', shelf: 'S1', bin: 'B02', capacity: 1000 },
    ];

    for (const b of binsSeed) {
      const res = await tx.query<{ id: number }>(
        `INSERT INTO warehouse_bins (warehouse_id, bin_code, aisle, rack, shelf, bin, capacity, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
         RETURNING id`,
        [whIds[b.wh], b.bin_code, b.aisle, b.rack, b.shelf, b.bin, b.capacity],
      );
      if (!primaryBinIds[b.wh]) primaryBinIds[b.wh] = res.rows[0].id;
    }

    // 4. Products (includes unassigned barcodes + low-stock + out-of-stock)
    const productsSeed = [
      {
        sku: 'SKU-BAR-1001',
        barcode: '8901234567890',
        name: 'Zebra DS2278 Wireless 2D Scanner',
        description: 'Cordless Bluetooth 1D/2D imager with charging cradle for warehouse picking.',
        cat: 'barcode-hardware',
        uom: 'EA',
        reorder: 15,
        cost: 142.5,
        sell: 249.0,
        variants: [{ name: 'Standard Cradle Kit', sku_suffix: '-STD', attributes: { Color: 'Nova Black', Interface: 'USB/BT' } }],
        stock: { 'WH-NYC': [42, 4], 'WH-LAX': [28, 2], 'WH-CHI': [16, 0] },
      },
      {
        sku: 'SKU-BAR-1002',
        barcode: '4006381333931',
        name: 'Honeywell Xenon XP 1950g Wired Scanner',
        description: 'High-density corded 2D barcode reader for shipping lanes.',
        cat: 'barcode-hardware',
        uom: 'EA',
        reorder: 12,
        cost: 118.0,
        sell: 199.0,
        variants: [],
        stock: { 'WH-NYC': [8, 2], 'WH-LAX': [3, 1], 'WH-CHI': [0, 0] }, // LOW STOCK (avail 8 < 12)
      },
      {
        sku: 'SKU-SEN-2001',
        barcode: '5901234123457',
        name: 'Omron E2E Inductive Proximity Sensor',
        description: 'M12 shielded DC 3-wire PNP proximity sensor for automated conveyor gates.',
        cat: 'industrial-sensors',
        uom: 'EA',
        reorder: 25,
        cost: 34.2,
        sell: 68.5,
        variants: [{ name: '5m Cable', sku_suffix: '-5M', attributes: { Voltage: '24V DC', Thread: 'M12' } }],
        stock: { 'WH-NYC': [120, 10], 'WH-LAX': [85, 5], 'WH-CHI': [45, 0] },
      },
      {
        sku: 'SKU-SEN-2002',
        barcode: null, // UNASSIGNED BARCODE for Scan & Bind workflow!
        name: 'UHF Gen2 Passive RFID Pallet Tag (100-Pack)',
        description: 'Long-range adhesive UHF RFID labels for palletized intake.',
        cat: 'industrial-sensors',
        uom: 'PACK',
        reorder: 20,
        cost: 48.0,
        sell: 89.0,
        variants: [],
        stock: { 'WH-NYC': [64, 4], 'WH-LAX': [32, 0] },
      },
      {
        sku: 'SKU-CTN-3001',
        barcode: '7290001234563',
        name: 'Heavy-Duty Double-Wall Carton 18x14x12',
        description: 'ECT-48 corrugated shipping box rated up to 65 lbs.',
        cat: 'corrugated-cartons',
        uom: 'BUNDLE',
        reorder: 50,
        cost: 22.4,
        sell: 41.0,
        variants: [{ name: '25-Box Bundle', sku_suffix: '-B25', attributes: { Dimensions: '18x14x12 in', Rating: '48 ECT' } }],
        stock: { 'WH-NYC': [210, 20], 'WH-LAX': [180, 15], 'WH-CHI': [140, 10] },
      },
      {
        sku: 'SKU-CTN-3002',
        barcode: '2901122334452',
        name: 'Thermal Direct 4x6 Shipping Labels (Roll of 1000)',
        description: 'Perforated fan-fold/roll labels compatible with Zebra & Rollo printers.',
        cat: 'packaging-shipping',
        uom: 'ROLL',
        reorder: 40,
        cost: 11.75,
        sell: 24.99,
        variants: [],
        stock: { 'WH-NYC': [18, 5], 'WH-LAX': [12, 2], 'WH-CHI': [6, 0] }, // LOW STOCK (avail 29 < 40)
      },
      {
        sku: 'SKU-HRD-4001',
        barcode: '2905566778896',
        name: '304 Stainless Hex Flange Bolt M8x30 (Box/100)',
        description: 'Corrosion-resistant metric flange fasteners for racking assembly.',
        cat: 'hardware-fasteners',
        uom: 'BOX',
        reorder: 30,
        cost: 19.6,
        sell: 36.0,
        variants: [],
        stock: { 'WH-NYC': [95, 5], 'WH-CHI': [60, 0] },
      },
      {
        sku: 'SKU-HRD-4002',
        barcode: null, // UNASSIGNED BARCODE for Scan & Bind workflow!
        name: 'Linear Ball Bearing Carriage Block HGH20CA',
        description: 'Precision CNC guide rail carriage block, preload Z0.',
        cat: 'hardware-fasteners',
        uom: 'EA',
        reorder: 10,
        cost: 28.9,
        sell: 59.0,
        variants: [],
        stock: { 'WH-NYC': [14, 2], 'WH-LAX': [9, 0] },
      },
      {
        sku: 'SKU-PPE-5001',
        barcode: '2909988776651',
        name: 'ANSI Class 2 High-Visibility Mesh Vest (XL)',
        description: 'Breathable reflective safety vest with dual radio loops.',
        cat: 'safety-ppe',
        uom: 'EA',
        reorder: 25,
        cost: 8.5,
        sell: 19.5,
        variants: [
          { name: 'Large', sku_suffix: '-L', attributes: { Size: 'L', Color: 'Hi-Vis Lime' } },
          { name: 'XL', sku_suffix: '-XL', attributes: { Size: 'XL', Color: 'Hi-Vis Lime' } },
        ],
        stock: { 'WH-NYC': [140, 0], 'WH-LAX': [90, 10], 'WH-CHI': [70, 0] },
      },
      {
        sku: 'SKU-PPE-5002',
        barcode: '2903344556670',
        name: 'Cut-Resistant Nitrile Grip Gloves (12-Pair)',
        description: 'ANSI A4 cut-level warehouse handling gloves.',
        cat: 'safety-ppe',
        uom: 'PACK',
        reorder: 20,
        cost: 26.0,
        sell: 48.0,
        variants: [],
        stock: { 'WH-NYC': [0, 0], 'WH-LAX': [0, 0] }, // OUT OF STOCK
      },
      {
        sku: 'SKU-ELC-6001',
        barcode: '2904455667782',
        name: 'Industrial Managed 8-Port PoE+ Switch',
        description: 'DIN-rail mountable gigabit switch for warehouse APs and IP cameras.',
        cat: 'electronics-sensors',
        uom: 'EA',
        reorder: 8,
        cost: 185.0,
        sell: 329.0,
        variants: [],
        stock: { 'WH-NYC': [19, 1], 'WH-LAX': [11, 0] },
      },
      {
        sku: 'SKU-PKG-7001',
        barcode: '2907788990012',
        name: '80-Gauge Hand Stretch Film 18" x 1500ft (4-Pack)',
        description: 'High-cling cast pallet wrap film with extended core handles.',
        cat: 'packaging-shipping',
        uom: 'CASE',
        reorder: 18,
        cost: 52.0,
        sell: 94.0,
        variants: [],
        stock: { 'WH-NYC': [10, 2], 'WH-LAX': [7, 1], 'WH-CHI': [3, 0] }, // LOW STOCK (avail 17 < 18)
      },
    ];

    const prodIds: Record<string, number> = {};
    const prodCosts: Record<string, number> = {};

    for (const p of productsSeed) {
      const res = await tx.query<{ id: number }>(
        `INSERT INTO products (sku, barcode, name, description, category_id, unit_of_measure, reorder_point, cost_price, selling_price, variants, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, TRUE)
         RETURNING id`,
        [
          p.sku,
          p.barcode,
          p.name,
          p.description,
          catIds[p.cat],
          p.uom,
          p.reorder,
          p.cost,
          p.sell,
          JSON.stringify(p.variants),
        ],
      );
      prodIds[p.sku] = res.rows[0].id;
      prodCosts[p.sku] = p.cost;

      for (const [whCode, [onHand, reserved]] of Object.entries(p.stock)) {
        await tx.query(
          `INSERT INTO inventory_levels (product_id, warehouse_id, bin_id, quantity_on_hand, quantity_reserved, batch_lot)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            prodIds[p.sku],
            whIds[whCode],
            primaryBinIds[whCode],
            onHand,
            reserved,
            `LOT-2026-${whCode.slice(-3)}`,
          ],
        );
      }
    }

    // 5. Historical Stock Transactions (last 14 days for charts, FIFO/LIFO/WAC, ABC, Turnover)
    const now = Date.now();
    const daysAgo = (d: number) => new Date(now - d * 86400 * 1000);
    const txSeeds: Array<{
      sku: string;
      wh: string;
      type: 'IN' | 'OUT' | 'ADJUST' | 'TRANSFER';
      qty: number;
      cost?: number;
      reason: string;
      refType: string;
      refId: string;
      user: 'ADMIN' | 'MANAGER' | 'STAFF';
      days: number;
    }> = [
      { sku: 'SKU-BAR-1001', wh: 'WH-NYC', type: 'IN', qty: 60, cost: 138.0, reason: 'PO Receipt', refType: 'PO', refId: 'PO-2026-0098', user: 'STAFF', days: 13 },
      { sku: 'SKU-BAR-1001', wh: 'WH-NYC', type: 'OUT', qty: -18, cost: 142.5, reason: 'Sales Fulfillment', refType: 'SO', refId: 'SO-2026-0140', user: 'STAFF', days: 11 },
      { sku: 'SKU-SEN-2001', wh: 'WH-NYC', type: 'IN', qty: 150, cost: 33.5, reason: 'PO Receipt', refType: 'PO', refId: 'PO-2026-0099', user: 'STAFF', days: 10 },
      { sku: 'SKU-SEN-2001', wh: 'WH-NYC', type: 'OUT', qty: -30, cost: 34.2, reason: 'Sales Fulfillment', refType: 'SO', refId: 'SO-2026-0142', user: 'STAFF', days: 9 },
      { sku: 'SKU-CTN-3001', wh: 'WH-LAX', type: 'IN', qty: 240, cost: 21.8, reason: 'PO Receipt', refType: 'PO', refId: 'PO-2026-0100', user: 'MANAGER', days: 8 },
      { sku: 'SKU-CTN-3001', wh: 'WH-LAX', type: 'OUT', qty: -60, cost: 22.4, reason: 'Sales Fulfillment', refType: 'SO', refId: 'SO-2026-0145', user: 'STAFF', days: 7 },
      { sku: 'SKU-ELC-6001', wh: 'WH-NYC', type: 'IN', qty: 25, cost: 180.0, reason: 'PO Receipt', refType: 'PO', refId: 'PO-2026-0101', user: 'MANAGER', days: 6 },
      { sku: 'SKU-ELC-6001', wh: 'WH-NYC', type: 'OUT', qty: -6, cost: 185.0, reason: 'Sales Fulfillment', refType: 'SO', refId: 'SO-2026-0148', user: 'STAFF', days: 5 },
      { sku: 'SKU-BAR-1002', wh: 'WH-NYC', type: 'OUT', qty: -14, cost: 118.0, reason: 'Sales Fulfillment', refType: 'SO', refId: 'SO-2026-0149', user: 'STAFF', days: 4 },
      { sku: 'SKU-CTN-3002', wh: 'WH-NYC', type: 'OUT', qty: -35, cost: 11.75, reason: 'Shipping Station Pull', refType: 'SO', refId: 'SO-2026-0150', user: 'STAFF', days: 3 },
      { sku: 'SKU-PPE-5001', wh: 'WH-NYC', type: 'IN', qty: 150, cost: 8.5, reason: 'Safety Restock', refType: 'PO', refId: 'PO-2026-0102', user: 'STAFF', days: 2 },
      { sku: 'SKU-PPE-5001', wh: 'WH-NYC', type: 'ADJUST', qty: -10, cost: 8.5, reason: 'Cycle Count Adjustment', refType: 'ADJ', refId: 'ADJ-2026-0011', user: 'MANAGER', days: 2 },
      { sku: 'SKU-PKG-7001', wh: 'WH-NYC', type: 'OUT', qty: -12, cost: 52.0, reason: 'Outbound Palletizing', refType: 'SO', refId: 'SO-2026-0151', user: 'STAFF', days: 1 },
      { sku: 'SKU-HRD-4001', wh: 'WH-NYC', type: 'TRANSFER', qty: -20, cost: 19.6, reason: 'Transfer to Chicago', refType: 'TRF', refId: 'TRF-2026-0005', user: 'STAFF', days: 1 },
      { sku: 'SKU-HRD-4001', wh: 'WH-CHI', type: 'TRANSFER', qty: 20, cost: 19.6, reason: 'Transfer from Newark', refType: 'TRF', refId: 'TRF-2026-0005', user: 'STAFF', days: 1 },
    ];

    for (const t of txSeeds) {
      await recordStockTransaction(tx, {
        productId: prodIds[t.sku],
        warehouseId: whIds[t.wh],
        binId: primaryBinIds[t.wh],
        type: t.type,
        quantityChange: t.qty,
        unitCost: t.cost ?? prodCosts[t.sku],
        reason: t.reason,
        referenceType: t.refType,
        referenceId: t.refId,
        userId: userIds[t.user],
        timestamp: daysAgo(t.days),
      });
    }

    // 6. Partners (Suppliers & Customers)
    const suppliers = [
      { name: 'Apex AutoID Systems', email: 'orders@apexautoid.com', phone: '+1 (973) 555-0142', address: '800 Innovation Dr, Boston, MA', lead: 4, terms: 'Net 30' },
      { name: 'PackRight Corrugated Co.', email: 'supply@packright.io', phone: '+1 (312) 555-0199', address: '2100 Industrial Pkwy, Chicago, IL', lead: 3, terms: 'Net 15' },
      { name: 'Precision Mechatronics Ltd.', email: 'sales@precmech.com', phone: '+1 (408) 555-0176', address: '450 Trimble Rd, San Jose, CA', lead: 7, terms: 'Net 45' },
    ];
    const supIds: number[] = [];
    for (const s of suppliers) {
      const res = await tx.query<{ id: number }>(
        `INSERT INTO partners (type, name, email, phone, address, lead_time_days, payment_terms, is_active)
         VALUES ('SUPPLIER', $1, $2, $3, $4, $5, $6, TRUE)
         RETURNING id`,
        [s.name, s.email, s.phone, s.address, s.lead, s.terms],
      );
      supIds.push(res.rows[0].id);
    }

    const customers = [
      { name: 'Metro Fulfillment Partners', email: 'procurement@metrofp.com', phone: '+1 (212) 555-0110', address: '350 Hudson St, New York, NY', lead: 2, terms: 'Net 30' },
      { name: 'Pacific Coast Robotics', email: 'ap@pcrobotics.io', phone: '+1 (310) 555-0188', address: '1200 Sepulveda Blvd, El Segundo, CA', lead: 2, terms: 'Net 30' },
      { name: 'Great Lakes Logistics Group', email: 'receiving@gllg.com', phone: '+1 (312) 555-0154', address: '500 W Madison St, Chicago, IL', lead: 1, terms: 'Prepaid' },
    ];
    const custIds: number[] = [];
    for (const c of customers) {
      const res = await tx.query<{ id: number }>(
        `INSERT INTO partners (type, name, email, phone, address, lead_time_days, payment_terms, is_active)
         VALUES ('CUSTOMER', $1, $2, $3, $4, $5, $6, TRUE)
         RETURNING id`,
        [c.name, c.email, c.phone, c.address, c.lead, c.terms],
      );
      custIds.push(res.rows[0].id);
    }

    // 7. Purchase Orders & Sales Orders
    const po1 = await tx.query<{ id: number }>(
      `INSERT INTO orders (order_number, type, partner_id, warehouse_id, status, order_date, expected_date, total_amount, notes, created_by, approved_by)
       VALUES ('PO-2026-0104', 'PURCHASE', $1, $2, 'APPROVED', CURRENT_DATE - INTERVAL '2 days', CURRENT_DATE + INTERVAL '2 days', 3540.00, 'Urgent scanner replenishment for low-stock lanes', $3, $4)
       RETURNING id`,
      [supIds[0], whIds['WH-NYC'], userIds['MANAGER'], userIds['ADMIN']],
    );
    await tx.query(
      `INSERT INTO order_items (order_id, product_id, quantity_ordered, quantity_fulfilled, unit_price)
       VALUES ($1, $2, 30, 0, 118.00)`,
      [po1.rows[0].id, prodIds['SKU-BAR-1002']],
    );

    const po2 = await tx.query<{ id: number }>(
      `INSERT INTO orders (order_number, type, partner_id, warehouse_id, status, order_date, expected_date, total_amount, notes, created_by)
       VALUES ('PO-2026-0105', 'PURCHASE', $1, $2, 'DRAFT', CURRENT_DATE, CURRENT_DATE + INTERVAL '5 days', 1560.00, 'Restock cut-resistant gloves across hubs', $3)
       RETURNING id`,
      [supIds[1], whIds['WH-LAX'], userIds['MANAGER']],
    );
    await tx.query(
      `INSERT INTO order_items (order_id, product_id, quantity_ordered, quantity_fulfilled, unit_price)
       VALUES ($1, $2, 60, 0, 26.00)`,
      [po2.rows[0].id, prodIds['SKU-PPE-5002']],
    );

    const so1 = await tx.query<{ id: number }>(
      `INSERT INTO orders (order_number, type, partner_id, warehouse_id, status, order_date, expected_date, total_amount, notes, created_by, approved_by)
       VALUES ('SO-2026-0155', 'SALES', $1, $2, 'APPROVED', CURRENT_DATE - INTERVAL '1 day', CURRENT_DATE + INTERVAL '1 day', 1814.00, 'Priority pick-and-pack order', $3, $4)
       RETURNING id`,
      [custIds[0], whIds['WH-NYC'], userIds['MANAGER'], userIds['MANAGER']],
    );
    await tx.query(
      `INSERT INTO order_items (order_id, product_id, quantity_ordered, quantity_fulfilled, unit_price)
       VALUES ($1, $2, 4, 0, 249.00), ($1, $3, 20, 0, 41.00)`,
      [so1.rows[0].id, prodIds['SKU-BAR-1001'], prodIds['SKU-CTN-3001']],
    );

    const so2 = await tx.query<{ id: number }>(
      `INSERT INTO orders (order_number, type, partner_id, warehouse_id, status, order_date, expected_date, total_amount, notes, created_by, approved_by)
       VALUES ('SO-2026-0152', 'SALES', $1, $2, 'SHIPPED', CURRENT_DATE - INTERVAL '3 days', CURRENT_DATE - INTERVAL '1 day', 987.00, 'Delivered via FedEx Freight', $3, $4)
       RETURNING id`,
      [custIds[1], whIds['WH-LAX'], userIds['MANAGER'], userIds['ADMIN']],
    );
    await tx.query(
      `INSERT INTO order_items (order_id, product_id, quantity_ordered, quantity_fulfilled, unit_price)
       VALUES ($1, $2, 3, 3, 329.00)`,
      [so2.rows[0].id, prodIds['SKU-ELC-6001']],
    );

    // 8. Pending Stock Adjustment & Inter-Warehouse Transfer & RMA
    await tx.query(
      `INSERT INTO stock_adjustments (adjustment_number, product_id, warehouse_id, quantity_delta, reason, notes, status, requested_by)
       VALUES ('ADJ-2026-0014', $1, $2, -3, 'DAMAGE', 'Forklift pallet clip damaged outer carton sleeves', 'PENDING', $3)`,
      [prodIds['SKU-PKG-7001'], whIds['WH-NYC'], userIds['STAFF']],
    );

    await tx.query(
      `INSERT INTO stock_transfers (transfer_number, product_id, from_warehouse_id, to_warehouse_id, quantity, status, notes, requested_by)
       VALUES ('TRF-2026-0008', $1, $2, $3, 15, 'PENDING', 'Rebalance RFID tags to Chicago cross-dock', $4)`,
      [prodIds['SKU-SEN-2002'], whIds['WH-NYC'], whIds['WH-CHI'], userIds['STAFF']],
    );

    await tx.query(
      `INSERT INTO returns_rma (rma_number, order_id, product_id, warehouse_id, quantity, reason, condition, status, created_by)
       VALUES ('RMA-2026-0003', $1, $2, $3, 1, 'Customer ordered wrong PoE voltage variant', 'UNOPENED', 'APPROVED', $4)`,
      [so2.rows[0].id, prodIds['SKU-ELC-6001'], whIds['WH-LAX'], userIds['MANAGER']],
    );

    // 9. System Settings
    const settingsEntries: Array<[string, unknown]> = [
      ['preferences', {
        companyName: 'Invin Enterprise Logistics',
        currency: 'USD',
        valuationMethod: 'WAC',
        defaultLowStockThreshold: 15,
        autoReorderAlerts: true,
        taxRatePercent: 8.25,
        unitsOfMeasure: ['EA', 'BOX', 'PACK', 'BUNDLE', 'ROLL', 'CASE', 'PALLET', 'KG', 'L'],
      }],
      ['integrations', [
        { id: 'shopify', name: 'Shopify Plus', category: 'E-Commerce', status: 'CONNECTED', lastSync: new Date().toISOString(), autoSyncInventory: true },
        { id: 'woocommerce', name: 'WooCommerce', category: 'E-Commerce', status: 'DISCONNECTED', lastSync: null, autoSyncInventory: false },
        { id: 'netsuite', name: 'Oracle NetSuite ERP', category: 'ERP & Accounting', status: 'CONNECTED', lastSync: new Date().toISOString(), autoSyncInventory: true },
        { id: 'square_pos', name: 'Square POS', category: 'POS', status: 'DISCONNECTED', lastSync: null, autoSyncInventory: false },
      ]],
      ['billing', {
        plan: 'Enterprise Multi-Warehouse',
        seatsIncluded: 25,
        monthlyPriceUsd: 499,
        renewalDate: '2027-01-01',
        status: 'ACTIVE',
      }],
    ];

    for (const [key, val] of settingsEntries) {
      await tx.query(
        `INSERT INTO system_settings (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, JSON.stringify(val)],
      );
    }

    // 10. Initial Audit Logs
    await recordAudit(tx, {
      user: { id: userIds['ADMIN'], email: 'admin@invin.io', role: 'ADMIN' },
      action: 'SYSTEM_SEED',
      entityType: 'system',
      entityId: 'init',
      details: { message: 'Initialized multi-warehouse IMS database with 12 SKUs and 3 hubs' },
    });
    await recordAudit(tx, {
      user: { id: userIds['MANAGER'], email: 'manager@invin.io', role: 'MANAGER' },
      action: 'ORDER_APPROVED',
      entityType: 'order',
      entityId: 'PO-2026-0104',
      details: { warehouse: 'WH-NYC', totalAmount: 3540 },
    });
    });

    return true;
  } finally {
    if (db.dialect === 'pg') {
      await db.query('SELECT pg_advisory_unlock($1)', [SEED_ADVISORY_LOCK_ID]);
    }
  }
}

if (process.argv[1]?.endsWith('seed.ts')) {
  getDb()
    .then(async (db) => {
      const seeded = await seedIfEmpty(db);
      console.log(seeded ? 'Database seeded successfully.' : 'Database already populated.');
      await db.close();
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
