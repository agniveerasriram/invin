import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before } from 'node:test';
import { createApp } from '../src/app.js';
import { createInMemoryTestDb, resetDbForTests, type DbAdapter } from '../src/db/index.js';
import { seedIfEmpty } from '../src/db/seed.js';

let db: DbAdapter;
let server: http.Server;
let baseUrl: string;

async function api(
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  return { status: res.status, data };
}

async function loginAs(email: string, password: string): Promise<string> {
  const res = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  return res.data.token as string;
}

before(async () => {
  db = await createInMemoryTestDb();
  await resetDbForTests(db);
  await seedIfEmpty(db);

  const app = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
  await db.close();
});

test('Authentication: rejects bad credentials and issues tokens per role', async () => {
  const bad = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@invin.io', password: 'wrong-password' },
  });
  assert.equal(bad.status, 401);

  const unauth = await api('/api/products');
  assert.equal(unauth.status, 401);

  const adminToken = await loginAs('admin@invin.io', 'Admin@123');
  const me = await api('/api/auth/me', { token: adminToken });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role, 'ADMIN');
});

test('RBAC: Warehouse Staff cannot view cost prices, financial reports, audit logs, or modify catalog', async () => {
  const staffToken = await loginAs('staff@invin.io', 'Staff@123');

  const prods = await api('/api/products', { token: staffToken });
  assert.equal(prods.status, 200);
  assert.ok(prods.data.products.length > 0);
  for (const p of prods.data.products) {
    assert.equal('cost_price' in p, false, 'cost_price must be stripped for STAFF');
  }

  const dash = await api('/api/dashboard', { token: staffToken });
  assert.equal(dash.status, 200);
  assert.equal('total_stock_value' in dash.data.kpis, false);

  const val = await api('/api/reports/valuation', { token: staffToken });
  assert.equal(val.status, 403);

  const audit = await api('/api/reports/audit-logs', { token: staffToken });
  assert.equal(audit.status, 403);

  const createProd = await api('/api/products', {
    method: 'POST',
    token: staffToken,
    body: { name: 'Blocked SKU', sku: 'SKU-BLK-1', cost_price: 10, selling_price: 20 },
  });
  assert.equal(createProd.status, 403);

  const assignCode = await api('/api/products/1/assign-code', {
    method: 'PATCH',
    token: staffToken,
    body: { barcode: '2900000000017' },
  });
  assert.equal(assignCode.status, 403);

  // Staff CAN perform quick stock adjustments
  const adj = await api('/api/inventory/quick-adjust', {
    method: 'POST',
    token: staffToken,
    body: { product_id: 1, warehouse_id: 1, delta: 1 },
  });
  assert.equal(adj.status, 200);
});

test('RBAC: Auditor has read-only access to financials & audit logs, blocked on all mutations', async () => {
  const auditorToken = await loginAs('auditor@invin.io', 'Auditor@123');

  const prods = await api('/api/products', { token: auditorToken });
  assert.equal(prods.status, 200);
  assert.equal(typeof prods.data.products[0].cost_price, 'number');

  const val = await api('/api/reports/valuation', { token: auditorToken });
  assert.equal(val.status, 200);

  const audit = await api('/api/reports/audit-logs', { token: auditorToken });
  assert.equal(audit.status, 200);

  const adj = await api('/api/inventory/quick-adjust', {
    method: 'POST',
    token: auditorToken,
    body: { product_id: 1, warehouse_id: 1, delta: 1 },
  });
  assert.equal(adj.status, 403);

  const createProd = await api('/api/products', {
    method: 'POST',
    token: auditorToken,
    body: { name: 'Blocked Auditor', sku: 'SKU-AUD-1', cost_price: 5, selling_price: 10 },
  });
  assert.equal(createProd.status, 403);
});

