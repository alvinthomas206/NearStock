import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { DocumentReference, Query } from 'firebase-admin/firestore';
import { access, failure, identifier, paise, verifyBranch } from '@/lib/firebase/pos-server';
import { businessDay, PosError, type Invoice, type CreditNote } from '@/lib/pos';
import { expenseAccounts, expenseJournal, legacyPurchaseReturn, purchaseJournal, saleJournal, summarize, supplierPayment, type Expense, type Journal } from '@/lib/accounting';
import type { SupplierBill, PurchaseEntry } from '@/lib/trade';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const expense = z.object({ storeId: identifier, requestId: z.string().uuid(), day: date,
  account: z.enum(expenseAccounts), amount: paise.min(1), method: z.enum(['CASH', 'BANK']),
  reference: z.string().trim().min(3).max(160),
});

async function capped(query: Query, max: number) {
  const results = await query.limit(max + 1).get();
  if (results.size > max) throw new PosError('This report exceeds the current branch history limit.', 422);
  return results.docs;
}

async function children(parents: { ref: DocumentReference }[], read: (parent: DocumentReference) => Promise<Journal[]>) {
  const entries: Journal[] = [];
  for (let index = 0; index < parents.length; index += 20) {
    entries.push(...(await Promise.all(parents.slice(index, index + 20).map(({ ref }) => read(ref)))).flat());
  }
  return entries;
}

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const query = new URL(request.url).searchParams;
    const args = z.object({ storeId: identifier, from: date, to: date }).safeParse(Object.fromEntries(query));
    if (!args.success || args.data.from > args.data.to) throw new PosError('Select a branch and a valid date range.');
    const { storeId, from, to } = args.data;
    const branch = await verifyBranch(db, uid, storeId, undefined, true);
    const match = (day: string) => day >= from && day <= to;
    const [sales, orders, expenses] = await Promise.all([
      capped(branch.ref.collection('posInvoices').where('kind', '==', 'SALE'), 1500),
      capped(branch.ref.collection('purchaseOrders'), 500),
      capped(branch.ref.collection('accountingExpenses').where('day', '>=', from).where('day', '<=', to), 3000),
    ]);
    const [saleEntries, buyEntries] = await Promise.all([
      children(sales, async (ref) => {
        const source = sales.find((row) => row.id === ref.id)!.data() as Invoice;
        if (source.day > to) return [];
        const notes = await capped(ref.collection('creditNotes').where('day', '>=', from).where('day', '<=', to), 100);
        const entries = notes.map((row) => {
          const note = row.data() as CreditNote;
          return saleJournal({ id: `credit:${ref.id}:${row.id}`, day: note.day, reference: note.number }, note.totals, note.payments, true);
        });
        if (match(source.day)) entries.push(saleJournal({ id: `sale:${ref.id}`, day: source.day, reference: source.number }, source.totals, source.payments));
        return entries;
      }),
      children(orders, async (ref) => {
        const [bills, movements] = await Promise.all([
          capped(ref.collection('supplierInvoices').where('date', '>=', from).where('date', '<=', to), 100),
          capped(ref.collection('entries'), 500),
        ]);
        const entries = bills.map((row) => {
          const bill = row.data() as SupplierBill;
          return purchaseJournal({ id: `bill:${ref.id}:${row.id}`, day: bill.date, reference: bill.reference }, bill.totals);
        });
        for (const row of movements) {
          const movement = row.data() as PurchaseEntry;
          const day = businessDay(new Date(movement.at));
          if (!match(day)) continue;
          const identity = { id: `purchase:${ref.id}:${row.id}`, day, reference: movement.reference || row.id };
          if (movement.kind === 'SUPPLIER_PAYMENT') {
            entries.push(supplierPayment(identity, -movement.amountPaise, movement.paymentMethod ?? movement.reference?.split(' · ')[0] ?? 'BANK'));
          } else if (movement.kind === 'SUPPLIER_RETURN') {
            entries.push(movement.totals ? purchaseJournal(identity, movement.totals, true) : legacyPurchaseReturn(identity, -movement.amountPaise));
          }
        }
        return entries;
      }),
    ]);
    const journal = [...saleEntries, ...buyEntries, ...expenses.map((row) => expenseJournal(row.data() as Expense))]
      .sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
    return NextResponse.json(summarize(journal));
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const parsed = expense.safeParse(await request.json().catch(() => null));
    if (!parsed.success || parsed.data.day > businessDay(new Date())) throw new PosError('Enter a valid expense dated today or earlier.');
    const { storeId, requestId, ...fields } = parsed.data;
    const record = { id: requestId, ...fields };
    const fingerprint = JSON.stringify(record);
    await db.runTransaction(async (tx) => {
      const branch = await verifyBranch(db, uid, storeId, tx, true);
      const ref = branch.ref.collection('accountingExpenses').doc(requestId);
      const previous = await tx.get(ref);
      if (previous.exists) {
        if (previous.get('fingerprint') !== fingerprint) throw new PosError('This expense request was already used.', 409);
        return;
      }
      enforceModules(await merchantSettings(db, uid, tx), 'expenses');
      tx.create(ref, { ...record, fingerprint, postedBy: uid, createdAt: new Date().toISOString() });
    });
    return NextResponse.json({ expense: record });
  } catch (error) { return failure(error); }
}
