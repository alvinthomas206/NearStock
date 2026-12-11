const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { fixture, post, inventory } = require('./helpers/merchant-firestore.cjs');

test('offline allocations isolate stock and SQLite invoices survive restart and sync exactly once', async () => {
  const { openTerminal } = await import('../scripts/offline-terminal-store.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'nearstock-terminal-'));
  const file = join(dir, 'terminal.sqlite');
  const { offline, docs, day, register, registers } = fixture();
  const stage = { action: 'ALLOCATE', batchId: crypto.randomUUID(), storeId: 'shop', items: [{ productId: 'tea', quantity: 2 }] };
  let terminal = openTerminal(file);
  try {
    assert.equal((await offline.POST(post(stage, 'other'))).status, 403);
    terminal.prepareAllocation(stage);
    const allocation = await offline.POST(post(stage));
    assert.equal(allocation.status, 200);
    const { batch } = await allocation.json();
    terminal.acceptAllocation(batch);
    assert.equal((await offline.POST(post(stage))).status, 200);
    assert.deepEqual(inventory.balanceOf(docs.get('products/tea')), { onHand: 3, reserved: 2, stock: 1 });
    const second = { ...stage, batchId: crypto.randomUUID() };
    assert.equal((await offline.POST(post(second))).status, 409);
    assert.equal((await offline.POST(post({ action: 'ABANDON', storeId: 'shop', batchId: second.batchId }))).status, 200);
    assert.equal((await offline.POST(post(second))).status, 409);
    assert.equal((await offline.POST(post({ action: 'ABANDON', storeId: 'shop', batchId: stage.batchId }))).status, 409);
    second.batchId = crypto.randomUUID();
    second.items = [{ productId: 'tea', quantity: 1 }];
    const secondResult = await offline.POST(post(second));
    assert.equal(secondResult.status, 200);
    assert.notEqual((await secondResult.json()).batch.numberPrefix, batch.numberPrefix);
    assert.equal((await registers.POST(post({ action: 'CLOSE', day, storeId: 'shop', countedCashPaise: 1000 }))).status, 409);
    assert.throws(() => terminal.sell({ items: [{ productId: 'tea', quantity: 3 }], method: 'CASH' }), /allocated/);
    const receipt = terminal.sell({ items: [{ productId: 'tea', quantity: 1 }], method: 'CASH', customerName: 'Test Customer' });
    terminal.close();
    terminal = openTerminal(file);
    assert.throws(() => terminal.beginRelease(), /Sync every invoice/);
    const [row] = terminal.pending(batch.batchId);
    assert.equal(row.receipt.number, receipt.number);
    assert.equal((await offline.POST(post({ ...row.payload, sequence: 2 }))).status, 409);
    assert.equal((await offline.POST(post({ ...row.payload, payments: [{ method: 'CASH', amountPaise: 1 }] }))).status, 409);
    const synchronized = await offline.POST(post(row.payload));
    assert.equal(synchronized.status, 200);
    const confirmation = await synchronized.json();
    assert.deepEqual(confirmation.invoice, receipt);
    assert.equal((await offline.POST(post(row.payload))).status, 200);
    assert.equal((await offline.POST(post({ ...row.payload, customerName: 'Changed' }))).status, 409);
    terminal.acknowledge(row, confirmation.invoice);
    assert.equal(terminal.pending(batch.batchId).length, 0);
    assert.equal(docs.get(register).cashSalesPaise, receipt.totals.totalPaise);
    const release = terminal.beginRelease();
    assert.throws(() => terminal.sell({ items: stage.items, method: 'CASH' }), /active allocation/);
    assert.equal((await offline.POST(post(release))).status, 200);
    assert.equal((await offline.POST(post(release))).status, 200);
    terminal.finishRelease(batch.batchId);
    assert.equal((await offline.POST(post({ action: 'RELEASE', batchId: second.batchId, storeId: 'shop', lastSequence: 0 }))).status, 200);
    assert.deepEqual(inventory.balanceOf(docs.get('products/tea')), { onHand: 2, reserved: 0, stock: 2 });
    assert.equal((await registers.POST(post({ action: 'CLOSE', day, storeId: 'shop',
      countedCashPaise: 1000 + receipt.totals.totalPaise }))).status, 200);
    assert.equal((await offline.POST(post(row.payload))).status, 200);
  } finally {
    terminal.close();
    await rm(dir, { recursive: true, force: true });
  }
});
