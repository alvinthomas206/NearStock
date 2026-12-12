import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { reservationName } from '../../../../lib/reservation-name';
import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { access, failure, identifier, nextNumber, paise, payment, prefix, verifyBranch } from '@/lib/firebase/pos-server';
import { writeStockMovement } from '@/lib/firebase/inventory-server';
import { balanceOf, moveStock } from '@/lib/inventory';
import { businessDay, PosError, priceInvoice, tenderTotals, type Invoice, type PricingLine, type Register } from '@/lib/pos';
import type { Product, Reservation } from '@/lib/types';

const create = z.object({
  requestId: z.string().uuid(), storeId: identifier,
  kind: z.enum(['SALE', 'QUOTATION', 'PROFORMA']).default('SALE'),
  lines: z.array(z.object({
    productId: identifier, quantity: z.number().int().min(1).max(1000),
    discountPaise: paise.default(0),
  })).min(1).max(40),
  billDiscountPaise: paise.default(0),
  taxMode: z.enum(['LOCAL', 'INTERSTATE']).default('LOCAL'),
  supplyState: z.string().trim().max(80).default(''),
  customerId: identifier.optional(),
  connectCheckoutId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  customerName: z.string().trim().max(160).default(''),
  customerGstin: z.union([z.literal(''), z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/)]).default(''),
  payments: z.array(payment).max(8).default([]),
  reservation: z.object({ id: identifier, pickupCode: z.string().trim().toUpperCase().regex(/^NS-[0-9]{4,6}$/) }).optional(),
});

