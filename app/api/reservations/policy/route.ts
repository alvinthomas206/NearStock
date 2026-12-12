import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { merchantSettings } from '@/lib/firebase/merchant-modules';

export async function GET(request: Request) {
  const db = adminDb;
  const storeId = new URL(request.url).searchParams.get('storeId');
  if (!storeId || !/^[A-Za-z0-9_-]{1,180}$/.test(storeId)) return NextResponse.json({ error: 'Invalid store.' }, { status: 400 });
  if (!db) return NextResponse.json({ error: 'Reservation settings unavailable.' }, { status: 503 });
  try {
    const store = await db.collection('stores').doc(storeId).get();
    const ownerId = store.get('ownerId');
    if (store.get('status') !== 'APPROVED' || store.get('discoverable') === false || typeof ownerId !== 'string') {
      return NextResponse.json({ error: 'Store unavailable.' }, { status: 404 });
    }
    const review = await db.collection('merchantReviews').doc(ownerId).get();
    if (review.get('status') !== 'APPROVED' || review.get('isTrial') === true) {
      return NextResponse.json({ error: 'Store unavailable.' }, { status: 404 });
    }
    const { holdMinutes, preBooking } = await merchantSettings(db, ownerId);
    return NextResponse.json({ holdMinutes, preBooking }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Reservation settings unavailable.' }, { status: 503 });
  }
}
