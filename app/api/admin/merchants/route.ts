import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase/admin';
import { verifyBearer } from '@/lib/firebase/server-auth';

const decision = z.object({
  userId: z.string().min(1).max(128).refine((id) => !id.includes('/')),
  status: z.enum(['APPROVED', 'REJECTED', 'SUSPENDED', 'PENDING']),
});

export async function POST(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Approval service unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (actor?.admin !== true) return NextResponse.json({ error: 'Administrator required' }, { status: 403 });
  const input = decision.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Invalid merchant decision' }, { status: 400 });
  const { userId, status } = input.data;

  try {
    const applied = await db.runTransaction(async (tx) => {
      const profile = db.collection('users').doc(userId);
      const review = db.collection('merchantReviews').doc(userId);
      const applicant = await tx.get(profile);
      if (applicant.get('role') !== 'MERCHANT') return false;
      const stores = await tx.get(db.collection('stores').where('ownerId', '==', userId));
      if (stores.empty) return false;

      const reviewedAt = new Date().toISOString();
      tx.set(review, { status, reviewedAt, reviewerUid: actor.uid }, { merge: true });
      tx.update(profile, { merchantStatus: status });
      for (const store of stores.docs) tx.update(store.ref, { status });
      if (status === 'APPROVED') {
        tx.set(db.collection('businesses').doc(userId), { ownerId: userId, status }, { merge: true });
        for (const store of stores.docs) {
          tx.set(db.collection('branches').doc(store.id), { businessId: userId, storeId: store.id }, { merge: true });
        }
      } else {
        tx.set(db.collection('businesses').doc(userId), { ownerId: userId, status }, { merge: true });
      }
      tx.create(db.collection('merchantReviewEvents').doc(), { userId, status, reviewedAt, reviewerUid: actor.uid });
      return true;
    });
    return applied
      ? NextResponse.json({ status })
      : NextResponse.json({ error: 'Merchant application not found' }, { status: 404 });
  } catch (error) {
    console.error('Merchant review transaction failed', error);
    return NextResponse.json({ error: 'Merchant decision could not be saved' }, { status: 500 });
  }
}
