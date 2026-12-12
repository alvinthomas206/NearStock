import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { access, failure, identifier, payment, verifyBranch } from '@/lib/firebase/pos-server';
import { writeStockMovement } from '@/lib/firebase/inventory-server';
import { balanceOf, moveStock } from '@/lib/inventory';
import { businessDay, PosError, priceInvoice, tenderTotals, type Invoice, type PricingLine, type Register } from '@/lib/pos';
import type { Product } from '@/lib/types';

const quantity = z.number().int().min(1).max(1000);
const products = z.array(z.object({ productId: identifier, quantity })).min(1).max(40)
  .refine((items) => new Set(items.map((item) => item.productId)).size === items.length);
const common = { storeId: identifier, batchId: z.string().uuid() };
const command = z.discriminatedUnion('action', [
  z.object({ ...common, action: z.literal('ALLOCATE'), items: products }),
  z.object({ ...common, action: z.literal('SYNC'), items: products,
    sequence: z.number().int().min(1).max(9999), issuedAt: z.string().datetime(),
    customerName: z.string().trim().max(160).default(''), payments: z.array(payment).max(8),
  }),
  z.object({ ...common, action: z.literal('ABANDON') }),
  z.object({ ...common, action: z.literal('RELEASE'), lastSequence: z.number().int().min(0).max(9999) }),
]);

