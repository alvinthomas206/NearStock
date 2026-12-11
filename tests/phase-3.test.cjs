const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture, post, pos, inventory } = require('./helpers/merchant-firestore.cjs');

const product = { productId: 'tea', name: 'Tea', sku: 'TEA', unit: 'box', hsn: '', quantity: 1,
  unitPricePaise: 10000, itemDiscountPaise: 0, gstRateBps: 1800, taxInclusive: false };

function sale(extra = {}) {
  return {
    requestId: crypto.randomUUID(), storeId: 'shop',
    lines: [{ productId: 'tea', quantity: 1 }],
    payments: [{ method: 'CASH', amountPaise: 5000 }, { method: 'UPI', amountPaise: 6800 }], ...extra,
  };
}

test('calculates inclusive and exclusive GST, bill discounts, and paise totals', () => {
  assert.equal(pos.parsePaise('7.09'), 709);
  assert.equal(pos.parsePaise('7.009'), null);
  const result = pos.priceInvoice([product, { ...product, productId: 'soap', unitPricePaise: 11800, taxInclusive: true }], 1, 'LOCAL');
  assert.equal(result.lines.reduce((sum, row) => sum + row.billDiscountPaise, 0), 1);
  assert.equal(result.totals.totalPaise, 23599);
  assert.equal(result.totals.cgstPaise, 1800);
  assert.equal(result.totals.sgstPaise, 1800);
  assert.equal(result.totals.igstPaise, 0);
  assert.equal(pos.priceInvoice([product], 1000, 'INTERSTATE').totals.igstPaise, 1620);
  assert.throws(() => pos.priceInvoice([{ ...product, itemDiscountPaise: 10001 }], 0, 'LOCAL'), /discount/);
});

test('split returns sum exactly to the original invoice and reject excess units', () => {
  const line = pos.priceInvoice([{ ...product, quantity: 3, unitPricePaise: 199, itemDiscountPaise: 4 }], 2, 'LOCAL').lines[0];
  const shares = [0, 1, 2].map((count) => pos.returnAmounts(line, count, 1));
  assert.deepEqual(pos.addAmounts(shares), pos.addAmounts([line]));
  assert.throws(() => pos.returnAmounts(line, 3, 1), /quantity/);
});

test('store scope, tender split, server price, and one-time sales stock deduction', async () => {
  const { docs, register, invoices } = fixture();
  const payload = sale({ lines: [{ productId: 'tea', quantity: 1, unitPricePaise: 1 }] });
  assert.equal((await invoices.POST(post(payload, 'other-merchant'))).status, 403);
  assert.equal((await invoices.POST(post(sale({ payments: [{ method: 'CASH', amountPaise: 1 }] })))).status, 409);
  const first = await invoices.POST(post(payload));
  assert.equal(first.status, 200);
  const { invoice } = await first.json();
  assert.equal(invoice.totals.totalPaise, 11800);
  assert.equal((await invoices.POST(post(payload))).status, 200);
  assert.equal(docs.get('products/tea').stock, 2);
  assert.equal(docs.get(register).cashSalesPaise, 5000);
  assert.equal(docs.get(register).totalsByTender.UPI, 6800);
  assert.equal((await invoices.POST(post({ ...payload, customerName: 'Changed' }))).status, 409);
});

test('concurrent POS posts cannot sell a reserved unit, and quotes do not change stock', async () => {
  const { docs, invoices } = fixture({ 'products/tea': {
    id: 'tea', name: 'Tea', storeId: 'shop', price: 100, gstRateBps: 1800,
    onHand: 2, reserved: 1, stock: 1, isActive: true,
  } });
  const results = await Promise.all([invoices.POST(post(sale())), invoices.POST(post(sale()))]);
  assert.deepEqual(results.map((response) => response.status).sort(), [200, 409]);
  assert.equal(docs.get('products/tea').reserved, 1);
  const quote = await invoices.POST(post(sale({ kind: 'QUOTATION', payments: [] })));
  assert.equal(quote.status, 200);
  assert.equal(docs.get('products/tea').onHand, 1);
});

test('pickup sale clears the hold and expiry without a second stock debit', async () => {
  const { docs, invoices } = fixture({
    'products/tea': { id: 'tea', name: 'Tea', storeId: 'shop', price: 100, gstRateBps: 1800, stock: 0, onHand: 1, reserved: 1, isActive: true },
    'users/customer': { name: 'Pickup Customer' },
    'reservations/pickup': { storeId: 'shop', status: 'READY_FOR_PICKUP', pickupCode: 'NS-123456',
      customerId: 'customer', productName: 'Tea', productId: 'tea', quantity: 1, unitPrice: 100,
      inventoryHold: true, expiresAt: '2099-01-01T00:00:00.000Z' },
  });
  assert.equal((await invoices.POST(post(sale({ reservation: { id: 'pickup', pickupCode: 'NS-654321' } })))).status, 409);
  const linked = sale({ customerName: 'Stale Walk-in', reservation: { id: 'pickup', pickupCode: 'NS-123456' } });
  const response = await invoices.POST(post(linked));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).invoice.customerName, 'Pickup Customer');
  assert.equal((await invoices.POST(post(linked))).status, 200);
  assert.equal((await invoices.POST(post({ ...linked, requestId: crypto.randomUUID() }))).status, 409);
  assert.equal(docs.get('reservations/pickup').status, 'COMPLETED');
  assert.deepEqual(inventory.balanceOf(docs.get('products/tea')), { onHand: 0, reserved: 0, stock: 0 });
});

test('refund caps, idempotent restock, original invoice preservation, and cash closing', async () => {
  const { docs, register, day, invoices, returns, registers } = fixture();
  const { invoice } = await (await invoices.POST(post(sale()))).json();
  const documentPath = `stores/shop/posInvoices/${invoice.id}`;
  const persisted = structuredClone(docs.get(documentPath));
  const ret = { requestId: crypto.randomUUID(), storeId: 'shop', invoiceId: invoice.id,
    reason: 'Returned sealed', lines: [{ productId: 'tea', quantity: 1, restock: true }] };
  const bad = await returns.POST(post({ ...ret, payments: [{ method: 'CASH', amountPaise: 11800 }] }));
  assert.equal(bad.status, 409);
  const valid = { ...ret, payments: invoice.payments };
  const first = await returns.POST(post(valid));
  assert.equal(first.status, 200, await first.text());
  assert.equal((await returns.POST(post(valid))).status, 200);
  assert.equal((await returns.POST(post({ ...valid, requestId: crypto.randomUUID() }))).status, 409);
  assert.deepEqual(docs.get(documentPath), persisted);
  assert.equal(docs.get('products/tea').stock, 3);
  assert.equal(docs.get(register).cashRefundsPaise, 5000);
  const closed = await registers.POST(post({ action: 'CLOSE', day, storeId: 'shop', countedCashPaise: 990 }));
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).register.variancePaise, -10);
  assert.equal((await invoices.POST(post(sale()))).status, 409);
});
