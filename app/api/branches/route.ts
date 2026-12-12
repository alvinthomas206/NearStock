import { merchantSettings } from '@/lib/firebase/merchant-modules';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase/admin';
import { verifyBearer } from '@/lib/firebase/server-auth';
import { MapsLinkError, resolveGoogleMapsLink } from '@/lib/maps-server';

const branchInput = z.object({
  requestId: z.string().uuid(),
  name: z.string().trim().min(1).max(150),
  address: z.string().trim().min(1).max(300),
  googleMapsLink: z.string().trim().max(512),
  discoverable: z.boolean().default(false),
  locationType: z.enum(['STORE', 'WAREHOUSE']).default('STORE'),
});

export async function POST(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Branches unavailable.' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
  const input = branchInput.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Enter a branch name, address, and Google Maps Share link.' }, { status: 400 });
  const { requestId, ...data } = input.data;
  try {
    const { lat, lng, googleMapsLink } = await resolveGoogleMapsLink(data.googleMapsLink);
    const result = await db.runTransaction(async (tx) => {
      const ref = db.collection('stores').doc(`branch-${requestId}`);
      const business = db.collection('businesses').doc(actor.uid);
      const [review, account, existing] = await Promise.all([
        tx.get(db.collection('merchantReviews').doc(actor.uid)), tx.get(business), tx.get(ref),
      ]);
      if (review.get('status') !== 'APPROVED' || account.get('ownerId') !== actor.uid ||
        account.get('status') !== 'APPROVED') return null;
      if (existing.exists) return existing.get('ownerId') === actor.uid ? existing.data() : null;
      const settings = await merchantSettings(db, actor.uid, tx);
      if (data.locationType === 'WAREHOUSE' ? !settings.enabled.warehouse : !settings.enabled.branches) return null;
      const createdAt = new Date().toISOString();
      const store = { ...data, lat, lng, googleMapsLink, locationVerifiedAt: createdAt, discoverable: data.locationType === 'STORE' && data.discoverable, id: ref.id, ownerId: actor.uid, formattedAddress: data.address,
        status: 'APPROVED', googlePlaceId: '', phone: '', createdAt };
      tx.create(ref, store);
      tx.create(db.collection('branches').doc(ref.id), { businessId: actor.uid, storeId: ref.id, name: data.name, locationType: data.locationType, createdAt });
      return store;
    });
    return result ? NextResponse.json({ store: result }) : NextResponse.json({ error: 'Approved merchant access is required.' }, { status: 403 });
  } catch (error) {
    if (error instanceof MapsLinkError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Branch creation failed', error);
    return NextResponse.json({ error: 'Branch could not be created.' }, { status: 500 });
  }
}
