import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { access, failure, identifier, paise, verifyBranch } from '@/lib/firebase/pos-server';
import { writeStockMovement } from '@/lib/firebase/inventory-server';
import { balanceOf, moveStock } from '@/lib/inventory';
import { addAmounts, priceInvoice, PosError, returnAmounts } from '@/lib/pos';
import type { GoodsReceipt, LedgerEntry, Party, PurchaseEntry, PurchaseLine, PurchaseOrder, SupplierBill } from '@/lib/trade';
import type { Product } from '@/lib/types';

const quantity = z.number().int().min(1).max(10000);
const movement = z.object({ productId: identifier, quantity });
const note = z.string().trim().max(300).default('');
const identity = { storeId: identifier, requestId: z.string().uuid() };
const commands = z.discriminatedUnion('action', [
  z.object({ ...identity, action: z.literal('ORDER'), supplierId: identifier, note, taxMode: z.enum(['LOCAL', 'INTERSTATE']),
    lines: z.array(movement.extend({ unitCostPaise: paise, gstRateBps: z.number().int().min(0).max(10000) })).min(1).max(40) }),
  z.object({ ...identity, action: z.literal('RECEIVE'), orderId: identifier, note, lines: z.array(movement).min(1).max(40) }),
  z.object({ ...identity, action: z.literal('INVOICE'), orderId: identifier, receiptId: identifier,
    reference: z.string().trim().min(1).max(150), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ ...identity, action: z.literal('PAY'), orderId: identifier, invoiceId: identifier, amountPaise: paise.min(1),
    method: z.enum(['CASH', 'UPI', 'CARD', 'BANK']), reference: note }),
  z.object({ ...identity, action: z.literal('RETURN'), orderId: identifier, invoiceId: identifier, note: note.pipe(z.string().min(3)),
    lines: z.array(movement).min(1).max(40) }),
]);