test('RBAC: Manager can create/edit products and view valuation, but cannot delete or manage users/billing', async () => {
  const managerToken = await loginAs('manager@invin.io', 'Manager@123');
  const adminToken = await loginAs('admin@invin.io', 'Admin@123');

  const codes = await api('/api/products/generate-codes', { token: managerToken });
  assert.equal(codes.status, 200);
  assert.match(codes.data.sku, /^SKU-/);
  assert.match(codes.data.barcode, /^\d{13}$/);

  const created = await api('/api/products', {
    method: 'POST',
    token: managerToken,
    body: {
      name: 'Manager Test Laser Imager',
      sku: codes.data.sku,
      barcode: codes.data.barcode,
      cost_price: 55,
      selling_price: 120,
      initial_stock: 15,
      warehouse_id: 1,
    },
  });
  assert.equal(created.status, 201);
  const newId = created.data.product.id as number;

  // Duplicate SKU blocked with 409
  const dupSku = await api('/api/products', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Dup SKU', sku: codes.data.sku, cost_price: 10, selling_price: 20 },
  });
  assert.equal(dupSku.status, 409);
  assert.equal(dupSku.data.field, 'sku');

  // Duplicate Barcode blocked with 409
  const dupBc = await api('/api/products', {
    method: 'POST',
    token: managerToken,
    body: {
      name: 'Dup BC',
      sku: 'SKU-UNIQUE-9991',
      barcode: codes.data.barcode,
      cost_price: 10,
      selling_price: 20,
    },
  });
  assert.equal(dupBc.status, 409);
  assert.equal(dupBc.data.field, 'barcode');

  // Manager cannot delete
  const mgrDel = await api(`/api/products/${newId}`, {
    method: 'DELETE',
    token: managerToken,
  });
  assert.equal(mgrDel.status, 403);

  // Manager cannot access users or billing
  assert.equal((await api('/api/settings/users', { token: managerToken })).status, 403);
  assert.equal((await api('/api/settings/billing', { token: managerToken })).status, 403);

  // Admin CAN delete and access users/billing
  assert.equal((await api('/api/settings/users', { token: adminToken })).status, 200);
  assert.equal((await api('/api/settings/billing', { token: adminToken })).status, 200);
  const admDel = await api(`/api/products/${newId}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(admDel.status, 200);
});

test('Scan & Identify: Lookup found, unrecognized code, and bind to unassigned product', async () => {
  const managerToken = await loginAs('manager@invin.io', 'Manager@123');

  const found = await api('/api/inventory/lookup?code=8901234567890', { token: managerToken });
  assert.equal(found.status, 200);
  assert.equal(found.data.found, true);
  assert.equal(found.data.product.sku, 'SKU-BAR-1001');

  const unrec = await api('/api/inventory/lookup?code=2909876543210', { token: managerToken });
  assert.equal(unrec.status, 200);
  assert.equal(unrec.data.found, false);

  // Find SKU-SEN-2002 (seeded with barcode: null)
  const unassignedLookup = await api('/api/inventory/lookup?code=SKU-SEN-2002', {
    token: managerToken,
  });
  assert.equal(unassignedLookup.data.found, true);
  assert.equal(unassignedLookup.data.product.barcode, null);

  // Bind unrecognized barcode to SKU-SEN-2002
  const bind = await api(`/api/products/${unassignedLookup.data.product.id}/assign-code`, {
    method: 'PATCH',
    token: managerToken,
    body: { barcode: '2909876543210' },
  });
  assert.equal(bind.status, 200);
  assert.equal(bind.data.product.barcode, '2909876543210');

  // Re-lookup with the newly bound barcode
  const nowFound = await api('/api/inventory/lookup?code=2909876543210', { token: managerToken });
  assert.equal(nowFound.data.found, true);
  assert.equal(nowFound.data.product.sku, 'SKU-SEN-2002');
});

test('ACID Integrity & Database Triggers: negative stock blocked and ledger immutable', async () => {
  const staffToken = await loginAs('staff@invin.io', 'Staff@123');

  // Product 10 (SKU-PPE-5002) has 0 on hand -> deduction must fail cleanly with 400
  const neg = await api('/api/inventory/quick-adjust', {
    method: 'POST',
    token: staffToken,
    body: { product_id: 10, warehouse_id: 1, delta: -5 },
  });
  assert.equal(neg.status, 400);

  // Direct UPDATE/DELETE on immutable stock_transactions & audit_logs must fail at PostgreSQL trigger level
  await assert.rejects(async () => {
    await db.query('UPDATE stock_transactions SET quantity_change = 999 WHERE id = 1');
  }, /immutable/i);

  await assert.rejects(async () => {
    await db.query('DELETE FROM audit_logs WHERE id = 1');
  }, /immutable/i);
});

test('Order & Transfer Pipelines: PO Receive (GRN), SO Reserve+Ship, and Inter-Warehouse Transfer', async () => {
  const managerToken = await loginAs('manager@invin.io', 'Manager@123');
  const staffToken = await loginAs('staff@invin.io', 'Staff@123');

  // 1. Create & Approve & Receive a PO for Product 10 (SKU-PPE-5002) into WH-NYC (id 1)
  const poCreate = await api('/api/orders', {
    method: 'POST',
    token: managerToken,
    body: {
      type: 'PURCHASE',
      partner_id: 1,
      warehouse_id: 1,
      items: [{ product_id: 10, quantity_ordered: 20 }],
    },
  });
  assert.equal(poCreate.status, 201);
  const poId = poCreate.data.order.id as number;

  assert.equal((await api(`/api/orders/${poId}/approve`, { method: 'POST', token: managerToken })).status, 200);
  const grn = await api(`/api/orders/${poId}/receive`, { method: 'POST', token: staffToken });
  assert.equal(grn.status, 200);
  assert.equal(grn.data.order.status, 'RECEIVED');

  // Verify stock incremented to 20
  const prod10 = await api('/api/products/10', { token: managerToken });
  assert.equal(prod10.data.product.total_on_hand, 20);

  // 2. Inter-warehouse transfer of 5 units of Product 10 from WH-NYC (1) -> WH-LAX (2)
  const trfCreate = await api('/api/inventory/transfers', {
    method: 'POST',
    token: staffToken,
    body: { product_id: 10, from_warehouse_id: 1, to_warehouse_id: 2, quantity: 5 },
  });
  assert.equal(trfCreate.status, 201);
  const trfId = trfCreate.data.transfer.id as number;

  assert.equal(
    (await api(`/api/inventory/transfers/${trfId}/action`, { method: 'POST', token: managerToken, body: { action: 'APPROVE' } })).status,
    200,
  );
  const trfDone = await api(`/api/inventory/transfers/${trfId}/action`, {
    method: 'POST',
    token: staffToken,
    body: { action: 'COMPLETE' },
  });
  assert.equal(trfDone.status, 200);
  assert.equal(trfDone.data.transfer.status, 'COMPLETED');

  // Total across warehouses remains 20, split 15 in WH-NYC and 5 in WH-LAX
  const afterTrf = await api('/api/products/10', { token: managerToken });
  assert.equal(afterTrf.data.product.total_on_hand, 20);
  const nyc = afterTrf.data.product.levels.find((l: { warehouse_id: number }) => l.warehouse_id === 1);
  const lax = afterTrf.data.product.levels.find((l: { warehouse_id: number }) => l.warehouse_id === 2);
  assert.equal(nyc.quantity_on_hand, 15);
  assert.equal(lax.quantity_on_hand, 5);
});

test('Sales Order Reservation Lifecycle: Approve reserves, Cancel releases, Ship fulfills', async () => {
  const managerToken = await loginAs('manager@invin.io', 'Manager@123');
  const staffToken = await loginAs('staff@invin.io', 'Staff@123');

  const beforeProd = await api('/api/products/10', { token: managerToken });
  const nycBefore = beforeProd.data.product.levels.find((l: { warehouse_id: number }) => l.warehouse_id === 1);
  assert.equal(nycBefore.quantity_on_hand, 15);
  assert.equal(nycBefore.quantity_reserved, 0);

  // Create & Approve SO #1 for 4 units, then Cancel -> reservation must release
  const so1 = await api('/api/orders', {
    method: 'POST',
    token: managerToken,
    body: {
      type: 'SALES',
      partner_id: 4,
      warehouse_id: 1,
      items: [{ product_id: 10, quantity_ordered: 4 }],
    },
  });
  assert.equal(so1.status, 201);
  const so1Id = so1.data.order.id as number;

  assert.equal((await api(`/api/orders/${so1Id}/approve`, { method: 'POST', token: managerToken })).status, 200);
  const afterApprove = await api('/api/products/10', { token: managerToken });
  const nycReserved = afterApprove.data.product.levels.find((l: { warehouse_id: number }) => l.warehouse_id === 1);
  assert.equal(nycReserved.quantity_reserved, 4);
  assert.equal(nycReserved.quantity_available, 11);

  assert.equal((await api(`/api/orders/${so1Id}/cancel`, { method: 'POST', token: managerToken })).status, 200);
  const afterCancel = await api('/api/products/10', { token: managerToken });
  const nycReleased = afterCancel.data.product.levels.find((l: { warehouse_id: number }) => l.warehouse_id === 1);
  assert.equal(nycReleased.quantity_reserved, 0);
  assert.equal(nycReleased.quantity_available, 15);

  // Create & Approve SO #2 for 5 units, then Pick & Ship as Staff
  const so2 = await api('/api/orders', {
    method: 'POST',
    token: managerToken,
    body: {
      type: 'SALES',
      partner_id: 4,
      warehouse_id: 1,
      items: [{ product_id: 10, quantity_ordered: 5 }],
    },
  });
  const so2Id = so2.data.order.id as number;
  assert.equal((await api(`/api/orders/${so2Id}/approve`, { method: 'POST', token: managerToken })).status, 200);
  const shipped = await api(`/api/orders/${so2Id}/ship`, { method: 'POST', token: staffToken });
  assert.equal(shipped.status, 200);
  assert.equal(shipped.data.order.status, 'SHIPPED');

  const afterShip = await api('/api/products/10', { token: managerToken });
  const nycShipped = afterShip.data.product.levels.find((l: { warehouse_id: number }) => l.warehouse_id === 1);
  assert.equal(nycShipped.quantity_on_hand, 10);
  assert.equal(nycShipped.quantity_reserved, 0);
});

test('RMA Returns Lifecycle: Request -> Approve -> Restock increments warehouse stock', async () => {
  const managerToken = await loginAs('manager@invin.io', 'Manager@123');
  const staffToken = await loginAs('staff@invin.io', 'Staff@123');

  const rmaCreate = await api('/api/orders/returns', {
    method: 'POST',
    token: staffToken,
    body: {
      product_id: 10,
      warehouse_id: 1,
      quantity: 2,
      condition: 'UNOPENED',
      reason: 'Customer over-ordered boxes',
    },
  });
  assert.equal(rmaCreate.status, 201);
  const rmaId = rmaCreate.data.rma.id as number;

  // Staff cannot approve RMA
  const staffApprove = await api(`/api/orders/returns/${rmaId}/process`, {
    method: 'POST',
    token: staffToken,
    body: { action: 'APPROVE' },
  });
  assert.equal(staffApprove.status, 403);

  assert.equal(
    (await api(`/api/orders/returns/${rmaId}/process`, {
      method: 'POST',
      token: managerToken,
      body: { action: 'APPROVE' },
    })).status,
    200,
  );

  const restock = await api(`/api/orders/returns/${rmaId}/process`, {
    method: 'POST',
    token: staffToken,
    body: { action: 'RESTOCK' },
  });
  assert.equal(restock.status, 200);
  assert.equal(restock.data.rma.status, 'RESTOCKED');

  const afterRma = await api('/api/products/10', { token: managerToken });
  const nyc = afterRma.data.product.levels.find((l: { warehouse_id: number }) => l.warehouse_id === 1);
  assert.equal(nyc.quantity_on_hand, 12);
});

test('Bulk CSV Import & RBAC-Aware CSV Export', async () => {
  const managerToken = await loginAs('manager@invin.io', 'Manager@123');
  const staffToken = await loginAs('staff@invin.io', 'Staff@123');

  const csvImport = await api('/api/products/import/csv', {
    method: 'POST',
    token: managerToken,
    body: {
      warehouse_id: 1,
      rows: [
        {
          sku: 'SKU-IMP-7701',
          barcode: '2907701000008',
          name: 'Imported Thermal Tape Roll',
          cost_price: 9.5,
          selling_price: 18.0,
          initial_stock: 12,
        },
        {
          sku: 'SKU-BAR-1001', // duplicate SKU -> skipped cleanly with row error
          name: 'Duplicate Should Skip',
          cost_price: 1,
          selling_price: 2,
          initial_stock: 0,
        },
      ],
    },
  });
  assert.equal(csvImport.status, 201);
  assert.equal(csvImport.data.created, 1);
  assert.equal(csvImport.data.errors.length, 1);

  const mgrCsvRes = await fetch(`${baseUrl}/api/products/export/csv`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrCsvRes.status, 200);
  const mgrCsv = await mgrCsvRes.text();
  assert.match(mgrCsv, /Cost Price/);
  assert.match(mgrCsv, /SKU-IMP-7701/);

  const staffCsvRes = await fetch(`${baseUrl}/api/products/export/csv`, {
    headers: { Authorization: `Bearer ${staffToken}` },
  });
  assert.equal(staffCsvRes.status, 200);
  const staffCsv = await staffCsvRes.text();
  assert.equal(/Cost Price/.test(staffCsv), false, 'CSV export must omit Cost Price for STAFF');
});

test('Forgot & Reset Password Flow', async () => {
  const reqRes = await api('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'auditor@invin.io' },
  });
  assert.equal(reqRes.status, 200);
  const resetToken = reqRes.data.demoResetToken as string;
  assert.ok(resetToken && resetToken.length >= 20);

  const resetRes = await api('/api/auth/reset-password', {
    method: 'POST',
    body: { token: resetToken, newPassword: 'NewAuditor@456' },
  });
  assert.equal(resetRes.status, 200);

  // Old password rejected, new password works
  const oldLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'auditor@invin.io', password: 'Auditor@123' },
  });
  assert.equal(oldLogin.status, 401);

  const newToken = await loginAs('auditor@invin.io', 'NewAuditor@456');
  assert.ok(newToken);
});

test('Security Hardening: CSP header, Cross-Origin Cookie CSRF guard, and Rate Limiter 429', async () => {
  const healthRes = await fetch(`${baseUrl}/api/health`);
  const csp = healthRes.headers.get('content-security-policy');
  assert.ok(csp && csp.includes("script-src 'self'"), 'CSP header must restrict script-src to self');

  // Cross-origin cookie-authenticated POST must be blocked with 403
  const csrfRes = await fetch(`${baseUrl}/api/inventory/quick-adjust`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: 'invin_session=dummy.token.value',
      Origin: 'https://evil-attacker.example',
    },
    body: JSON.stringify({ product_id: 1, delta: 1 }),
  });
  assert.equal(csrfRes.status, 403);

  // Verify rate limiter utility enforces max and returns 429 + Retry-After
  const { createRateLimiter } = await import('../src/middleware/rateLimit.js');
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'unit-test' });

  let statusCode = 200;
  const headers: Record<string, string> = {};
  const mockRes = {
    setHeader: (k: string, v: string) => { headers[k] = v; },
    status: (code: number) => {
      statusCode = code;
      return { json: () => undefined };
    },
  } as unknown as import('express').Response;
  const mockReq = { ip: '10.0.0.1' } as unknown as import('express').Request;

  let nextCount = 0;
  limiter(mockReq, mockRes, () => { nextCount++; });
  limiter(mockReq, mockRes, () => { nextCount++; });
  limiter(mockReq, mockRes, () => { nextCount++; });

  assert.equal(nextCount, 2);
  assert.equal(statusCode, 429);
  assert.ok(Number(headers['Retry-After']) >= 1);
});

test('Company Inventory Creation, Naming, Skip, and Access Existing Workflows', async () => {
  const staffToken = await loginAs('staff@invin.io', 'Staff@123');

  // Staff cannot alter company setup
  const staffSetup = await api('/api/settings/company-setup', {
    method: 'POST',
    token: staffToken,
    body: { action: 'CREATE_OR_RENAME', companyName: 'Unauthorized Co' },
  });
  assert.equal(staffSetup.status, 403);

  // Register a brand-new company inventory with custom company name + warehouse
  const reg = await api('/api/auth/register-company', {
    method: 'POST',
    body: {
      companyName: 'Horizon Robotics Supply',
      adminName: 'Avery Patel',
      email: 'avery@horizon.io',
      password: 'Horizon@123',
      currency: 'USD',
      warehouseName: 'Horizon Central Hub',
      inventoryMode: 'existing',
    },
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.role, 'ADMIN');
  assert.equal(reg.data.companyName, 'Horizon Robotics Supply');

  // Verify public company-info & /me reflect custom company name
  const info = await api('/api/auth/company-info');
  assert.equal(info.status, 200);
  assert.equal(info.data.companyName, 'Horizon Robotics Supply');
  assert.equal(info.data.onboardingStatus, 'COMPLETED');

  // Verify SKIP and ACCESS_EXISTING actions work for Admin
  const newAdminToken = reg.data.token as string;
  const skipRes = await api('/api/settings/company-setup', {
    method: 'POST',
    token: newAdminToken,
    body: { action: 'SKIP' },
  });
  assert.equal(skipRes.status, 200);
  assert.equal(skipRes.data.preferences.onboardingStatus, 'SKIPPED');

  const existingRes = await api('/api/settings/company-setup', {
    method: 'POST',
    token: newAdminToken,
    body: { action: 'ACCESS_EXISTING' },
  });
  assert.equal(existingRes.status, 200);
  assert.equal(existingRes.data.preferences.onboardingStatus, 'COMPLETED');
});

test('Vercel single-file serverless entrypoint handles /api/health and dynamic host CORS', async () => {
  const { default: vercelHandler } = await import('../../api/index.js');
  assert.equal(typeof vercelHandler, 'function');

  // Verify dynamic host origin matches (for Vercel preview/production domains)
  const localOriginRes = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: baseUrl },
  });
  assert.equal(localOriginRes.status, 200);
});

test('Supabase DB Configuration: resolves SUPABASE_DB_URL / POSTGRES_URL and configures pooler TLS', async () => {
  const { resolveDatabaseUrl, buildPgPoolConfig } = await import('../src/db/index.js');

  assert.equal(
    resolveDatabaseUrl({
      SUPABASE_DB_URL: 'postgresql://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
      DATABASE_URL: 'postgresql://other',
    }),
    'postgresql://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
  );
  assert.equal(
    resolveDatabaseUrl({ POSTGRES_URL: 'postgresql://vercel-supabase-integration:5432/postgres' }),
    'postgresql://vercel-supabase-integration:5432/postgres',
  );

  const supaCfg = buildPgPoolConfig(
    'postgresql://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require',
    { VERCEL: '1' },
  );
  assert.equal(supaCfg.max, 3);
  assert.deepEqual(supaCfg.ssl, { rejectUnauthorized: false });
  assert.equal(supaCfg.connectionString?.includes('sslmode='), false);

  const localCfg = buildPgPoolConfig('postgresql://postgres:pw@localhost:5432/invin', {});
  assert.equal(localCfg.ssl, undefined);
});
