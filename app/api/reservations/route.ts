import { randomInt } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase/admin';
import { reservationName } from '../../../lib/reservation-name';
import { merchantSettings } from '@/lib/firebase/merchant-modules';
import { HOLD_OPTIONS } from '@/lib/merchant-modules';
import { verifyBearer } from '@/lib/firebase/server-auth';
import { calculateReservationFeeDetails } from '@/lib/utils';
import { hasVerifiedStorePin } from '@/lib/maps';
import { balanceOf, InventoryError } from '@/lib/inventory';
import { reservationStockChange, writeStockMovement } from '@/lib/firebase/inventory-server';
import type { MerchantOffer, Product, Reservation, StockRequest, Store } from '@/lib/types';

const id = z.string().min(1).max(160).refine((value) => !value.includes('/'));
const booking = z.object({
  requestId: z.string().uuid(), productId: id, storeId: id,
  quantity: z.number().int().min(1).max(1000),
  durationMinutes: z.number().refine((value) => HOLD_OPTIONS.some((option) => value === option)).optional(),
  offer: z.object({ requestId: id, offerId: id }).optional(),
});
const change = z.object({
  reservationId: id,
  status: z.enum(['CONFIRMED', 'REJECTED', 'CANCELLED', 'READY_FOR_PICKUP', 'COMPLETED']),
  pickupCode: z.string().trim().max(16).optional(),
}).or(z.object({ reservationId: id, action: z.literal('payment'), paymentReference: z.string().trim().min(3).max(120) }));

