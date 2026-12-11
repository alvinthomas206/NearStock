import { DatabaseSync } from 'node:sqlite';
import { businessDay, priceInvoice, tenderTotals } from '../lib/pos.ts';

export function openTerminal(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS allocation (id TEXT PRIMARY KEY, request TEXT NOT NULL, batch TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS invoice (
      batch_id TEXT NOT NULL, sequence INTEGER NOT NULL, payload TEXT NOT NULL,
      receipt TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (batch_id, sequence)
    );
  `);
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = action();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const active = () => db.prepare("SELECT * FROM allocation WHERE state != 'RELEASED'").get();
  function prepareAllocation(request) {
    return transaction(() => {
      const existing = active();
      if (existing) {
        const saved = JSON.parse(existing.request);
        if (existing.state === 'PENDING' && saved.storeId === request.storeId &&
          JSON.stringify(saved.items) === JSON.stringify(request.items)) return saved;
        throw new Error('Finish the existing terminal allocation first.');
      }
      db.prepare("INSERT INTO allocation VALUES (?, ?, NULL, 'PENDING')").run(request.batchId, JSON.stringify(request));
      return request;
    });
  }
  function acceptAllocation(batch) {
    if (batch.state !== 'OPEN' || batch.lastSequence !== 0) throw new Error('The server allocation requires reconciliation.');
    db.prepare("UPDATE allocation SET batch = ?, state = 'OPEN' WHERE id = ? AND state = 'PENDING'")
      .run(JSON.stringify(batch), batch.batchId);
  }
  function state() {
    const row = active();
    if (!row) throw new Error('No current terminal allocation.');
    return { ...row, request: JSON.parse(row.request), batch: row.batch ? JSON.parse(row.batch) : null };
  }
  function sell({ items, method, customerName = '' }, now = new Date()) {
    return transaction(() => {
      const { batch, state: status } = state();
      if (status !== 'OPEN' || businessDay(now) !== batch.day || now.getTime() < Date.parse(batch.openedAt)) {
        throw new Error('An active allocation and the correct business date are required.');
      }
      if (!Array.isArray(items) || !items.length || items.length > 40 ||
        new Set(items.map((item) => item.productId)).size !== items.length ||
        !['CASH', 'CARD', 'UPI'].includes(method) || customerName.length > 160) throw new Error('Check sale items and payment method.');
      const sequence = batch.lastSequence + 1;
      if (sequence > 9999) throw new Error('This allocation has used all its invoice numbers.');
      const pricing = items.map(({ productId, quantity }) => {
        const line = batch.lines.find((entry) => entry.productId === productId);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000 || !line || line.remaining < quantity) {
          throw new Error('A line exceeds the allocated stock.');
        }
        const { remaining, ...product } = line;
        line.remaining -= quantity;
        return { ...product, quantity };
      });
      const amounts = priceInvoice(pricing, 0, 'LOCAL');
      const amountPaise = amounts.totals.totalPaise;
      if (amountPaise > 10_000_000_000) throw new Error('The invoice exceeds the supported payment amount.');
      const payments = amountPaise ? [{ method, amountPaise }] : [];
      const issuedAt = now.toISOString();
      const payload = { action: 'SYNC', batchId: batch.batchId, storeId: batch.storeId,
        sequence, issuedAt, items, customerName: customerName.trim(), payments };
      const receipt = {
        id: `offline-${batch.batchId}-${sequence}`,
        number: `${batch.numberPrefix}-${String(sequence).padStart(4, '0')}`, kind: 'SALE',
        storeId: batch.storeId, storeName: batch.storeName, storeAddress: batch.storeAddress, gstin: batch.gstin,
        createdAt: issuedAt, day: batch.day, taxMode: 'LOCAL', supplyState: '', customerName: payload.customerName,
        customerGstin: '', payments, ...amounts,
      };
      batch.lastSequence = sequence;
      db.prepare('INSERT INTO invoice (batch_id, sequence, payload, receipt) VALUES (?, ?, ?, ?)')
        .run(batch.batchId, sequence, JSON.stringify(payload), JSON.stringify(receipt));
      db.prepare('UPDATE allocation SET batch = ? WHERE id = ?').run(JSON.stringify(batch), batch.batchId);
      return receipt;
    });
  }
  function pending(batchId) {
    return db.prepare('SELECT * FROM invoice WHERE batch_id = ? AND synced = 0 ORDER BY sequence').all(batchId)
      .map((row) => ({ ...row, payload: JSON.parse(row.payload), receipt: JSON.parse(row.receipt) }));
  }
  function acknowledge(row, confirmed) {
    const expected = row.receipt;
    if (confirmed.id !== expected.id || confirmed.number !== expected.number ||
      confirmed.totals.totalPaise !== expected.totals.totalPaise ||
      JSON.stringify(tenderTotals(confirmed.payments)) !== JSON.stringify(tenderTotals(expected.payments))) {
      throw new Error('The server invoice differs from the local receipt. Reconcile it before proceeding.');
    }
    db.prepare('UPDATE invoice SET synced = 1 WHERE batch_id = ? AND sequence = ?').run(row.batch_id, row.sequence);
  }
  function beginRelease() {
    return transaction(() => {
      const current = state();
      if (!current.batch || pending(current.id).length) throw new Error('Sync every invoice before releasing the allocation.');
      db.prepare("UPDATE allocation SET state = 'RELEASING' WHERE id = ?").run(current.id);
      return { action: 'RELEASE', storeId: current.batch.storeId, batchId: current.id, lastSequence: current.batch.lastSequence };
    });
  }
  function abandonPending(id) {
    db.prepare("UPDATE allocation SET state = 'RELEASED' WHERE id = ? AND state = 'PENDING'").run(id);
  }
  function finishRelease(id) {
    db.prepare("UPDATE allocation SET state = 'RELEASED' WHERE id = ? AND state = 'RELEASING'").run(id);
  }
  return { prepareAllocation, acceptAllocation, state, sell, pending, acknowledge, beginRelease, finishRelease, abandonPending,
    receipts: () => db.prepare('SELECT receipt, synced FROM invoice ORDER BY rowid DESC').all()
      .map((row) => ({ ...JSON.parse(row.receipt), synced: Boolean(row.synced) })),
    close: () => db.close() };
}
