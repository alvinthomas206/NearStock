import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase/admin';
import { verifyBearer } from '@/lib/firebase/server-auth';
import { MapsLinkError, resolveGoogleMapsLink } from '@/lib/maps-server';

const text = z.string().trim().max(150).default('');
const registration = z.object({
  ownerName: z.string().trim().min(1).max(150), mobile: z.string().trim().min(1).max(30),
  alternateMobile: text, shopName: z.string().trim().min(1).max(150), shopCategory: z.string().trim().min(1).max(150),
  shopDescription: z.string().trim().max(3000).default(''), shopLogoUrl: z.string().trim().max(1500).default(''),
  buildingNo: z.string().trim().min(1).max(100), street: z.string().trim().min(1).max(150),
  locality: text, city: z.string().trim().min(1).max(150), district: text,
  state: z.string().trim().min(1).max(150), pinCode: z.string().trim().regex(/^\d{6}$/), landmark: text,
  googleMapsLink: z.string().trim().max(512), workingDays: z.array(z.string().max(12)).max(7),
  openingTime: text, closingTime: text, weeklyHoliday: text, pickupInstructions: text,
  gstin: text, businessLicenceNo: text, drugLicenceNo: text, drugLicenceExpiry: text,
  drugLicenceDocUrl: z.string().trim().max(1500).default(''), pharmacistName: text, pharmacistRegNo: text,
  termsAccepted: z.literal(true), privacyAccepted: z.literal(true),
}).refine((data) => data.shopCategory !== 'Pharmacy' || (data.drugLicenceNo && data.pharmacistName));

export async function POST(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Registration service unavailable.' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor?.email) return NextResponse.json({ error: 'Sign in to submit your application.' }, { status: 401 });
  const input = registration.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Check the store details, postal address, and application consents.' }, { status: 400 });
  const { email, uid } = actor;
  try {
    const { lat, lng, googleMapsLink } = await resolveGoogleMapsLink(input.data.googleMapsLink);
    const locationVerifiedAt = new Date().toISOString();
    const { termsAccepted, privacyAccepted, ownerName, mobile, shopName, shopCategory, shopDescription,
      shopLogoUrl, ...details } = { ...input.data, googleMapsLink };
    const formattedAddress = [details.buildingNo, details.street, details.locality, details.city, details.state, details.pinCode].filter(Boolean).join(', ');
    const store = await db.runTransaction(async (tx) => {
      const profile = db.collection('users').doc(uid);
      const applicant = await tx.get(profile);
      if (applicant.get('role') !== 'MERCHANT') return null;
      const primary = applicant.get('merchantStoreId');
      if (typeof primary === 'string' && primary !== uid) return null;
      const ref = db.collection('stores').doc(uid);
      const existing = await tx.get(ref);
      if (existing.exists && (existing.get('ownerId') !== uid || existing.get('status') !== 'PENDING')) return null;
      const predecessor = !existing.exists
        ? await tx.get(db.collection('stores').where('ownerId', '==', uid).limit(1)) : null;
      if (predecessor && !predecessor.empty) return null;

      const createdAt = existing.get('createdAt') ?? locationVerifiedAt;
      const record = {
        ...details, id: ref.id, ownerId: uid, name: shopName, category: shopCategory, description: shopDescription,
        image: shopLogoUrl, phone: mobile, address: [details.buildingNo, details.street].join(' '), formattedAddress,
        googlePlaceId: '', lat, lng, locationVerifiedAt, locationType: 'STORE', status: 'PENDING',
        openingHours: [details.openingTime, details.closingTime].filter(Boolean).join(' – '), createdAt,
      };
      tx.set(ref, record, { merge: true });
      tx.update(profile, {
        name: ownerName, mobile, merchantStoreId: ref.id,
        merchantRegistration: { ...input.data, googleMapsLink, email, createdAt },
        locationLat: lat, locationLng: lng, formattedAddress,
      });
      return record;
    });
    return store ? NextResponse.json({ store }) :
      NextResponse.json({ error: 'This account already has a store. Update its pin in Store profile.' }, { status: 409 });
  } catch (error) {
    if (error instanceof MapsLinkError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Merchant registration failed', error);
    return NextResponse.json({ error: 'The merchant application could not be saved.' }, { status: 500 });
  }
}
