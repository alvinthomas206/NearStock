import { merchantSettings } from '@/lib/firebase/merchant-modules';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminDb } from '@/lib/firebase/admin';
import { verifyBearer } from '@/lib/firebase/server-auth';
import { balanceOf, InventoryError, moveStock } from '@/lib/inventory';
import { writeStockMovement } from '@/lib/firebase/inventory-server';
import type { Product } from '@/lib/types';

const docId = z.string().min(1).max(160).regex(/^[A-Za-z0-9_-]+$/);
const unitCount = z.number().int().min(0).max(1_000_000);
const price = z.number().min(0).max(10_000_000);
const brief = z.string().trim().max(150);
const fields = z.object({
  name: brief.min(1), category: brief.min(1), subcategory: brief.optional(), brand: brief.optional(),
  description: z.string().trim().max(3000).default(''), sku: brief.optional(), barcode: brief.optional(),
  unit: brief.optional(), hsn: z.string().trim().regex(/^\d{0,8}$/).optional(),
  gstRateBps: z.number().int().min(0).max(10000).optional(), taxInclusive: z.boolean().optional(),
  price, wholesalePrice: price.optional(), variant: brief.optional(),
  stockVisibility: z.enum(['PRIVATE', 'STATUS', 'QUANTITY']).default('QUANTITY'),
  lowStockThreshold: unitCount.default(3),
  image: z.union([z.literal(''), z.string().url().regex(/^https:\/\//).max(1500)]).optional(),
  requiresPrescription: z.boolean().default(false),
});
const choices = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), requestId: z.string().uuid(), storeId: docId, stock: unitCount, product: fields }),
  z.object({ action: z.literal('edit'), productId: docId, updates: fields.partial().extend({ isActive: z.boolean().optional(), wholesalePrice: price.nullable().optional() }) }),
  z.object({
    action: z.literal('stock'), productId: docId, requestId: z.string().uuid(),
    reason: z.enum(['COUNT', 'RECEIPT', 'DAMAGE', 'TRANSFER', 'RETURN']),
    quantity: unitCount, expectedOnHand: unitCount.optional(), destinationId: docId.optional(),
  }),
]);

