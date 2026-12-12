import { NextResponse } from 'next/server';
import { z } from 'zod';
import { access, failure } from '@/lib/firebase/pos-server';
import { merchantSettings, moduleSettingsRef } from '@/lib/firebase/merchant-modules';
import { dependencies, HOLD_OPTIONS, modules } from '@/lib/merchant-modules';
import { PosError } from '@/lib/pos';

const options = z.object({
  enabled: z.record(z.enum(modules), z.boolean()),
  preBooking: z.boolean(),
  holdMinutes: z.number().refine((value) => HOLD_OPTIONS.some((option) => value === option)),
  version: z.number().int().nonnegative(),
});

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const review = await db.collection('merchantReviews').doc(uid).get();
    if (review.get('status') !== 'APPROVED') throw new PosError('Approved merchant access is required.', 403);
    return NextResponse.json(await merchantSettings(db, uid), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const input = options.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new PosError('Check the module settings and reservation duration.');
    if (modules.some((module) => input.data.enabled[module] && dependencies(module).some((item) => !input.data.enabled[item]))) {
      throw new PosError('Enable the required dependencies before saving.', 409);
    }
    const settings = await db.runTransaction(async (tx) => {
      const business = db.collection('businesses').doc(uid);
      const [owner, review, previous] = await Promise.all([
        tx.get(business), tx.get(db.collection('merchantReviews').doc(uid)), merchantSettings(db, uid, tx),
      ]);
      if (owner.get('ownerId') !== uid || review.get('status') !== 'APPROVED') throw new PosError('Only the approved business owner can save these settings.', 403);
      if (input.data.version !== previous.version) throw new PosError('Settings changed in another session. Reload and try again.', 409);
      const updated = { ...input.data, version: previous.version + 1 };
      const at = new Date().toISOString();
      const ref = moduleSettingsRef(db, uid);
      tx.set(ref, { ...updated, merchantId: uid, updatedAt: at, ...(previous.version === 0 ? { createdAt: at } : {}) }, { merge: true });
      tx.create(business.collection('moduleAudit').doc(String(updated.version)), { actorId: uid, at, previous, updated });
      return updated;
    });
    return NextResponse.json(settings);
  } catch (error) { return failure(error); }
}
