const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { fixture, post } = require('./helpers/merchant-firestore.cjs');

test('approved owners can save independent settings and a disabled POS rejects new sales', async () => {
  const { modules, invoices, docs } = fixture({
    'merchantReviews/second': { status: 'APPROVED' },
    'businesses/second': { ownerId: 'second', status: 'APPROVED' },
    'merchantReviews/employee': { status: 'APPROVED' },
    'businesses/employee': { ownerId: 'owner', status: 'APPROVED' },
  });
  const read = (uid) => modules.GET(new Request('http://localhost/api', { headers: { 'x-actor': uid } }));
  const original = await (await read('owner')).json();
  const { version, holdMinutes, enabled } = original;
  assert.equal(version, 0);
  assert.equal(holdMinutes, 120);
  assert.equal(enabled.pos, true);
  assert.equal((await modules.POST(post({ ...original, enabled: { ...enabled, pos: false } }))).status, 409);
  const disabled = Object.fromEntries(Object.keys(enabled).map((key) => [key, false]));
  const update = { ...original, enabled: disabled, preBooking: false, holdMinutes: 45 };
  assert.equal((await modules.POST(post(update, 'employee'))).status, 403);
  assert.equal((await modules.POST(post(update))).status, 200);
  assert.equal((await modules.POST(post(update))).status, 409);
  assert.equal((await (await read('second')).json()).enabled.pos, true);
  assert.equal((await (await read('owner')).json()).preBooking, false);
  assert.equal(docs.get('businesses/owner/moduleAudit/1').previous.enabled.pos, true);
  const sale = { requestId: randomUUID(), storeId: 'shop', lines: [{ productId: 'tea', quantity: 1 }],
    payments: [{ method: 'CASH', amountPaise: 11800 }] };
  assert.equal((await invoices.POST(post(sale))).status, 403);
  assert.equal((await modules.POST(post({ ...original, version: 1 }))).status, 200);
  assert.equal((await invoices.POST(post(sale))).status, 200);
  assert.equal(docs.get('businesses/owner/moduleAudit/2').updated.enabled.pos, true);
});

test('GST and credit settings apply to new sales while an issued invoice keeps its amounts', async () => {
  const { modules, invoices, docs } = fixture({ 'businesses/owner/customers/buyer': { active: true, name: 'Buyer', balancePaise: 0 } });
  const config = await (await modules.GET(new Request('http://localhost/api', { headers: { 'x-actor': 'owner' } }))).json();
  const create = (method, amount) => ({ requestId: randomUUID(), storeId: 'shop', lines: [{ productId: 'tea', quantity: 1 }],
    payments: [{ method, amountPaise: amount }] });
  const taxableSale = create('CASH', 11800);
  const initial = (await (await invoices.POST(post(taxableSale))).json()).invoice;
  assert.equal(initial.totals.cgstPaise, 900);
  const updated = { ...config, enabled: { ...config.enabled, gst: false, credit: false, collections: false } };
  assert.equal((await modules.POST(post(updated))).status, 200);
  assert.equal((await invoices.POST(post({ ...create('CREDIT', 10000), customerId: 'buyer' }))).status, 403);
  const result = await invoices.POST(post(create('CASH', 10000)));
  assert.equal(result.status, 200);
  const { invoice } = await result.json();
  assert.equal(invoice.gstin, '');
  assert.equal(invoice.totals.cgstPaise, 0);
  const retry = await (await invoices.POST(post(taxableSale))).json();
  assert.equal(retry.invoice.totals.cgstPaise, 900);
  assert.equal(docs.get('businesses/owner/customers/buyer').balancePaise, 0);
});

test('stock movement switches work independently and disabled modules reject direct API access', async () => {
  const { modules, reports, inventoryRoute, accounting, docs } = fixture();
  const config = await (await modules.GET(new Request('http://localhost/api', { headers: { 'x-actor': 'owner' } }))).json();
  const enabled = { ...config.enabled, stockOut: false, reports: false, productReports: false, expenses: false };
  assert.equal((await modules.POST(post({ ...config, enabled }))).status, 200);
  const move = (reason) => inventoryRoute.POST(post({
    action: 'stock', requestId: randomUUID(), reason, productId: 'tea', quantity: 1,
  }));
  const initial = docs.get('products/tea').stock;
  assert.equal((await move('DAMAGE')).status, 403);
  assert.equal((await move('RECEIPT')).status, 200);
  assert.equal(docs.get('products/tea').stock, initial + 1);
  const url = 'http://localhost/api?storeId=shop&from=2025-01-01&to=2025-01-02';
  const get = () => new Request(url, { headers: { 'x-actor': 'owner' } });
  assert.equal((await reports.GET(get())).status, 403);
  assert.equal((await accounting.GET(get())).status, 200);
  assert.equal((await accounting.POST(post({
    storeId: 'shop', requestId: randomUUID(), day: '2025-01-01', account: '5100', amount: 100,
    method: 'CASH', reference: 'Test expense',
  }))).status, 403);
});
