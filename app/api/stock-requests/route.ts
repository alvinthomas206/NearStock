import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase/admin';
import { verifyBearer } from '@/lib/firebase/server-auth';
import type { MerchantOffer, StockRequest } from '@/lib/types';

const createRequest = z.object({
  productName: z.string().trim().min(1).max(160),
  quantity: z.number().int().min(1).max(1000),
  radiusKm: z.number().min(1).max(100),
  notes: z.string().trim().max(500).default(''),
});

export async function GET(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Stock requests unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue' }, { status: 401 });
  const requests = db.collection('stockRequests');
  try {
    const [own, review] = await Promise.all([
      requests.where('customerId', '==', actor.uid).get(),
      db.collection('merchantReviews').doc(actor.uid).get(),
    ]);
    const stockRequests: Partial<StockRequest>[] = own.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
    if (review.get('status') === 'APPROVED' && review.get('isTrial') !== true) {
      const open = await requests.where('status', '==', 'OPEN').get();
      for (const doc of open.docs) {
        const { productName, quantity, radiusKm, status, createdAt } = doc.data() as StockRequest;
        stockRequests.push({ id: doc.id, productName, quantity, radiusKm, status, createdAt });
      }
    }
    return NextResponse.json({ stockRequests });
  } catch (error) {
    console.error('Stock request list failed', error);
    return NextResponse.json({ error: 'Stock requests unavailable' }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Stock requests unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue' }, { status: 401 });
  const input = createRequest.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Invalid stock request' }, { status: 400 });
  try {
    const ref = db.collection('stockRequests').doc();
    const stockRequest: StockRequest = {
      ...input.data, id: ref.id, customerId: actor.uid, status: 'OPEN',
      createdAt: new Date().toISOString(), offers: [],
    };
    await ref.create(stockRequest);
    return NextResponse.json({ stockRequest }, { status: 201 });
  } catch (error) {
    console.error('Stock request creation failed', error);
    return NextResponse.json({ error: 'Stock request could not be saved' }, { status: 500 });
  }
}

const offerInput = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9-]{1,160}$/),
  storeId: z.string().regex(/^[A-Za-z0-9-]{1,160}$/),
  price: z.number().positive().max(10_000_000),
  availableQuantity: z.number().int().min(1).max(1000),
  notes: z.string().trim().max(500).default(''),
});

export async function PATCH(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Stock requests unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue' }, { status: 401 });
  const input = offerInput.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Invalid offer' }, { status: 400 });
  const { requestId, storeId, availableQuantity, price, notes } = input.data;

  try {
    const result = await db.runTransaction(async (tx) => {
      const ref = db.collection('stockRequests').doc(requestId);
      const [review, store, requested] = await Promise.all([
        tx.get(db.collection('merchantReviews').doc(actor.uid)),
        tx.get(db.collection('stores').doc(storeId)),
        tx.get(ref),
      ]);
      if (review.get('status') !== 'APPROVED' || review.get('isTrial') === true || store.get('ownerId') !== actor.uid ||
        store.get('status') !== 'APPROVED') return 403;
      const stockRequest = requested.data() as StockRequest | undefined;
      if (!stockRequest || stockRequest.status !== 'OPEN') return 404;
      const inventory = await tx.get(db.collection('products').where('storeId', '==', storeId));
      const product = inventory.docs.find((item) => item.get('isActive') === true &&
        typeof item.get('name') === 'string' &&
        item.get('name').trim().toLowerCase() === stockRequest.productName.trim().toLowerCase() &&
        item.get('stock') >= availableQuantity && !item.get('requiresPrescription'));
      if (!product) return 409;
      const now = new Date();
      const offer: MerchantOffer & { productId: string } = {
        id: crypto.randomUUID(), requestId, storeId, productId: product.id,
        storeName: store.get('name'), price: Math.round(price * 100) / 100, availableQuantity, notes,
        createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      };
      const offers = (stockRequest.offers ?? []).filter((entry) =>
        entry.storeId !== storeId && Date.parse(entry.expiresAt) > now.getTime());
      tx.update(ref, { offers: [...offers, offer] });
      return offer;
    });
    if (typeof result === 'number') {
      return NextResponse.json({ error: result === 409 ? 'No matching stocked listing at this store' : 'Request unavailable' }, { status: result });
    }
    return NextResponse.json({ offer: result });
  } catch (error) {
    console.error('Stock offer could not be saved', error);
    return NextResponse.json({ error: 'Stock offer could not be saved' }, { status: 500 });
  }
}
