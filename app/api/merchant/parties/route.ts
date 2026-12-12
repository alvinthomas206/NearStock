import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { access, failure, identifier, paise } from '@/lib/firebase/pos-server';
import { PosError } from '@/lib/pos';
import { phoneKey, type Party } from '@/lib/trade';

const kind = z.enum(['suppliers', 'customers']);
const limited = z.string().trim().max(200).default('');
const details = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(30).regex(/^(?:[+()0-9 .-]{7,30})?$/).refine((value) => !value || /^(?:\d{7,15})$/.test(phoneKey(value))),
  email: z.union([z.literal(''), z.string().trim().toLowerCase().email().max(160)]),
  gstin: z.union([z.literal(''), z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/)]),
  address: limited,
  notes: z.string().trim().max(1000).default(''),
  active: z.boolean().default(true),
  creditLimitPaise: paise.nullable().optional(),
});
const input = z.object({ kind, id: identifier.optional(), requestId: z.string().uuid(), details });
const customerPayment = z.object({
  id: identifier, requestId: z.string().uuid(), amountPaise: paise.min(1),
  method: z.enum(['CASH', 'UPI', 'CARD']), reference: limited,
});
const contacts = (contact?: Pick<Party, 'phone' | 'email' | 'gstin'>) => contact ? [
  contact.phone && 'phone:' + phoneKey(contact.phone),
  contact.email && 'email:' + contact.email.trim().toLowerCase(),
  contact.gstin && 'gstin:' + contact.gstin.trim().toUpperCase(),
].filter(Boolean) : [];

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const query = new URL(request.url).searchParams;
    const type = kind.safeParse(query.get('kind'));
    if (!type.success) throw new PosError('Select suppliers or customers.');
    const [review, business] = await Promise.all([
      db.collection('merchantReviews').doc(uid).get(), db.collection('businesses').doc(uid).get(),
    ]);
    if (review.get('status') !== 'APPROVED' || business.get('ownerId') !== uid || business.get('status') !== 'APPROVED') {
      throw new PosError('Approved merchant access is required.', 403);
    }
    const list = business.ref.collection(type.data);
    const selected = query.get('id');
    if (selected !== null) {
      const id = identifier.safeParse(selected);
      if (!id.success) throw new PosError('Invalid account ID.');
      const party = await list.doc(id.data).get();
      if (!party.exists) throw new PosError('Record not found.', 404);
      const ledger = await party.ref.collection('ledger').orderBy('at', 'desc').limit(75).get();
      return NextResponse.json({ party: party.data(), ledger: ledger.docs.map((entry) => entry.data()) });
    }
    return NextResponse.json({ parties: (await list.orderBy('name').get()).docs.map((record) => record.data()) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const body = input.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new PosError('Enter a valid name, contact details, and credit limit.');
    const { kind, id, requestId, details: values } = body.data;
    const result = await db.runTransaction(async (tx) => {
      const businessRef = db.collection('businesses').doc(uid);
      const [review, business] = await Promise.all([tx.get(db.collection('merchantReviews').doc(uid)), tx.get(businessRef)]);
      if (review.get('status') !== 'APPROVED' || business.get('ownerId') !== uid || business.get('status') !== 'APPROVED') {
        throw new PosError('Approved merchant access is required.', 403);
      }
      const ref = business.ref.collection(kind).doc(id ?? requestId);
      const previous = await tx.get(ref);
      if (id && !previous.exists) throw new PosError('Record not found.', 404);
      if (!id && previous.exists) return previous.data();

      const config = await merchantSettings(db, uid, tx);
      enforceModules(config, kind);
      if (kind === 'customers' && values.creditLimitPaise !== undefined && !config.enabled.credit) enforceModules(config, 'credit');
      const before = contacts(previous.data() as Party | undefined);
      const after = contacts(values);
      const contactRefs = business.ref.collection('partyContacts');
      const keyRef = (value: string) => contactRefs.doc(createHash('sha256').update(kind + ':' + value).digest('hex'));
      const indexes = await Promise.all([...new Set([...before, ...after])].map(async (value) => ({ value, index: await tx.get(keyRef(value)) })));
      for (const { value, index } of indexes) {
        if (after.includes(value) && index.exists && index.get('partyId') !== ref.id) {
          throw new PosError('A record already uses that phone number, email, or GSTIN.', 409);
        }
      }
      const at = new Date().toISOString();
      const { creditLimitPaise, ...record } = values;
      const next: Party = {
        ...record, ...(kind === 'customers' ? { creditLimitPaise: creditLimitPaise === undefined ? previous.get('creditLimitPaise') ?? null : creditLimitPaise } : {}),
        id: ref.id, balancePaise: previous.get('balancePaise') ?? 0,
      };
      for (const { value, index } of indexes) {
        if (after.includes(value)) tx.set(index.ref, { partyId: ref.id });
        else if (index.get('partyId') === ref.id) tx.delete(index.ref);
      }
      tx.set(ref, { ...next, updatedAt: at, createdAt: previous.get('createdAt') ?? at }, { merge: true });
      return next;
    });
    return NextResponse.json({ party: result });
  } catch (error) { return failure(error); }
}

export async function PATCH(request: Request) {
  try {
    const { db, uid } = await access(request);
    const body = customerPayment.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new PosError('Enter a valid collection amount and payment method.');
    const { id, requestId, amountPaise, method, reference } = body.data;
    const entry = await db.runTransaction(async (tx) => {
      const business = db.collection('businesses').doc(uid);
      const customer = business.collection('customers').doc(id);
      const ref = customer.collection('ledger').doc('collection-' + requestId);
      const [review, company, account, previous] = await Promise.all([
        tx.get(db.collection('merchantReviews').doc(uid)), tx.get(business), tx.get(customer), tx.get(ref),
      ]);
      if (review.get('status') !== 'APPROVED' || company.get('ownerId') !== uid || company.get('status') !== 'APPROVED') {
        throw new PosError('Approved merchant access is required.', 403);
      }
      if (!account.exists) throw new PosError('Customer record not found.', 404);
      if (previous.exists) {
        if (previous.get('amountPaise') !== -amountPaise || previous.get('method') !== method || previous.get('reference') !== reference) {
          throw new PosError('Collection request was already used.', 409);
        }
        return previous.data();
      }
      enforceModules(await merchantSettings(db, uid, tx), 'collections');
      const amountDue = Number(account.get('balancePaise') ?? 0);
      if (amountPaise > amountDue) throw new PosError('Collection exceeds the customer’s outstanding balance.', 409);
      const entry = { id: ref.id, at: new Date().toISOString(), kind: 'COLLECTION', sourceId: requestId,
        amountPaise: -amountPaise, method, reference, postedBy: uid };
      tx.update(customer, { balancePaise: amountDue - amountPaise });
      tx.create(ref, entry);
      return entry;
    });
    return NextResponse.json({ entry });
  } catch (error) { return failure(error); }
}
