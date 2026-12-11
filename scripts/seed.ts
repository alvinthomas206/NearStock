import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  INITIAL_STORES,
  INITIAL_PRODUCTS,
} from '../lib/mock-data';

const emulator = process.env.FIRESTORE_EMULATOR_HOST ?? '';
const projectId = process.env.FIREBASE_PROJECT_ID ?? '';
if (!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(emulator) || !projectId.startsWith('demo-')) {
  throw new Error('Demo data can only be seeded into a local Firestore emulator with a demo- project ID.');
}
if (!getApps().length) initializeApp({ projectId });

async function seedDatabase() {
  console.log('🚀 Starting NearStock Store & Product Catalog Seeding...');

  try {
    const db = getFirestore();

    // 1. Seed 3 Pharmacies
    console.log('🏬 Seeding Pharmacies...');
    for (const store of INITIAL_STORES) {
      await db.collection('stores').doc(store.id).set(store, { merge: true });
      console.log(` - ${store.name} (${store.formattedAddress})`);
    }

    // 2. Seed Pharmacy Products
    console.log('💊 Seeding Product Inventory...');
    for (const product of INITIAL_PRODUCTS) {
      await db.collection('products').doc(product.id).set(product, { merge: true });
      console.log(` - ${product.name} (Price: ₹${product.price}, Stock: ${product.stock})`);
    }

    console.log('✅ NearStock Catalog Seeding Completed Successfully!');
  } catch (error) {
    console.error('Demo seeding failed:', error);
    process.exitCode = 1;
  }
}

seedDatabase();
