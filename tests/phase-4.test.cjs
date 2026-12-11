const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture, post } = require('./helpers/merchant-firestore.cjs');

const supplierId = 'supplier-a';
const supplierPath = 'businesses/owner/suppliers/' + supplierId;
const customerId = 'customer-a';
const customerPath = 'businesses/owner/customers/' + customerId;
const party = { name: 'Sample contact', phone: '', email: '', gstin: '', address: '', notes: '', active: true, balancePaise: 0 };
const seed = () => fixture({
  [supplierPath]: { ...party, id: supplierId },
  [customerPath]: { ...party, id: customerId, creditLimitPaise: 20_000 },
});
const command = (action, fields = {}) => ({ action, storeId: 'shop', requestId: crypto.randomUUID(), ...fields });
const line = (quantity) => ({ productId: 'tea', quantity });

async function accept(response) {
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  return result;
}

test('supplier purchase stock and payable post exactly once through partial receiving and billing', async () => {
  const { purchases, docs, day } = seed();
  const create = command('ORDER', { supplierId, taxMode: 'LOCAL', lines: [{ ...line(4), unitCostPaise: 1000, gstRateBps: 1000 }] });
  assert.equal((await purchases.POST(post(create, 'another-merchant'))).status, 403);
  const { orderId } = await accept(await purchases.POST(post(create)));
  const order = 'stores/shop/purchaseOrders/' + orderId;
  assert.equal(docs.get('products/tea').stock, 3);
  const receive = command('RECEIVE', { orderId, lines: [line(2)] });
  const { receiptId } = await accept(await purchases.POST(post(receive)));
  await accept(await purchases.POST(post(receive)));
  assert.equal(docs.get('products/tea').stock, 5);
  assert.equal(docs.get(order).status, 'PARTIAL');
  assert.equal(docs.get(supplierPath).balancePaise, 0);
  const invoice = command('INVOICE', { orderId, receiptId, reference: 'SUP-100', date: day });
  const { invoiceId } = await accept(await purchases.POST(post(invoice)));
  await accept(await purchases.POST(post(invoice)));
  assert.equal(docs.get('products/tea').stock, 5);
  assert.equal(docs.get(supplierPath).balancePaise, 2200);
  assert.equal((await purchases.POST(post(command('RECEIVE', { orderId, lines: [line(3)] })))).status, 409);
  const last = await accept(await purchases.POST(post(command('RECEIVE', { orderId, lines: [line(2)] }))));
  assert.equal(docs.get(order).status, 'RECEIVED');
  assert.equal((await purchases.POST(post(command('INVOICE', { orderId, receiptId: last.receiptId, reference: 'sup-100', date: day })))).status, 409);

  const pay = command('PAY', { orderId, invoiceId, amountPaise: 800, method: 'BANK' });
  await accept(await purchases.POST(post(pay)));
  await accept(await purchases.POST(post(pay)));
  assert.equal(docs.get(supplierPath).balancePaise, 1400);
  assert.equal((await purchases.POST(post(command('PAY', { orderId, invoiceId, amountPaise: 1401, method: 'BANK' })))).status, 409);

  const ret = command('RETURN', { orderId, invoiceId, note: 'Damaged packaging', lines: [line(1)] });
  await accept(await purchases.POST(post(ret)));
  await accept(await purchases.POST(post(ret)));
  assert.equal(docs.get(supplierPath).balancePaise, 300);
  assert.equal(docs.get('products/tea').stock, 6);
  assert.equal((await purchases.POST(post(command('RETURN', { orderId, invoiceId, note: 'Excess', lines: [line(2)] })))).status, 409);
});

test('business contact deduplication and edit isolation', async () => {
  const { parties } = seed();
  const details = { ...party, phone: '+91 9876543210', email: 'SUP@example.test' };
  const first = { kind: 'suppliers', requestId: crypto.randomUUID(), details };
  const { party: created } = await accept(await parties.POST(post(first)));
  await accept(await parties.POST(post(first)));
  assert.equal(created.email, 'sup@example.test');
  assert.equal((await parties.POST(post({ ...first, requestId: crypto.randomUUID(), details: { ...details, phone: '09876543210', email: '' } }))).status, 409);
  assert.equal((await parties.POST(post({ ...first, id: created.id }, 'another-merchant'))).status, 403);
  await accept(await parties.POST(post({ ...first, id: created.id, details: { ...details, name: 'Updated' } })));
});

test('customer credit limit, sale, collection and credit return update one customer ledger', async () => {
  const { invoices, returns, parties, docs } = seed();
  const payload = { requestId: crypto.randomUUID(), storeId: 'shop', lines: [line(1)], customerId,
    payments: [{ method: 'CREDIT', amountPaise: 11800 }] };
  const { invoice } = await accept(await invoices.POST(post(payload)));
  await accept(await invoices.POST(post(payload)));
  assert.equal(invoice.customerName, party.name);
  assert.equal(docs.get(customerPath).balancePaise, 11800);
  assert.equal((await invoices.POST(post({ ...payload, requestId: crypto.randomUUID() }))).status, 409);

  const collect = { id: customerId, requestId: crypto.randomUUID(), amountPaise: 2000, method: 'UPI', reference: 'COLL' };
  const patch = (data) => new Request('http://localhost/api', { method: 'PATCH', headers: { 'x-actor': 'owner' }, body: JSON.stringify(data) });
  await accept(await parties.PATCH(patch(collect)));
  await accept(await parties.PATCH(patch(collect)));
  assert.equal(docs.get(customerPath).balancePaise, 9800);
  const credit = { storeId: 'shop', invoiceId: invoice.id, requestId: crypto.randomUUID(), reason: 'Customer return',
    lines: [{ ...line(1), restock: true }], payments: payload.payments };
  await accept(await returns.POST(post(credit)));
  assert.equal(docs.get(customerPath).balancePaise, -2000);
  assert.equal((await parties.PATCH(patch({ ...collect, requestId: crypto.randomUUID() }))).status, 409);
});
