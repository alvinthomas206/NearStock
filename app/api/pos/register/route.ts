import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { access, failure, identifier, paise, prefix, verifyBranch } from '@/lib/firebase/pos-server';
import { businessDay, PosError, tenderTotals, type Register } from '@/lib/pos';

const dayInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('OPEN'), storeId: identifier, day: dayInput, openingCashPaise: paise }),
  z.object({ action: z.literal('CLOSE'), storeId: identifier, day: dayInput, countedCashPaise: paise }),
  z.object({ action: z.literal('SETTINGS'), storeId: identifier, invoicePrefix: prefix, receiptWidth: z.enum(['A4', '80MM']) }),
]);

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const storeId = identifier.safeParse(new URL(request.url).searchParams.get('storeId'));
    if (!storeId.success) throw new PosError('Select a branch.');
    const branch = await verifyBranch(db, uid, storeId.data);
    const day = businessDay(new Date());
    const registers = await branch.ref.collection('posRegisters').where('status', '==', 'OPEN').get();
    const open = registers.docs.map((row) => row.data() as Register).sort((a, b) => a.day.localeCompare(b.day));
    const [today, settings] = await Promise.all([branch.ref.collection('posRegisters').doc(day).get(), branch.ref.collection('posConfig').doc('settings').get()]);
    return NextResponse.json({ day, register: today.data() ?? null, open,
      settings: settings.data() ?? { invoicePrefix: 'NS', receiptWidth: 'A4' } });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const result = command.safeParse(await request.json().catch(() => null));
    if (!result.success) throw new PosError('Invalid register command.');
    const data = result.data;
    const now = new Date();
    const today = businessDay(now);
    const response = await db.runTransaction(async (tx) => {
      const branch = await verifyBranch(db, uid, data.storeId, tx);
      if (data.action === 'SETTINGS') {
        enforceModules(await merchantSettings(db, uid, tx), 'pos');
        const settings = { invoicePrefix: data.invoicePrefix, receiptWidth: data.receiptWidth };
        tx.set(branch.ref.collection('posConfig').doc('settings'), settings);
        return { settings };
      }
      const ref = branch.ref.collection('posRegisters').doc(data.day);
      const snap = await tx.get(ref);
      const previous = snap.data() as Register | undefined;
      if (data.action === 'OPEN') {
        enforceModules(await merchantSettings(db, uid, tx), 'pos');
        if (data.day !== today) throw new PosError('The business date changed. Refresh the register.', 409);
        if (previous?.status === 'OPEN' && previous.openingCashPaise === data.openingCashPaise) return { register: previous };
        if (previous) throw new PosError('This day already has a register.', 409);
        const existing = await tx.get(branch.ref.collection('posRegisters').where('status', '==', 'OPEN').limit(1));
        if (!existing.empty) throw new PosError('Close the previous open register first.', 409);
        const register: Register = {
          day: today, openingCashPaise: data.openingCashPaise, cashSalesPaise: 0, cashRefundsPaise: 0,
          totalsByTender: tenderTotals([]), status: 'OPEN',
        };
        tx.create(ref, { ...register, openedBy: uid, openedAt: now.toISOString() });
        return { register };
      }
      if (!previous) throw new PosError('Register does not exist.', 404);
      if (previous.status === 'CLOSED') {
        if (previous.countedCashPaise !== data.countedCashPaise) throw new PosError('Register is already closed.', 409);
        return { register: previous };
      }
      if (Number(snap.get('offlineBatches') ?? 0) > 0) {
        throw new PosError('Sync and release each offline terminal allocation before closing this register.', 409);
      }
      const expectedCashPaise = previous.openingCashPaise + previous.cashSalesPaise - previous.cashRefundsPaise;
      const changes = { status: 'CLOSED' as const, expectedCashPaise, countedCashPaise: data.countedCashPaise,
        variancePaise: data.countedCashPaise - expectedCashPaise, closedAt: now.toISOString(), closedBy: uid };
      tx.update(ref, changes);
      return { register: { ...previous, ...changes } };
    });
    return NextResponse.json(response);
  } catch (error) { return failure(error); }
}
