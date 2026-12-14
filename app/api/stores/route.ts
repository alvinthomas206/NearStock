import { NextResponse } from 'next/server';
import { loadPublicCatalog } from '@/lib/firebase/public-catalog';
import { coordinatesFromParams, hasVerifiedStorePin } from '@/lib/maps';
import { calculateDistance } from '@/lib/utils';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = coordinatesFromParams(searchParams, 'lat', 'lng');
  const radius = Number(searchParams.get('radius') ?? 5);
  if ((!origin && (searchParams.has('lat') || searchParams.has('lng'))) || !Number.isFinite(radius) || radius < 1 || radius > 100) {
    return NextResponse.json({ error: 'Enter a valid search origin and radius from 1 to 100 km.' }, { status: 400 });
  }
  const catalog = await loadPublicCatalog().catch(() => null);
  if (!catalog) return NextResponse.json({ error: 'Catalogue unavailable' }, { status: 503 });
  const stores = origin ? catalog.stores.flatMap((store) => {
    if (!hasVerifiedStorePin(store)) return [];
    const distanceKm = calculateDistance(origin.lat, origin.lng, store.lat, store.lng);
    return distanceKm <= radius ? [{ ...store, distanceKm }] : [];
  }).sort((a, b) => a.distanceKm - b.distanceKm) : catalog.stores;
  return NextResponse.json({ stores });
}
