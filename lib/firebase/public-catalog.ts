import { adminDb } from './admin';
import { balanceOf, getAvailability } from '../inventory';
import { hasVerifiedStorePin } from '../maps';
import type { Product, Store } from '../types';

export async function loadPublicCatalog() {
  if (!adminDb) throw new Error('Catalogue service unavailable');
  const [storesSnap, productsSnap, reviews] = await Promise.all([
    adminDb.collection('stores').where('status', '==', 'APPROVED').get(),
    adminDb.collection('products').where('isActive', '==', true).get(),
    adminDb.collection('merchantReviews').where('status', '==', 'APPROVED').get(),
  ]);
  const approvedOwners = new Set(reviews.docs.filter((doc) => doc.data().isTrial !== true).map((doc) => doc.id));
  const stores = storesSnap.docs.flatMap((doc) => {
    const s = doc.data() as Store;
    if (s.discoverable === false || !approvedOwners.has(s.ownerId)) return [];
    const { name, category, address, formattedAddress, googlePlaceId, lat, lng, phone,
      openingHours, isOpen, image, description, pickupInstructions } = s;
    return [{ id: doc.id, name, category, address, formattedAddress, googlePlaceId, phone,
      ...(hasVerifiedStorePin(s) ? { lat, lng, googleMapsLink: s.googleMapsLink, locationVerifiedAt: s.locationVerifiedAt } : {}),
      openingHours, isOpen, image, description, pickupInstructions, status: 'APPROVED' as const }];
  });
  const visibleStoreIds = new Set(stores.map((store) => store.id));
  const products = productsSnap.docs.flatMap((doc) => {
    const p = doc.data() as Product;
    if (!visibleStoreIds.has(p.storeId) || p.stockVisibility === 'PRIVATE') return [];
    let stock: number;
    try { stock = balanceOf(p).stock; } catch { return []; }
    const stockVisibility = p.stockVisibility ?? 'QUANTITY';
    const availability = getAvailability({ stock, lowStockThreshold: p.lowStockThreshold });
    const { name, category, subcategory, brand, description, price, storeId,
      image, requiresPrescription, updatedAt } = p;
    return [{ id: doc.id, name, category, subcategory, brand, description, price, ...(stockVisibility === 'QUANTITY' ? { stock } : {}),
      stockVisibility, availability, variant: p.variant, storeId, image, requiresPrescription, updatedAt, isActive: true }];
  });
  return { stores, products };
}
