import { createHash, timingSafeEqual } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { reservationStockChange, writeStockMovement } from '@/lib/firebase/inventory-server';
import type { Product, Reservation } from '@/lib/types';

const digest = (value: string) => createHash('sha256').update(value).digest();

export async function POST(request: Request) {
  const db = adminDb;
  const secret = process.env.RESERVATION_EXPIRY_SECRET;
  if (!db || !secret) return NextResponse.json({ error: 'Expiry service unavailable' }, { status: 503 });
  if (!timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${secret}`))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const now = new Date().toISOString();
  let expired = 0;
  let failed = 0;
  try {
    const candidates = await db.collection('reservations')
      .where('expiryDueAt', '<=', now).orderBy('expiryDueAt').limit(100).get();
    for (const candidate of candidates.docs) {
      try {
        const changed = await db.runTransaction(async (tx) => {
          const snapshot = await tx.get(candidate.ref);
          const booking = snapshot.data() as (Reservation & { stockDebited?: boolean; inventoryHold?: boolean; stockRequestId?: string }) | undefined;
          if (!booking || booking.expiresAt > now) return false;
          if (!['PENDING', 'CONFIRMED', 'READY_FOR_PICKUP'].includes(booking.status)) {
            tx.update(candidate.ref, { expiryDueAt: FieldValue.delete() });
            return false;
          }
          const store = await tx.get(db.collection('stores').doc(booking.storeId));
          const stockRequest = booking.stockRequestId
            ? await tx.get(db.collection('stockRequests').doc(booking.stockRequestId)) : null;
          if (booking.stockDebited || booking.inventoryHold) {
            const snapshot = await tx.get(db.collection('products').doc(booking.productId));
            const product = snapshot.data() as Product | undefined;
            if (!product || product.storeId !== booking.storeId) throw new Error('Stock requires reconciliation.');
            const change = reservationStockChange(product, booking, 'EXPIRED');
            if (change) writeStockMovement(tx, snapshot.ref, {
              id: `${candidate.id}-EXPIRED`, actorUid: 'system', kind: 'RESERVATION_EXPIRED', sourceId: candidate.id, at: now,
            }, change.before, change.after);
          }
          if (stockRequest?.get('reservationId') === candidate.id) {
            tx.update(stockRequest.ref, { status: 'OPEN', acceptedOfferId: null, reservationId: null });
          }
          tx.update(candidate.ref, { status: 'EXPIRED', expiryDueAt: FieldValue.delete() });
          for (const [userId, linkUrl] of [[booking.customerId, `/reservations/${candidate.id}`], [store.get('ownerId'), '/merchant/bookings']]) {
            if (typeof userId !== 'string') continue;
            tx.create(db.collection('notifications').doc(), {
              userId, title: 'Reservation expired', body: booking.productName, read: false, createdAt: now, linkUrl,
            });
          }
          return true;
        });
        if (changed) expired++;
      } catch (error) {
        failed++;
        console.error('Could not expire reservation', candidate.id, error);
      }
    }
    return NextResponse.json({ expired, failed }, { status: failed ? 500 : 200 });
  } catch (error) {
    console.error('Expiry query failed', error);
    return NextResponse.json({ error: 'Expiry query failed' }, { status: 500 });
  }
}
