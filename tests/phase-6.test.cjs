const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture, post, pos } = require('./helpers/merchant-firestore.cjs');

test('branch accounting balances historical sales and purchase movements and records expenses once', async () => {
  const day = pos.businessDay(new Date());
  const at = new Date().toISOString();
  const totals = { ...pos.zeroTotals(), taxablePaise: 10000, cgstPaise: 900, sgstPaise: 900, totalPaise: 11800 };
  const { accounting } = fixture({
    'stores/shop/posInvoices/sale': { kind: 'SALE', day, number: 'SALE', totals, payments: [{ method: 'CREDIT', amountPaise: 11800 }] },
    'stores/shop/posInvoices/quote': { kind: 'QUOTATION', day, number: 'QUOTE', totals, payments: [] },
    'stores/shop/posInvoices/old': { kind: 'SALE', day: '2020-01-01', number: 'OLD', totals, payments: [{ method: 'CASH', amountPaise: 11800 }] },
    'stores/shop/posInvoices/old/creditNotes/refund': { day, number: 'REFUND', totals, payments: [{ method: 'CASH', amountPaise: 11800 }] },
    'stores/shop/purchaseOrders/purchase': { at },
    'stores/shop/purchaseOrders/purchase/supplierInvoices/bill': { date: day, reference: 'BILL', totals },
    'stores/shop/purchaseOrders/purchase/entries/return': { kind: 'SUPPLIER_RETURN', at, amountPaise: -11800, totals },
    'stores/shop/purchaseOrders/purchase/entries/payment': { kind: 'SUPPLIER_PAYMENT', at, amountPaise: -1000, paymentMethod: 'CASH' },
    'stores/shop/purchaseOrders/purchase/entries/legacy': { kind: 'SUPPLIER_RETURN', at, amountPaise: -200 },
  });
  const url = `http://localhost/api?storeId=shop&from=${day}&to=${day}`;
  const get = (actor) => accounting.GET(new Request(url, { headers: { 'x-actor': actor } }));
  const expense = { storeId: 'shop', requestId: crypto.randomUUID(), day, account: '5100', amount: 12345, method: 'BANK', reference: 'Rent' };
  assert.equal((await get('other')).status, 403);
  assert.equal((await accounting.POST(post(expense, 'other'))).status, 403);
  assert.equal((await accounting.POST(post(expense))).status, 200);
  assert.equal((await accounting.POST(post(expense))).status, 200);
  assert.equal((await accounting.POST(post({ ...expense, amount: 12000 }))).status, 409);
  const response = await get('owner');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.journal.length, 7);
  assert.equal(result.journal.filter(({ kind }) => kind === 'Expense').length, 1);
  for (const entry of result.journal) {
    assert.equal(entry.lines.reduce((total, line) => total + line.debit - line.credit, 0), 0);
  }
  assert.deepEqual(result.gst.sales, { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
  assert.deepEqual(result.gst.purchases, result.gst.sales);
  assert.equal(result.trial.find(({ account }) => account === '4900').credit, 200);
  assert.equal(result.trial.find(({ account }) => account === '5100').debit, 12345);
});