function price(lines: PurchaseLine[], taxMode: PurchaseOrder['taxMode']) {
  return priceInvoice(lines.map((item) => ({
    ...item, unitPricePaise: item.unitCostPaise, itemDiscountPaise: 0, taxInclusive: false,
  })), 0, taxMode);
}

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const query = new URL(request.url).searchParams;
    const branchId = identifier.safeParse(query.get('storeId'));
    if (!branchId.success) throw new PosError('Select a branch.');
    const branch = await verifyBranch(db, uid, branchId.data, undefined, true);
    const orders = branch.ref.collection('purchaseOrders');
    const selected = query.get('id');
    if (selected === null) {
      const recent = await orders.orderBy('at', 'desc').limit(100).get();
      return NextResponse.json({ orders: recent.docs.map((row) => row.data()) });
    }
    const id = identifier.safeParse(selected);
    if (!id.success) throw new PosError('Invalid purchase ID.');
    const order = await orders.doc(id.data).get();
    if (!order.exists) throw new PosError('Purchase order not found.', 404);
    const [receipts, invoices, entries] = await Promise.all([
      order.ref.collection('receipts').orderBy('at', 'desc').get(),
      order.ref.collection('supplierInvoices').orderBy('at', 'desc').get(),
      order.ref.collection('entries').orderBy('at', 'desc').get(),
    ]);
    return NextResponse.json({ order: order.data(), receipts: receipts.docs.map((row) => row.data()),
      invoices: invoices.docs.map((row) => row.data()), entries: entries.docs.map((row) => row.data()) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const validated = commands.safeParse(await request.json().catch(() => null));
    if (!validated.success) throw new PosError('Check the supplier, quantities, reference, and amounts.');
    const data = validated.data;
    if ('lines' in data && new Set(data.lines.map((line) => line.productId)).size !== data.lines.length) {
      throw new PosError('Enter one line per product.');
    }
    const at = new Date().toISOString();
    const fingerprint = JSON.stringify(data);
    const result = await db.runTransaction(async (tx) => {
      const branch = await verifyBranch(db, uid, data.storeId, tx, true);
      const ref = branch.ref.collection('purchaseOrders').doc(data.action === 'ORDER' ? data.requestId : data.orderId);
      const event = branch.ref.collection('purchaseCommands').doc(data.requestId);
      const [orderSnap, existing] = await Promise.all([tx.get(ref), tx.get(event)]);
      if (existing.exists) {
        if (existing.get('fingerprint') !== fingerprint) throw new PosError('Purchase request ID was already used.', 409);
        return existing.get('result');
      }
      const configuration = await merchantSettings(db, uid, tx);
      const moduleByAction = { ORDER: 'purchases', RECEIVE: 'grn', INVOICE: 'purchaseRegister',
        PAY: 'purchaseRegister', RETURN: 'purchaseReturns' } as const;
      enforceModules(configuration, moduleByAction[data.action]);
      const order = orderSnap.data() as PurchaseOrder | undefined;
      if (data.action !== 'ORDER' && !order) throw new PosError('Purchase order not found.', 404);
      const business = db.collection('businesses').doc(uid);
      const supplierRef = business.collection('suppliers').doc(data.action === 'ORDER' ? data.supplierId : order!.supplierId);
      const supplier = (await tx.get(supplierRef)).data() as Party | undefined;
      if (!supplier || (data.action === 'ORDER' && !supplier.active)) throw new PosError('Supplier unavailable.', 404);

      const finish = (record: Record<string, unknown>) => {
        tx.create(event, { fingerprint, result: record, at, actorUid: uid });
        return record;
      };
      if (data.action === 'ORDER') {
        const products = await Promise.all(data.lines.map((item) => tx.get(db.collection('products').doc(item.productId))));
        const lines = data.lines.map((item, index): PurchaseLine => {
          const product = products[index].data() as Product | undefined;
          if (!product || product.storeId !== branch.id || !product.isActive) throw new PosError('A product is unavailable in this branch.', 409);
          return { ...item, name: product.name, sku: product.sku ?? '', unit: product.unit || 'unit', hsn: product.hsn ?? '' };
        });
        const record: PurchaseOrder = { id: ref.id, storeId: branch.id, supplierId: supplier.id, supplierName: supplier.name,
          supplierGstin: supplier.gstin, at, note: data.note, status: 'OPEN', taxMode: data.taxMode,
          lines, received: {}, totals: price(lines, data.taxMode).totals };
        tx.create(ref, record);
        return finish({ orderId: ref.id });
      }
      const current = order!;
      if (data.action === 'RECEIVE') {
        const received = { ...current.received };
        const products = await Promise.all(data.lines.map((item) => tx.get(db.collection('products').doc(item.productId))));
        const lines = data.lines.map((item) => {
          const ordered = current.lines.find((row) => row.productId === item.productId);
          if (!ordered || (received[item.productId] ?? 0) + item.quantity > ordered.quantity) {
            throw new PosError('Receiving exceeds the remaining order quantity.', 409);
          }
          received[item.productId] = (received[item.productId] ?? 0) + item.quantity;
          return { ...ordered, quantity: item.quantity };
        });
        const changes = products.map((snapshot, index) => {
          const product = snapshot.data() as Product | undefined;
          if (!product || product.storeId !== branch.id) throw new PosError('Product cannot be received at this branch.', 409);
          const before = balanceOf(product);
          return { ref: snapshot.ref, before, after: moveStock(before, lines[index].quantity) };
        });
        const receipt = ref.collection('receipts').doc(data.requestId);
        const record: GoodsReceipt = { id: receipt.id, at, note: data.note, ...price(lines, current.taxMode) };
        tx.create(receipt, record);
        tx.update(ref, { received, status: current.lines.every((line) => received[line.productId] === line.quantity) ? 'RECEIVED' : 'PARTIAL' });
        for (const change of changes) writeStockMovement(tx, change.ref, {
          id: 'purchase-' + receipt.id, actorUid: uid, sourceId: receipt.id, kind: 'PURCHASE_RECEIPT', at,
        }, change.before, change.after);
        return finish({ orderId: ref.id, receiptId: receipt.id });
      }

      if (data.action === 'INVOICE') {
        const receiptRef = ref.collection('receipts').doc(data.receiptId);
        const key = createHash('sha256').update(supplier.id + '\n' + data.reference.toLowerCase()).digest('hex');
        const unique = business.collection('supplierInvoiceRefs').doc(key);
        const [snapshot, registered] = await Promise.all([tx.get(receiptRef), tx.get(unique)]);
        const receipt = snapshot.data() as GoodsReceipt | undefined;
        if (!receipt) throw new PosError('Receive goods before posting the invoice.', 409);
        if (receipt.invoiceId || registered.exists) throw new PosError('Receipt or supplier invoice reference was already billed.', 409);
        const date = new Date(data.date + 'T00:00:00Z');
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== data.date) throw new PosError('Enter a valid invoice date.');
        const invoice = ref.collection('supplierInvoices').doc(data.requestId);
        const amountPaise = receipt.totals.totalPaise;
        const record: SupplierBill = { id: invoice.id, receiptId: receipt.id, reference: data.reference,
          date: data.date, at, totals: receipt.totals, balancePaise: amountPaise, paidPaise: 0, returned: {} };
        const line: LedgerEntry = { id: invoice.id, at, kind: 'SUPPLIER_INVOICE', sourceId: ref.id,
          amountPaise, reference: data.reference, storeId: branch.id };
        tx.create(invoice, record);
        tx.create(unique, { orderId: ref.id, invoiceId: invoice.id, storeId: branch.id });
        tx.update(receiptRef, { invoiceId: invoice.id });
        tx.update(supplierRef, { balancePaise: supplier.balancePaise + amountPaise });
        tx.create(supplierRef.collection('ledger').doc(invoice.id), line);
        return finish({ orderId: ref.id, invoiceId: invoice.id });
      }

      const invoiceRef = ref.collection('supplierInvoices').doc(data.invoiceId);
      const invoice = (await tx.get(invoiceRef)).data() as SupplierBill | undefined;
      if (!invoice) throw new PosError('Supplier invoice not found.', 404);
      let amountPaise: number;
      let update: Partial<SupplierBill>;
      let entry: PurchaseEntry;
      if (data.action === 'PAY') {
        if (data.amountPaise > invoice.balancePaise) throw new PosError('Payment exceeds the invoice’s outstanding balance.', 409);
        amountPaise = data.amountPaise;
        update = { paidPaise: invoice.paidPaise + amountPaise };
        entry = { id: data.requestId, at, sourceId: ref.id, storeId: branch.id, invoiceId: invoice.id,
          kind: 'SUPPLIER_PAYMENT', paymentMethod: data.method, amountPaise: -amountPaise, reference: [data.method, data.reference].filter(Boolean).join(' · ') };
      } else {
        const [receiptSnap, ...products] = await Promise.all([
          tx.get(ref.collection('receipts').doc(invoice.receiptId)),
          ...data.lines.map((item) => tx.get(db.collection('products').doc(item.productId))),
        ]);
        const receipt = receiptSnap.data() as GoodsReceipt | undefined;
        if (!receipt) throw new PosError('The invoice is missing its goods receipt.', 409);
        const returned = { ...invoice.returned };
        const allocations = data.lines.map((item) => {
          const line = receipt.lines.find((entry) => entry.productId === item.productId);
          if (!line) throw new PosError('Returned product is missing from the receipt.');
          const previous = returned[item.productId] ?? 0;
          const allocation = returnAmounts(line, previous, item.quantity);
          returned[item.productId] = previous + item.quantity;
          return allocation;
        });
        const changes = products.map((snapshot, index) => {
          const product = snapshot.data() as Product | undefined;
          if (!product || product.storeId !== branch.id) throw new PosError('Product cannot be returned from this branch.', 409);
          const before = balanceOf(product);
          return { ref: snapshot.ref, before, after: moveStock(before, -data.lines[index].quantity) };
        });
        const totals = addAmounts(allocations);
        amountPaise = totals.totalPaise;
        update = { returned };
        entry = { id: data.requestId, at, sourceId: ref.id, storeId: branch.id, invoiceId: invoice.id,
          kind: 'SUPPLIER_RETURN', amountPaise: -amountPaise, reference: data.note, lines: data.lines, totals };
        for (const change of changes) writeStockMovement(tx, change.ref, {
          id: 'supplier-return-' + data.requestId, actorUid: uid, sourceId: data.requestId, kind: 'PURCHASE_RETURN', at,
        }, change.before, change.after);
      }
      tx.update(invoiceRef, { ...update, balancePaise: invoice.balancePaise - amountPaise });
      tx.update(supplierRef, { balancePaise: supplier.balancePaise - amountPaise });
      tx.create(ref.collection('entries').doc(entry.id), entry);
      tx.create(supplierRef.collection('ledger').doc(entry.id), entry);
      return finish({ orderId: ref.id, entryId: entry.id });
    });
    return NextResponse.json(result);
  } catch (error) { return failure(error); }
}