type AllocationLine = PricingLine & { remaining: number };
type Batch = {
  batchId: string; numberPrefix: string; storeId: string; storeName: string; storeAddress: string;
  gstin: string; day: string; openedAt: string; state: 'OPEN' | 'RELEASED';
  lines: AllocationLine[]; lastSequence: number; fingerprint: string;
};

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const storeId = new URL(request.url).searchParams.get('storeId');
    if (!storeId) {
      const review = await db.collection('merchantReviews').doc(uid).get();
      if (review.get('status') !== 'APPROVED') throw new PosError('Approved merchant access is required.', 403);
      const stores = await db.collection('stores').where('ownerId', '==', uid).get();
      return NextResponse.json({ branches: stores.docs
        .filter((row) => row.get('status') === 'APPROVED' && row.get('locationType') !== 'WAREHOUSE')
        .map((row) => ({ id: row.id, name: row.get('name') })) });
    }
    const parsed = identifier.safeParse(storeId);
    if (!parsed.success) throw new PosError('Select a valid branch.');
    await verifyBranch(db, uid, parsed.data);
    const products = await db.collection('products').where('storeId', '==', parsed.data).get();
    return NextResponse.json({ products: products.docs.flatMap((row) => {
      const item = row.data() as Product;
      const { stock } = balanceOf(item);
      return item.isActive && stock > 0 ? [{ id: row.id, name: item.name, variant: item.variant || '',
        sku: item.sku || '', barcode: item.barcode || '', available: stock }] : [];
    }) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const parsed = command.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new PosError('Check the offline terminal request.');
    const data = parsed.data;
    const now = new Date();
    const at = now.toISOString();
    const result = await db.runTransaction(async (tx) => {
      const branch = await verifyBranch(db, uid, data.storeId, tx);
      const batchRef = branch.ref.collection('offlineBatches').doc(data.batchId);
      const abandonedRef = branch.ref.collection('offlineAbandoned').doc(data.batchId);
      const [batchSnapshot, abandoned] = await Promise.all([tx.get(batchRef), tx.get(abandonedRef)]);
      const batch = batchSnapshot.data() as Batch | undefined;
      if (data.action === 'ABANDON') {
        if (batch) throw new PosError('Stock was already allocated. Retry the original allocation command to recover it.', 409);
        if (!abandoned.exists) tx.create(abandonedRef, { abandonedAt: at, abandonedBy: uid });
        return { abandoned: true };
      }
      if (abandoned.exists) throw new PosError('This allocation request was abandoned.', 409);
      const fingerprint = JSON.stringify(data);
      const day = batch?.day ?? businessDay(now);
      const registerRef = branch.ref.collection('posRegisters').doc(day);
      const register = (await tx.get(registerRef)).data() as (Register & { offlineBatches?: number }) | undefined;
      const stockEvent = { actorUid: uid, at, sourceId: data.batchId };

      if (data.action === 'ALLOCATE') {
        if (batch) {
          if (batch.fingerprint !== fingerprint) throw new PosError('This allocation ID is already in use.', 409);
          return { batch };
        }
        const config = await merchantSettings(db, uid, tx);
        enforceModules(config, 'offline');
        if (register?.status !== 'OPEN') throw new PosError('Open today’s register before allocating offline stock.', 409);
        const counterRef = db.collection('businesses').doc(uid).collection('posSequences').doc('offline-terminal-batches');
        const counter = Number((await tx.get(counterRef)).get('last') ?? 0) + 1;
        if (!Number.isSafeInteger(counter) || counter < 1 || counter > 999999999) {
          throw new PosError('The offline document sequence requires review.', 409);
        }
        const snapshots = await Promise.all(data.items.map(({ productId }) => tx.get(db.collection('products').doc(productId))));
        const gstin = config.enabled.gst ? String(branch.get('gstin') ?? '').trim().toUpperCase() : '';
        const lines = snapshots.map((snapshot, index): AllocationLine => {
          const product = snapshot.data() as Product | undefined;
          if (!product?.isActive || product.storeId !== data.storeId) throw new PosError('An item is unavailable at this branch.', 409);
          const units = data.items[index].quantity;
          const unitPricePaise = product.pricePaise ?? Math.round(product.price * 100);
          const gstRateBps = config.enabled.gst ? product.gstRateBps ?? 0 : 0;
          if (gstRateBps && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
            throw new PosError('Set a valid branch GSTIN before allocating taxable stock.', 409);
          }
          return { productId: snapshot.id, name: product.variant ? `${product.name} · ${product.variant}` : product.name,
            sku: product.sku ?? '', hsn: product.hsn ?? '', unit: product.unit || 'unit',
            quantity: units, remaining: units, unitPricePaise, itemDiscountPaise: 0, gstRateBps,
            taxInclusive: product.taxInclusive ?? false };
        });
        priceInvoice(lines, 0, 'LOCAL');
        for (const [index, snapshot] of snapshots.entries()) {
          const before = balanceOf(snapshot.data() as Product);
          writeStockMovement(tx, snapshot.ref, { ...stockEvent, id: `offline-allocate-${data.batchId}`, kind: 'OFFLINE_ALLOCATE' },
            before, moveStock(before, 0, lines[index].quantity));
        }
        const allocated: Batch = { batchId: data.batchId, storeId: data.storeId, storeName: branch.get('name'),
          storeAddress: branch.get('formattedAddress') ?? branch.get('address') ?? '', gstin,
          day, openedAt: at, state: 'OPEN', numberPrefix: `O${String(counter).padStart(9, '0')}`,
          lines, lastSequence: 0, fingerprint };
        tx.set(counterRef, { last: counter });
        tx.create(batchRef, allocated);
        tx.update(registerRef, { offlineBatches: (register.offlineBatches ?? 0) + 1 });
        return { batch: allocated };
      }

      if (!batch) throw new PosError('Offline stock allocation not found.', 404);
      const saleRef = data.action === 'SYNC' ? branch.ref.collection('posInvoices').doc(`offline-${data.batchId}-${data.sequence}`) : undefined;
      const previous = saleRef && await tx.get(saleRef);
      if (previous && previous.exists) {
        if (previous.get('fingerprint') !== fingerprint) throw new PosError('This offline invoice number is already used.', 409);
        const { fingerprint: stored, postedBy, ...invoice } = previous.data()!;
        return { invoice };
      }
      if (data.action === 'RELEASE' && batch.state === 'RELEASED' && batch.lastSequence === data.lastSequence) return { released: true };
      if (batch.state !== 'OPEN' || register?.status !== 'OPEN') throw new PosError('The offline batch or register is closed.', 409);

      if (data.action === 'RELEASE') {
        if (batch.lastSequence !== data.lastSequence) throw new PosError('Sync every issued invoice before releasing this allocation.', 409);
        const unused = batch.lines.filter((line) => line.remaining > 0);
        const snapshots = await Promise.all(unused.map(({ productId }) => tx.get(db.collection('products').doc(productId))));
        for (const [index, snapshot] of snapshots.entries()) {
          const product = snapshot.data() as Product | undefined;
          if (!product || product.storeId !== data.storeId) throw new PosError('An allocated product requires reconciliation.', 409);
          const before = balanceOf(product);
          writeStockMovement(tx, snapshot.ref, { ...stockEvent, id: `offline-release-${data.batchId}`, kind: 'OFFLINE_RELEASE' },
            before, moveStock(before, 0, -unused[index].remaining));
        }
        tx.update(batchRef, { state: 'RELEASED', releasedAt: at });
        tx.update(registerRef, { offlineBatches: (register.offlineBatches ?? 1) - 1 });
        return { released: true };
      }

      const issued = new Date(data.issuedAt);
      if (data.sequence !== batch.lastSequence + 1 || businessDay(issued) !== batch.day ||
        issued.getTime() < Date.parse(batch.openedAt) || issued.getTime() > now.getTime() + 120_000) {
        throw new PosError('Sync invoices in sequence using the allocation’s business date.', 409);
      }
      const snapshots = await Promise.all(data.items.map(({ productId }) => tx.get(db.collection('products').doc(productId))));
      const pricing = data.items.map(({ productId, quantity }): PricingLine => {
        const line = batch.lines.find((entry) => entry.productId === productId);
        if (!line || line.remaining < quantity) throw new PosError('The sale exceeds the terminal’s allocated stock.', 409);
        const { remaining, ...product } = line;
        return { ...product, quantity };
      });
      const amounts = priceInvoice(pricing, 0, 'LOCAL');
      const totals = tenderTotals(data.payments);
      if (totals.CREDIT || Object.values(totals).reduce((sum, amount) => sum + amount, 0) !== amounts.totals.totalPaise) {
        throw new PosError('Offline payments must cover the invoice total. Credit requires an online sale.', 409);
      }
      const invoice: Invoice = {
        id: saleRef!.id, number: `${batch.numberPrefix}-${String(data.sequence).padStart(4, '0')}`, kind: 'SALE',
        storeId: batch.storeId, storeName: batch.storeName, storeAddress: batch.storeAddress, gstin: batch.gstin,
        createdAt: issued.toISOString(), day: batch.day, taxMode: 'LOCAL', supplyState: '',
        customerName: data.customerName, customerGstin: '', payments: data.payments, ...amounts,
      };
      for (const [index, snapshot] of snapshots.entries()) {
        const product = snapshot.data() as Product | undefined;
        if (!product || product.storeId !== data.storeId) throw new PosError('An allocated product requires reconciliation.', 409);
        const before = balanceOf(product);
        const units = pricing[index].quantity;
        writeStockMovement(tx, snapshot.ref, { ...stockEvent, id: `sale-${invoice.id}`, kind: 'OFFLINE_SALE', sourceId: invoice.id },
          before, moveStock(before, -units, -units));
      }
      tx.create(saleRef!, { ...invoice, fingerprint, postedBy: uid });
      tx.update(batchRef, { lastSequence: data.sequence, lines: batch.lines.map((line) => ({
        ...line, remaining: line.remaining - (pricing.find((item) => item.productId === line.productId)?.quantity ?? 0),
      })) });
      tx.update(registerRef, {
        cashSalesPaise: register.cashSalesPaise + totals.CASH,
        totalsByTender: Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, register.totalsByTender[key as keyof typeof totals] + value])),
      });
      return { invoice };
    });
    return NextResponse.json(result);
  } catch (error) { return failure(error); }
}