function errorResponse(error: unknown) {
  if (error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error('Inventory request failed', error);
  return NextResponse.json({ error: 'Inventory could not be saved.' }, { status: 500 });
}

export async function GET(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Inventory unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
  const productId = docId.safeParse(new URL(request.url).searchParams.get('productId'));
  if (!productId.success) return NextResponse.json({ error: 'Invalid product.' }, { status: 400 });
  try {
    const ref = db.collection('products').doc(productId.data);
    const product = await ref.get();
    if (!product.exists) throw new InventoryError('Product unavailable.', 404);
    const store = await db.collection('stores').doc(product.get('storeId')).get();
    if (store.get('ownerId') !== actor.uid) throw new InventoryError('Product unavailable.', 404);
    const rows = await ref.collection('movements').orderBy('at', 'desc').limit(50).get();
    return NextResponse.json({ movements: rows.docs.map((row) => row.data()) });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  const db = adminDb;
  if (!db) return NextResponse.json({ error: 'Inventory unavailable' }, { status: 503 });
  const actor = await verifyBearer(request);
  if (!actor) return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
  const input = choices.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: input.error.issues[0]?.message || 'Invalid inventory request.' }, { status: 400 });
  const data = input.data;
  const at = new Date().toISOString();

  try {
    const product = await db.runTransaction(async (tx) => {
      const ref = db.collection('products').doc(data.action === 'create' ? `prod-${data.requestId}` : data.productId);
      const snapshot = await tx.get(ref);
      const product = snapshot.data() as Product | undefined;
      const storeId = data.action === 'create' ? data.storeId : product?.storeId;
      if (!storeId) throw new InventoryError('Product unavailable.', 404);
      const [store, review] = await Promise.all([
        tx.get(db.collection('stores').doc(storeId)),
        tx.get(db.collection('merchantReviews').doc(actor.uid)),
      ]);
      if (store.get('ownerId') !== actor.uid || store.get('status') !== 'APPROVED' || review.get('status') !== 'APPROVED') {
        throw new InventoryError('Approved access to this branch is required.', 403);
      }

      const config = await merchantSettings(db, actor.uid, tx);
      if (data.action === 'stock') {
        const feature = { COUNT: 'adjustment', RECEIPT: 'stockIn', DAMAGE: 'stockOut', RETURN: 'stockIn', TRANSFER: 'transfer' } as const;
        if (!config.enabled[feature[data.reason]]) throw new InventoryError('This stock action is disabled in Merchant Settings.', 403);
      }
      if (data.action === 'create') {
        if (product) {
          if (product.storeId !== storeId) throw new InventoryError('Product request is already in use.');
          return product;
        }
        const empty = { onHand: 0, reserved: 0, stock: 0 };
        const next = moveStock(empty, data.stock);
        const created = { ...data.product, pricePaise: Math.round(data.product.price * 100), ...next, id: ref.id, storeId, isActive: true, updatedAt: at };
        tx.create(ref, created);
        tx.create(ref.collection('movements').doc(data.requestId), {
          id: data.requestId, kind: 'OPENING', actorUid: actor.uid, productId: ref.id,
          at, before: empty, after: next, onHandDelta: data.stock, reservedDelta: 0,
        });
        return created;
      }
      if (!product) throw new InventoryError('Product unavailable.', 404);
      if (data.action === 'edit') {
        const { wholesalePrice, ...updates } = data.updates;
        const next = { ...updates, ...(updates.price !== undefined ? { pricePaise: Math.round(updates.price * 100) } : {}), ...(wholesalePrice !== undefined ? { wholesalePrice } : {}), updatedAt: at };
        tx.update(ref, next);
        return { ...product, ...next };
      }

      const move = ref.collection('movements').doc(data.requestId);
      const prior = await tx.get(move);
      const fingerprint = JSON.stringify([data.reason, data.quantity, data.expectedOnHand ?? null, data.destinationId ?? null]);
      if (prior.exists) {
        if (prior.get('fingerprint') !== fingerprint) throw new InventoryError('Stock request ID is already in use.');
        return product;
      }
      const before = balanceOf(product);
      if (data.reason === 'COUNT' && data.expectedOnHand !== before.onHand) {
        throw new InventoryError('Stock changed while you were editing. Review the latest count and try again.');
      }
      if (data.reason !== 'COUNT' && data.quantity === 0) throw new InventoryError('Enter at least one unit.', 400);
      const delta = data.reason === 'COUNT' ? data.quantity - before.onHand :
        data.reason === 'DAMAGE' || data.reason === 'TRANSFER' ? -data.quantity : data.quantity;
      const after = moveStock(before, delta);
      const event = { id: data.requestId, actorUid: actor.uid, kind: data.reason, at, fingerprint };
      if (data.reason === 'TRANSFER') {
        if (!data.destinationId || data.destinationId === ref.id) throw new InventoryError('Select a destination product.', 400);
        const target = await tx.get(db.collection('products').doc(data.destinationId));
        const targetProduct = target.data() as Product | undefined;
        if (!targetProduct || targetProduct.storeId === storeId || !product.sku || product.sku !== targetProduct.sku ||
          (product.variant ?? '') !== (targetProduct.variant ?? '')) {
          throw new InventoryError('Choose the same SKU and variant at another branch.');
        }
        const targetStore = await tx.get(db.collection('stores').doc(targetProduct.storeId));
        if (targetStore.get('ownerId') !== actor.uid || targetStore.get('status') !== 'APPROVED') {
          throw new InventoryError('Destination branch unavailable.', 403);
        }
        const targetBefore = balanceOf(targetProduct);
        writeStockMovement(tx, target.ref, { ...event, kind: 'TRANSFER_IN', sourceId: ref.id }, targetBefore, moveStock(targetBefore, data.quantity));
      }
      writeStockMovement(tx, ref, { ...event, ...(data.destinationId ? { sourceId: data.destinationId } : {}) }, before, after,
        config.enabled.lowStock ? { threshold: product.lowStockThreshold ?? 3, ownerId: actor.uid, name: product.name } : undefined);
      return { ...product, ...after, updatedAt: at };
    });
    return NextResponse.json({ product });
  } catch (error) { return errorResponse(error); }
}
