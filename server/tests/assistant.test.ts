import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before } from 'node:test';
import { createApp } from '../src/app.js';
import { createInMemoryTestDb, resetDbForTests, type DbAdapter } from '../src/db/index.js';
import { seedIfEmpty } from '../src/db/seed.js';

let db: DbAdapter;
let server: http.Server;
let baseUrl: string;

async function api(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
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
  const res = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(res.status, 200);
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

test('Assistant requires authentication', async () => {
  const unauthChat = await api('/api/assistant/chat', {
    method: 'POST',
    body: { message: 'Summarize inventory' },
  });
  assert.equal(unauthChat.status, 401);

  const unauthSugg = await api('/api/assistant/suggestions');
  assert.equal(unauthSugg.status, 401);
});

test('Assistant answers live SKU, low-stock, unassigned barcode, warehouse, and valuation queries for Manager', async () => {
  const token = await loginAs('manager@invin.io', 'Manager@123');

  const skuReply = await api('/api/assistant/chat', {
    method: 'POST',
    token,
    body: { message: 'Tell me about SKU-BAR-1001 stock and cost' },
  });
  assert.equal(skuReply.status, 200);
  const serializedSku = JSON.stringify(skuReply.data);
  assert.match(serializedSku, /Zebra DS2278/i);
  assert.match(serializedSku, /WH-NYC/);
  assert.match(serializedSku, /142\.50/);

  const lowReply = await api('/api/assistant/chat', {
    method: 'POST',
    token,
    body: { message: 'Which items are low on stock or out of stock?' },
  });
  assert.equal(lowReply.status, 200);
  const serializedLow = JSON.stringify(lowReply.data);
  assert.match(serializedLow, /SKU-PPE-5002/);
  assert.match(serializedLow, /SKU-BAR-1002/);

  const unassignedReply = await api('/api/assistant/chat', {
    method: 'POST',
    token,
    body: { message: 'Which products have unassigned barcodes?' },
  });
  assert.equal(unassignedReply.status, 200);
  assert.match(JSON.stringify(unassignedReply.data), /SKU-SEN-2002/);

  const valReply = await api('/api/assistant/chat', {
    method: 'POST',
    token,
    body: { message: 'What is our total inventory valuation and Class A SKUs?' },
  });
  assert.equal(valReply.status, 200);
  assert.match(JSON.stringify(valReply.data), /FIFO/);
  assert.match(JSON.stringify(valReply.data), /WAC/);
});

test('Assistant enforces Warehouse Staff RBAC (strips cost price and blocks valuation/audit)', async () => {
  const staffToken = await loginAs('staff@invin.io', 'Staff@123');

  const sugg = await api('/api/assistant/suggestions', { token: staffToken });
  assert.equal(sugg.status, 200);
  assert.equal(
    sugg.data.suggestions.some((s: string) => /valuation|supplier/i.test(s)),
    false,
  );

  const skuReply = await api('/api/assistant/chat', {
    method: 'POST',
    token: staffToken,
    body: { message: 'Where is SKU-BAR-1001 stored?' },
  });
  assert.equal(skuReply.status, 200);
  const skuJson = JSON.stringify(skuReply.data);
  assert.match(skuJson, /WH-NYC/);
  assert.equal(/Cost Price|142\.50/i.test(skuJson), false);

  const blockedVal = await api('/api/assistant/chat', {
    method: 'POST',
    token: staffToken,
    body: { message: 'What is our FIFO inventory valuation?' },
  });
  assert.equal(blockedVal.status, 200);
  assert.match(blockedVal.data.answer, /restricted/i);
  assert.equal(blockedVal.data.cards, undefined);
});
