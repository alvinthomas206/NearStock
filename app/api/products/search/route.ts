import { NextResponse } from 'next/server';
import { loadPublicCatalog } from '@/lib/firebase/public-catalog';
import { availabilityOrder } from '@/lib/inventory';
import { coordinatesFromParams } from '@/lib/maps';
import { roadDistancesByStore } from '@/lib/road-distance';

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

  const matching = products.filter((product) =>
    (!q || product.name.toLowerCase().includes(q) || product.category.toLowerCase().includes(q)) &&
    (!category || product.category === category));
  const matchingStores = new Set(matching.map((product) => product.storeId));
  const storeById = new Map(stores.map((store) => [store.id, store]));
  const distances = origin ? await roadDistancesByStore(origin, stores.filter((store) => matchingStores.has(store.id))).catch(() => null) : null;
  const results = matching.map((product) => {
    const distanceKm = distances?.get(product.storeId) ?? null;
    const store = storeById.get(product.storeId);
    return { ...product, store: store ? { ...store, distanceKm } : undefined, distanceKm };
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

