import { NextResponse } from 'next/server';
import { loadPublicCatalog } from '@/lib/firebase/public-catalog';
import { coordinatesFromParams } from '@/lib/maps';
import { roadDistancesByStore, RoadDistanceError, routeKeySource } from '@/lib/road-distance';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = coordinatesFromParams(searchParams, 'lat', 'lng');
  const radius = Number(searchParams.get('radius') ?? 5);
  if ((!origin && (searchParams.has('lat') || searchParams.has('lng'))) || !Number.isFinite(radius) || radius < 1 || radius > 100) {
    return NextResponse.json({ error: 'Enter a valid search origin and radius from 1 to 100 km.' }, { status: 400 });
  }
  const catalog = await loadPublicCatalog().catch(() => null);
  if (!catalog) return NextResponse.json({ error: 'Catalogue unavailable' }, { status: 503 });
  if (!origin) return NextResponse.json({ stores: catalog.stores });
  try {
    const all = searchParams.get('routes') === 'all';
    const distances = await roadDistancesByStore(origin, catalog.stores);
    const stores = catalog.stores.flatMap((store) => {
      const distanceKm = distances.get(store.id);
      return all || (distanceKm != null && distanceKm <= radius) ? [{ ...store, distanceKm: distanceKm ?? null }] : [];
    }).sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
    return NextResponse.json({ stores, method: 'DRIVING' }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const reason = error instanceof RoadDistanceError ? error.reason : 'ROUTES_REQUEST_FAILED';
    return NextResponse.json({ error: 'Road distances are unavailable.', reason, keySource: routeKeySource() }, { status: 503 });
  }
}
