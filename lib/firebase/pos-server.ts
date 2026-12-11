import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { adminDb } from './admin';
import { verifyBearer } from './server-auth';
import { InventoryError } from '../inventory';
import { PosError, TENDERS } from '../pos';

export const identifier = z.string().min(1).max(180).regex(/^[A-Za-z0-9_-]+$/);
export const paise = z.number().int().min(0).max(10_000_000_000);
export const payment = z.object({
  method: z.enum(TENDERS), amountPaise: paise.min(1), reference: z.string().trim().max(120).optional(),
});
export const prefix = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,12}$/);

export async function access(request: Request) {
  const db = adminDb;
  if (!db) throw new PosError('Billing service is unavailable.', 503);
  const actor = await verifyBearer(request);
  if (!actor) throw new PosError('Sign in to continue.', 401);
  return { db, uid: actor.uid };
}

export async function verifyBranch(db: NonNullable<typeof adminDb>, uid: string, storeId: string, tx?: Transaction, allowWarehouse = false) {
  const store = db.collection('stores').doc(storeId);
  const review = db.collection('merchantReviews').doc(uid);
  const [branch, approval] = tx ? await Promise.all([tx.get(store), tx.get(review)])
    : await Promise.all([store.get(), review.get()]);
  if (branch.get('ownerId') !== uid || branch.get('status') !== 'APPROVED' ||
    (!allowWarehouse && branch.get('locationType') === 'WAREHOUSE') || approval.get('status') !== 'APPROVED') {
    throw new PosError('Approved access to this store is required.', 403);
  }
  return branch;
}

export function nextNumber(
  tx: Transaction, snapshot: DocumentSnapshot, prefix: string, day: string
) {
  const current = Number(snapshot.get('last') ?? 0);
  if (!Number.isSafeInteger(current) || current < 0 || current >= 999999) throw new PosError('Document sequence requires review.', 409);
  const next = current + 1;
  tx.set(snapshot.ref, { last: next });
  return `${prefix}-${day.replace(/-/g, '')}-${String(next).padStart(6, '0')}`;
}

export function failure(error: unknown) {
  if (error instanceof PosError || error instanceof InventoryError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error('POS command failed', error);
  return NextResponse.json({ error: 'The billing request could not be completed.' }, { status: 500 });
}
