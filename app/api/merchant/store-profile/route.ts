import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase/admin';
import { verifyBearer } from '@/lib/firebase/server-auth';
import { MapsLinkError, resolveGoogleMapsLink } from '@/lib/maps-server';

const bounded = z.string().trim().max(300);
const updatesSchema = z.object({
  storeId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/),
  updates: z.object({
    name: bounded.optional(), description: z.string().trim().max(3000).optional(), image: z.string().trim().max(1500).optional(),
    phone: bounded.optional(), alternateMobile: bounded.optional(), address: bounded.optional(), openingTime: bounded.optional(),
    closingTime: bounded.optional(), openingHours: bounded.optional(), weeklyHoliday: bounded.optional(),
    workingDays: z.array(z.string().max(12)).max(7).optional(), pickupInstructions: bounded.optional(),
    gstin: bounded.optional(), businessLicenceNo: bounded.optional(), drugLicenceNo: bounded.optional(), drugLicenceExpiry: bounded.optional(),
    drugLicenceDocUrl: z.string().trim().max(1500).optional(), pharmacistName: bounded.optional(),
    pharmacistRegNo: bounded.optional(), googleMapsLink: z.string().trim().max(512).optional(),
  }),
});

export async function PATCH(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Store service unavailable.' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to update your store.' }, { status: 401 });
  const input = updatesSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Check the store details.' }, { status: 400 });
  const { googleMapsLink, ...updates } = input.data.updates;
  const ref = db.collection('stores').doc(input.data.storeId);
  const profile = db.collection('users').doc(actor.uid);
  try {
    const current = await ref.get();
    if (current.get('ownerId') !== actor.uid) return NextResponse.json({ error: 'Store unavailable.' }, { status: 404 });
    const resolved = googleMapsLink !== undefined ? await resolveGoogleMapsLink(googleMapsLink) : null;
    const location = resolved ? { lat: resolved.lat, lng: resolved.lng,
      googleMapsLink: resolved.googleMapsLink, locationVerifiedAt: new Date().toISOString() } : {};
    const store = await db.runTransaction(async (tx) => {
      const [existing, account] = await Promise.all([tx.get(ref), tx.get(profile)]);
      if (existing.get('ownerId') !== actor.uid) return null;
      const address = updates.address;
      const formattedAddress = address === undefined ? existing.get('formattedAddress') ?? '' : [
        address, existing.get('locality'), existing.get('city'), existing.get('state'), existing.get('pinCode'),
      ].filter(Boolean).join(', ');
      const result = { ...updates, ...location, formattedAddress };
      tx.update(ref, result);
      const primaryId = account.get('merchantStoreId');
      if (account.exists && (primaryId === ref.id || (!primaryId && !ref.id.startsWith('branch-')))) {
        const merchantRegistration = { ...account.get('merchantRegistration') };
        delete merchantRegistration.password;
        delete merchantRegistration.confirmPassword;
        if (resolved) merchantRegistration.googleMapsLink = resolved.googleMapsLink;
        if (updates.name !== undefined) merchantRegistration.shopName = updates.name;
        if (updates.description !== undefined) merchantRegistration.shopDescription = updates.description;
        if (updates.image !== undefined) merchantRegistration.shopLogoUrl = updates.image;
        if (updates.phone !== undefined) merchantRegistration.mobile = updates.phone;
        if (updates.alternateMobile !== undefined) merchantRegistration.alternateMobile = updates.alternateMobile;
        const businessFields = ['workingDays', 'openingTime', 'closingTime', 'weeklyHoliday', 'pickupInstructions',
          'gstin', 'businessLicenceNo', 'drugLicenceNo', 'drugLicenceExpiry', 'drugLicenceDocUrl', 'pharmacistName', 'pharmacistRegNo'] as const;
        for (const field of businessFields) if (updates[field] !== undefined) merchantRegistration[field] = updates[field];
        tx.update(profile, {
          merchantStoreId: ref.id, formattedAddress, merchantRegistration,
          ...(resolved ? { locationLat: resolved.lat, locationLng: resolved.lng } : {}),
        });
      }
      return { ...existing.data(), ...result, id: ref.id };
    });
    return store ? NextResponse.json({ store }) : NextResponse.json({ error: 'Store unavailable.' }, { status: 404 });
  } catch (error) {
    if (error instanceof MapsLinkError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Store update failed', error);
    return NextResponse.json({ error: 'The store changes could not be saved.' }, { status: 500 });
  }
}