type HeldReservation = Reservation & { inventoryHold?: boolean; stockDebited?: boolean; stockRequestId?: string };

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const args = new URL(request.url).searchParams;
    const storeId = identifier.safeParse(args.get('storeId'));
    if (!storeId.success) throw new PosError('Select a branch.');
    const branch = await verifyBranch(db, uid, storeId.data);
    const collection = branch.ref.collection('posInvoices');
    const invoiceId = args.get('invoiceId');
    if (invoiceId !== null) {
      const id = identifier.safeParse(invoiceId);
      if (!id.success) throw new PosError('Invalid document ID.');
      const invoice = await collection.doc(id.data).get();
      if (!invoice.exists) throw new PosError('Document not found.', 404);
      const returns = await invoice.ref.collection('creditNotes').orderBy('createdAt', 'desc').get();
      const { fingerprint, ...publicInvoice } = invoice.data()!;
      return NextResponse.json({ invoice: publicInvoice, creditNotes: returns.docs.map((note) => {
        const { fingerprint, ...creditNote } = note.data();
        return creditNote;
      }) });
    }
    const after = args.get('after');
    let query = collection.orderBy('createdAt', 'desc').limit(51);
    if (after !== null) {
      const cursor = identifier.safeParse(after);
      if (!cursor.success) throw new PosError('Invalid history cursor.');
      const last = await collection.doc(cursor.data).get();
      if (!last.exists) throw new PosError('History cursor unavailable.', 404);
      query = query.startAfter(last);
    }
    const invoices = await query.get();
    const page = invoices.docs.slice(0, 50);
    return NextResponse.json({ next: invoices.docs.length > 50 ? page[49].id : null, invoices: page.map((doc) => {
      const { id, number, kind, customerName, createdAt, totals } = doc.data() as Invoice;
      return { id, number, kind, customerName, createdAt, totals };
    }) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const validated = create.safeParse(await request.json().catch(() => null));
    if (!validated.success) throw new PosError('Check the invoice lines, customer details, or payment amounts.');
    const data = validated.data;
    if (new Set(data.lines.map((line) => line.productId)).size !== data.lines.length) {
      throw new PosError('Combine repeated products into one line.');
    }
    const posted = data.kind === 'SALE';
    if (data.connectCheckoutId && (!posted || data.reservation || !data.customerId)) throw new PosError('Customer Connect requires a counter sale with its approved customer.');
    if (!posted && (data.payments.length || data.reservation)) throw new PosError('Quotes and proforma documents do not post payments or reservations.');
    if (data.taxMode === 'INTERSTATE' && !data.supplyState) throw new PosError('Enter a place of supply for interstate billing.');
    const fingerprint = JSON.stringify(data);
    const now = new Date();
    const at = now.toISOString();
    const day = businessDay(now);

    const invoice = await db.runTransaction(async (tx) => {
      const branch = await verifyBranch(db, uid, data.storeId, tx);
      const ref = branch.ref.collection('posInvoices').doc(data.requestId);
      const previous = await tx.get(ref);
      if (previous.exists) {
        if (previous.get('fingerprint') !== fingerprint) throw new PosError('This invoice request ID has already been used.', 409);
        const { fingerprint: storedFingerprint, ...same } = previous.data()!;
        return same as Invoice;
      }
      const config = await merchantSettings(db, uid, tx);
      enforceModules(config, 'pos', ...(posted ? [] : ['quotes'] as const));
      if (data.customerId) enforceModules(config, 'customers');
      if (data.connectCheckoutId) enforceModules(config, 'connect');
      if (new Set(data.payments.map((item) => item.method)).size > 1) enforceModules(config, 'split');
      for (const item of data.payments) enforceModules(config, {
        CASH: 'cash', UPI: 'upi', CARD: 'card', CREDIT: 'credit',
      }[item.method] as 'cash' | 'upi' | 'card' | 'credit');
      if (!config.enabled.gst && (data.taxMode === 'INTERSTATE' || data.customerGstin)) enforceModules(config, 'gst');
      const customerRef = data.customerId ? db.collection('businesses').doc(uid).collection('customers').doc(data.customerId) : null;
      const customer = customerRef ? await tx.get(customerRef) : null;
      if (customer && (!customer.exists || customer.get('active') !== true)) throw new PosError('The selected customer is unavailable.', 409);
      let connectGrant: FirebaseFirestore.DocumentReference | undefined;
      let connectReceipt: FirebaseFirestore.DocumentReference | undefined;
      if (data.connectCheckoutId) {
        const session = await tx.get(db.collection('customerConnectSessions').doc(data.connectCheckoutId));
        const customerUid = session.get('customerId');
        if (typeof customerUid !== 'string') throw new PosError('The checkout permission is unavailable.', 409);
        const profile = db.collection('users').doc(customerUid);
        connectGrant = profile.collection('connectRequests').doc(data.connectCheckoutId);
        const grant = await tx.get(connectGrant);
        if (grant.get('merchantId') !== uid || grant.get('storeId') !== data.storeId ||
          grant.get('state') !== 'CLAIMED' || grant.get('expiresAt') <= at ||
          grant.get('customerRecordId') !== data.customerId || grant.get('invoiceId')) {
          throw new PosError('The checkout permission expired or was already used. Select a customer again.', 409);
        }
        connectReceipt = profile.collection('connectReceipts').doc(data.connectCheckoutId);
      }
      const settings = await tx.get(branch.ref.collection('posConfig').doc('settings'));
      const configured = prefix.safeParse(settings.get('invoicePrefix') ?? 'NS');
      if (!configured.success) throw new PosError('Invoice prefix requires review.', 409);
      const sequence = await tx.get(db.collection('businesses').doc(uid).collection('posSequences')
        .doc(`${day}-${configured.data}-${data.kind}`));
      const registerRef = branch.ref.collection('posRegisters').doc(day);
      const register = posted ? (await tx.get(registerRef)).data() as Register | undefined : undefined;
      if (posted && register?.status !== 'OPEN') throw new PosError('Open today’s cash register before posting a sale.', 409);

      const reservationRef = data.reservation ? db.collection('reservations').doc(data.reservation.id) : undefined;
      const reservation = reservationRef ? (await tx.get(reservationRef)).data() as HeldReservation | undefined : undefined;
      if (data.reservation && (!reservation || reservation.storeId !== data.storeId ||
        reservation.status !== 'READY_FOR_PICKUP' || reservation.expiresAt <= at ||
        reservation.pickupCode !== data.reservation.pickupCode || (!reservation.inventoryHold && !reservation.stockDebited))) {
        throw new PosError('The reservation or pickup code is unavailable.', 409);
      }
      const profile = reservation?.customerId && !reservationName(reservation.customerName)
        ? await tx.get(db.collection('users').doc(reservation.customerId))
        : undefined;
      const pickupName = reservationName(reservation?.customerName) || reservationName(profile?.get('name'));
      const requestRef = reservation?.stockRequestId ? db.collection('stockRequests').doc(reservation.stockRequestId) : undefined;
      const stockRequest = requestRef ? await tx.get(requestRef) : undefined;
      const snapshots = await Promise.all(data.lines.map((line) => tx.get(db.collection('products').doc(line.productId))));
      if (reservation && data.lines.find((line) => line.productId === reservation.productId)?.quantity !== reservation.quantity) {
        throw new PosError('Add the exact reserved quantity as one invoice line.');
      }
      const stock: { ref: typeof snapshots[number]['ref']; product: Product; before: ReturnType<typeof balanceOf>; after: ReturnType<typeof balanceOf> }[] = [];
      const pricing = data.lines.map((line, index): PricingLine => {
        const snap = snapshots[index];
        const product = snap.data() as Product | undefined;
        const usesHold = reservation?.productId === line.productId;
        if (!product || (!product.isActive && !usesHold) || product.storeId !== data.storeId) {
          throw new PosError('A product does not belong to this branch or is unavailable.', 409);
        }
        if (posted) {
          const before = balanceOf(product);
          const after = usesHold
            ? reservation!.inventoryHold ? moveStock(before, -line.quantity, -line.quantity) : before
            : moveStock(before, -line.quantity);
          if (before !== after) stock.push({ ref: snap.ref, product, before, after });
        }
        const unitPricePaise = usesHold ? Math.round(reservation!.unitPrice * 100) :
          product.pricePaise ?? Math.round(product.price * 100);
        return { productId: line.productId, name: product.variant ? `${product.name} · ${product.variant}` : product.name,
          sku: product.sku ?? '', unit: product.unit || 'unit', hsn: product.hsn ?? '',
          quantity: line.quantity, unitPricePaise, itemDiscountPaise: line.discountPaise,
          gstRateBps: config.enabled.gst ? product.gstRateBps ?? 0 : 0, taxInclusive: product.taxInclusive ?? false };
      });
      const amounts = priceInvoice(pricing, data.billDiscountPaise, data.taxMode);
      const payments = tenderTotals(data.payments);
      if (posted && Object.values(payments).reduce((sum, value) => sum + value, 0) !== amounts.totals.totalPaise) {
        throw new PosError('Split payments must equal the server-calculated invoice total.', 409);
      }
      if (payments.CREDIT && !customer) throw new PosError('Select a saved customer for a credit sale.');
      const customerBalance = Number(customer?.get('balancePaise') ?? 0);
      const limit = customer?.get('creditLimitPaise');
      if (payments.CREDIT && typeof limit === 'number' && customerBalance + payments.CREDIT > limit) {
        throw new PosError('This credit sale exceeds the customer’s credit limit.', 409);
      }
      const gstin = config.enabled.gst ? String(branch.get('gstin') ?? '').trim().toUpperCase() : '';
      if (pricing.some((line) => line.gstRateBps > 0) && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
        throw new PosError('Set the branch GSTIN before charging configured GST.');
      }

      const suffix = data.kind === 'QUOTATION' ? '-Q' : data.kind === 'PROFORMA' ? '-P' : '';
      const number = nextNumber(tx, sequence, configured.data + suffix, day);
      const result: Invoice = {
        id: ref.id, number, kind: data.kind, storeId: data.storeId, storeName: branch.get('name'),
        storeAddress: branch.get('formattedAddress') ?? branch.get('address') ?? '', gstin, createdAt: at, day,
        taxMode: data.taxMode, supplyState: data.supplyState, customerName: pickupName || (customer?.get('name') ?? data.customerName), customerGstin: config.enabled.gst ? customer?.get('gstin') ?? data.customerGstin : '',
        ...(customerRef ? { customerId: customerRef.id } : {}),
        ...amounts, payments: data.payments,
        ...(reservationRef ? { reservationId: reservationRef.id } : {}),
      };
      tx.create(ref, { ...result, fingerprint, postedBy: uid });
      if (connectGrant && connectReceipt) {
        tx.create(connectReceipt, { id: connectReceipt.id, number, storeName: result.storeName, createdAt: at,
          totalPaise: amounts.totals.totalPaise });
        tx.update(connectGrant, { invoiceId: ref.id, invoicedAt: at });
      }
      if (posted && customerRef) {
        if (payments.CREDIT) tx.update(customerRef, { balancePaise: customerBalance + payments.CREDIT });
        tx.create(customerRef.collection('ledger').doc('sale-' + ref.id), {
          id: 'sale-' + ref.id, at, kind: 'SALE', sourceId: ref.id, amountPaise: payments.CREDIT,
          salePaise: amounts.totals.totalPaise, storeId: branch.id, reference: number,
        });
      }
      for (const line of stock) {
        writeStockMovement(tx, line.ref, {
          id: `sale-${ref.id}`, sourceId: ref.id, actorUid: uid, kind: reservation?.productId === line.ref.id ? 'RESERVATION_SALE' : 'SALE', at,
        }, line.before, line.after, config.enabled.lowStock ? { threshold: line.product.lowStockThreshold ?? 3, ownerId: uid, name: line.product.name } : undefined);
      }
      if (register) tx.update(registerRef, {
        cashSalesPaise: register.cashSalesPaise + payments.CASH,
        totalsByTender: Object.fromEntries(Object.entries(payments).map(([key, value]) =>
          [key, register.totalsByTender[key as keyof typeof payments] + value])),
      });
      if (reservationRef && reservation) {
        tx.update(reservationRef, { status: 'COMPLETED', expiryDueAt: FieldValue.delete(), invoiceId: ref.id });
        if (requestRef && stockRequest?.get('reservationId') === reservationRef.id) tx.update(requestRef, { status: 'FULFILLED' });
        tx.create(db.collection('notifications').doc(), {
          userId: reservation.customerId, read: false, createdAt: at,
          title: 'Reservation collected', body: reservation.productName,
          linkUrl: `/reservations/${reservationRef.id}`,
        });
      }
      return result;
    });
    return NextResponse.json({ invoice });
  } catch (error) { return failure(error); }
}