class BookingError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
function failed(error: unknown) {
  if (error instanceof BookingError || error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error('Reservation transaction failed', error);
  return NextResponse.json({ error: 'Reservation could not be saved' }, { status: 500 });
}

export async function GET(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Reservations unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue' }, { status: 401 });
  const storeId = id.safeParse(new URL(request.url).searchParams.get('storeId'));
  if (!storeId.success) return NextResponse.json({ error: 'Invalid store' }, { status: 400 });
  try {
    const [store, review] = await Promise.all([
      db.collection('stores').doc(storeId.data).get(),
      db.collection('merchantReviews').doc(actor.uid).get(),
    ]);
    if (store.get('ownerId') !== actor.uid || review.get('status') !== 'APPROVED') {
      return NextResponse.json({ error: 'Store unavailable' }, { status: 403 });
    }
    const bookings = await db.collection('reservations').where('storeId', '==', storeId.data).get();
    const missingNames = [...new Set(bookings.docs.flatMap((row) => {
      const booking = row.data() as Reservation;
      return !booking.customerName && booking.customerId ? [booking.customerId] : [];
    }))];
    const profiles = missingNames.length
      ? await db.getAll(...missingNames.map((uid) => db.collection('users').doc(uid)))
      : [];
    const names = new Map(profiles.map((profile) => [profile.id, reservationName(profile.get('name'))]));
    const reservations = bookings.docs.map((row) => {
      const { pickupCode, customerMobile, documentUrl, ...booking } = row.data() as Reservation;
      return { ...booking, id: row.id, customerName: reservationName(booking.customerName) || names.get(booking.customerId) || '' };
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return NextResponse.json({ reservations });
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Reservations unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue' }, { status: 401 });
  const input = booking.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Invalid reservation' }, { status: 400 });
  const { requestId, productId, storeId, quantity, durationMinutes: quotedMinutes, offer } = input.data;
  try {
    const reservation = await db.runTransaction(async (tx) => {
      const ref = db.collection('reservations').doc(`${actor.uid}-${requestId}`);
      const existing = await tx.get(ref);
      if (existing.exists) {
        const prior = existing.data()!;
        if (prior.productId !== productId || prior.storeId !== storeId || prior.quantity !== quantity ||
          (quotedMinutes !== undefined && prior.reservationDurationMinutes !== quotedMinutes)) throw new BookingError('This booking ID was already used', 409);
        return prior;
      }
      const productRef = db.collection('products').doc(productId);
      const [productDoc, storeDoc] = await Promise.all([
        tx.get(productRef), tx.get(db.collection('stores').doc(storeId)),
      ]);
      const product = productDoc.data() as Product | undefined;
      const store = storeDoc.data() as Store | undefined;
      if (!product?.isActive || (product.stockVisibility === 'PRIVATE' && !offer) || product.storeId !== storeId || store?.status !== 'APPROVED' || (store.discoverable === false && !offer)) {
        throw new BookingError('Listing unavailable', 404);
      }
      const [review, profile] = await Promise.all([
        tx.get(db.collection('merchantReviews').doc(store.ownerId)),
        tx.get(db.collection('users').doc(actor.uid)),
      ]);
      const customerName = reservationName(profile.get('name')) || reservationName(actor.name);
      if (review.get('status') !== 'APPROVED') throw new BookingError('Listing unavailable', 404);
      if (product.requiresPrescription) {
        throw new BookingError('Prescription booking is unavailable until secure uploads are configured.', 422);
      }
      const { preBooking, holdMinutes: durationMinutes } = await merchantSettings(db, store.ownerId, tx);
      if (!preBooking) throw new BookingError('This store is currently accepting walk-ins only.', 409);
      if (quotedMinutes !== undefined && quotedMinutes !== durationMinutes) {
        throw new BookingError('The pickup window changed. Reload the booking to review the new duration.', 409);
      }
      const availableStock = balanceOf(product).stock;
      if (availableStock < (product.stockVisibility === 'STATUS' && !offer ? 1 : quantity) ||
        !Number.isFinite(product.price) || product.price < 0) throw new BookingError('Insufficient available stock', 409);

      const now = new Date();
      let unitPrice = product.price;
      const stockRequestRef = offer ? db.collection('stockRequests').doc(offer.requestId) : undefined;
      if (offer && stockRequestRef) {
        const requested = (await tx.get(stockRequestRef)).data() as StockRequest | undefined;
        const selected = requested?.offers?.find((item) => item.id === offer.offerId) as
          (MerchantOffer & { productId?: string }) | undefined;
        if (requested?.customerId !== actor.uid || requested.status !== 'OPEN' || !selected ||
          selected.storeId !== storeId || selected.productId !== productId ||
          Date.parse(selected.expiresAt) <= now.getTime() ||
          quantity !== Math.min(requested.quantity, selected.availableQuantity) ||
          !Number.isFinite(selected.price) || selected.price <= 0) {
          throw new BookingError('Stock offer is unavailable', 409);
        }
        unitPrice = selected.price;
      }
      const expiresAt = new Date(now.getTime() + 30 * 60_000).toISOString();
      const fees = calculateReservationFeeDetails(unitPrice, quantity, durationMinutes);
      const record: Reservation & { stockRequestId?: string; expiryDueAt: string } = {
        id: ref.id, customerId: actor.uid, ...(customerName ? { customerName } : {}), storeId, productId, quantity,
        status: 'PENDING', documentStatus: 'NOT_REQUIRED', createdAt: now.toISOString(),
        expiresAt, expiryDueAt: expiresAt, confirmationExpiresAt: expiresAt, pickupExpiresAt: '',
        pickupCode: '', ...(offer ? { stockRequestId: offer.requestId } : {}),
        ...fees, paymentMethod: 'QR', paymentStatus: 'PENDING',
        productName: product.name, unitPrice, totalPrice: fees.productSubtotalPaise / 100,
        storeName: store.name, storeAddress: store.formattedAddress || store.address,
        ...(hasVerifiedStorePin(store) ? { storeMapsLink: store.googleMapsLink } : {}),
      };
      tx.create(ref, record);
      if (stockRequestRef && offer) {
        tx.update(stockRequestRef, { status: 'MATCHED', acceptedOfferId: offer.offerId, reservationId: ref.id });
      }
      for (const [userId, title] of [[actor.uid, 'Reservation requested'], [store.ownerId, 'New reservation request']]) {
        tx.create(db.collection('notifications').doc(), {
          userId, title, body: product.name, read: false, createdAt: record.createdAt,
          linkUrl: userId === actor.uid ? `/reservations/${ref.id}` : '/merchant/bookings',
        });
      }
      return record;
    });
    return NextResponse.json({ reservation });
  } catch (error) {
    return failed(error);
  }
}

export async function PATCH(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Reservations unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue' }, { status: 401 });
  const input = change.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Invalid reservation change' }, { status: 400 });
  try {
    const reservation = await db.runTransaction(async (tx) => {
      const ref = db.collection('reservations').doc(input.data.reservationId);
      const snap = await tx.get(ref);
      const record = snap.data() as (Reservation & { stockDebited?: boolean; inventoryHold?: boolean; stockRequestId?: string }) | undefined;
      if (!record) throw new BookingError('Reservation not found', 404);
      const store = await tx.get(db.collection('stores').doc(record.storeId));
      const customer = record.customerId === actor.uid;
      const merchant = store.get('ownerId') === actor.uid &&
        (await tx.get(db.collection('merchantReviews').doc(actor.uid))).get('status') === 'APPROVED';
      if (!customer && !merchant) throw new BookingError('Reservation not found', 404);

      if ('action' in input.data) {
        if (!customer || !['CONFIRMED', 'READY_FOR_PICKUP'].includes(record.status) ||
          Date.parse(record.expiresAt) <= Date.now()) throw new BookingError('Payment action unavailable', 409);
        if (record.paymentStatus !== 'PENDING') return record;
        const updates = { paymentStatus: 'PAYMENT_SUBMITTED' as const, paymentReference: input.data.paymentReference, submittedAt: new Date().toISOString() };
        tx.update(ref, updates);
        return { ...record, ...updates };
      }

      if (!('status' in input.data)) throw new BookingError('Invalid status', 400);
      const status = input.data.status;
      if (!merchant && status !== 'CANCELLED') throw new BookingError('Merchant required', 403);
      if (record.status === status) return record;
      const allowed: Partial<Record<Reservation['status'], Reservation['status'][]>> = {
        PENDING: ['CONFIRMED', 'REJECTED', 'CANCELLED'],
        CONFIRMED: ['READY_FOR_PICKUP', 'CANCELLED'],
        READY_FOR_PICKUP: ['COMPLETED', 'CANCELLED'],
      };
      const at = new Date().toISOString();
      if (!allowed[record.status]?.includes(status) || (status !== 'CANCELLED' && record.expiresAt <= at)) {
        throw new BookingError('Reservation cannot move to that status', 409);
      }
      if (status === 'COMPLETED' && input.data.pickupCode?.toUpperCase() !== record.pickupCode) {
        throw new BookingError('Pickup code does not match', 422);
      }

      let updates: Partial<Reservation> & { inventoryHold?: boolean } = { status };
      if (status === 'CONFIRMED') {
        const pickupExpiresAt = new Date(Date.now() + record.reservationDurationMinutes * 60_000).toISOString();
        updates = { status, pickupExpiresAt, expiresAt: pickupExpiresAt, reservationStartAt: at,
          pickupCode: `NS-${randomInt(100000, 1000000)}`, inventoryHold: true };
      }
      const stockRequestRef = record.stockRequestId ? db.collection('stockRequests').doc(record.stockRequestId) : null;
      const source = stockRequestRef ? await tx.get(stockRequestRef) : null;
      if (status === 'CONFIRMED' || ((record.inventoryHold || record.stockDebited) &&
        (status === 'COMPLETED' || status === 'CANCELLED'))) {
        const snap = await tx.get(db.collection('products').doc(record.productId));
        const product = snap.data() as Product | undefined;
        if (!product || product.storeId !== record.storeId) throw new BookingError('Stock requires reconciliation.', 409);
        if (status === 'CONFIRMED' && (!product.isActive || (product.stockVisibility === 'PRIVATE' && !record.stockRequestId))) {
          throw new BookingError('The listing is no longer available.', 409);
        }
        const change = reservationStockChange(product, record, status);
        if (change) writeStockMovement(tx, snap.ref, {
          id: `${ref.id}-${status}`, actorUid: actor.uid, kind: `RESERVATION_${status}`, sourceId: ref.id, at,
        }, change.before, change.after, { threshold: product.lowStockThreshold ?? 3, ownerId: store.get('ownerId'), name: product.name });
      }
      if (stockRequestRef && source?.get('reservationId') === ref.id &&
        (status === 'CANCELLED' || status === 'REJECTED' || status === 'COMPLETED')) {
        tx.update(stockRequestRef, status === 'COMPLETED'
          ? { status: 'FULFILLED' }
          : { status: 'OPEN', acceptedOfferId: null, reservationId: null });
      }
      tx.update(ref, {
        ...updates,
        ...(status === 'CONFIRMED' ? { expiryDueAt: updates.expiresAt } :
          status !== 'READY_FOR_PICKUP' ? { expiryDueAt: FieldValue.delete() } : {}),
      });
      for (const [userId, linkUrl] of [[record.customerId, `/reservations/${ref.id}`], [store.get('ownerId'), '/merchant/bookings']]) {
        if (typeof userId !== 'string' || userId === actor.uid) continue;
        tx.create(db.collection('notifications').doc(), {
          userId, title: `Reservation ${status.toLowerCase().replace(/_/g, ' ')}`,
          body: record.productName, read: false, createdAt: at, linkUrl,
        });
      }
      return { ...record, ...updates };
    });
    if (reservation.customerId === actor.uid) return NextResponse.json({ reservation });
    const { pickupCode, customerMobile, documentUrl, ...merchantView } = reservation;
    return NextResponse.json({ reservation: merchantView });
  } catch (error) {
    return failed(error);
  }
}
