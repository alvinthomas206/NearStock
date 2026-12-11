import { NextResponse } from 'next/server';
import { loadPublicCatalog } from '@/lib/firebase/public-catalog';
import { availabilityOrder } from '@/lib/inventory';
import { coordinatesFromParams, hasVerifiedStorePin } from '@/lib/maps';
import { calculateDistance } from '@/lib/utils';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get('q') || '').toLowerCase();
  const origin = coordinatesFromParams(searchParams, 'lat', 'lng');
  if (!origin && (searchParams.has('lat') || searchParams.has('lng'))) {
    return NextResponse.json({ error: 'Enter a valid search origin.' }, { status: 400 });
  }
  const category = searchParams.get('category') || '';
  const sortBy = searchParams.get('sort') || 'distance';

  const catalog = await loadPublicCatalog().catch(() => null);
  if (!catalog) return NextResponse.json({ error: 'Catalogue unavailable' }, { status: 503 });
  const { stores, products } = catalog;

  const results = products.map((p) => {
    const store = stores.find((entry) => entry.id === p.storeId);
    const distanceKm = origin && store && hasVerifiedStorePin(store) ? calculateDistance(origin.lat, origin.lng, store.lat, store.lng) : null;
    return { ...p, store, distanceKm };
  }).filter((p) => {
    const matchesQ = !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
    const matchesCat = !category || p.category === category;
    return matchesQ && matchesCat;
  });

  if (sortBy === 'distance') {
    results.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  } else if (sortBy === 'price') {
    results.sort((a, b) => a.price - b.price);
  } else if (sortBy === 'availability') {
    results.sort((a, b) => availabilityOrder({ ...a, stock: a.stock ?? 0 }, { ...b, stock: b.stock ?? 0 }));
  }

  return NextResponse.json({ products: results });
}

