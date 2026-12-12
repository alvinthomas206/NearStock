import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { access, failure, identifier, verifyBranch } from '@/lib/firebase/pos-server';
import { PosError } from '@/lib/pos';
import { reservationName } from '@/lib/reservation-name';

const code = z.string().regex(/^NSC1\.[a-f0-9]{48}$/);
const session = z.string().uuid();
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('GENERATE') }),
  z.object({ action: z.literal('REQUEST'), storeId: identifier, code, session }),
  z.object({ action: z.literal('DECIDE'), id: identifier, decision: z.enum(['APPROVE', 'REJECT', 'REVOKE']) }),
  z.object({ action: z.literal('STATUS'), storeId: identifier, session }),
  z.object({ action: z.literal('CLAIM'), storeId: identifier, session }),
]);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
type Grant = {
  id: string;
  merchantId: string;
  storeId: string;
  storeName: string;
  state: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVOKED' | 'CLAIMED';
  createdAt: string;
  expiresAt: string;
  customerRecordId?: string;
  approvedName?: string;
};
const effectiveState = (item: Grant, now: string) =>
  (item.state === 'PENDING' || item.state === 'APPROVED') && item.expiresAt <= now ? 'EXPIRED' : item.state;

function customerView(item: Grant, now: string) {
  return { id: item.id, storeName: item.storeName, state: effectiveState(item, now), createdAt: item.createdAt,
    expiresAt: item.expiresAt };
}

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const profile = db.collection('users').doc(uid);
    const [snapshots, receipts] = await Promise.all([
      profile.collection('connectRequests').orderBy('createdAt', 'desc').limit(30).get(),
      profile.collection('connectReceipts').orderBy('createdAt', 'desc').limit(30).get(),
    ]);
    const now = new Date().toISOString();
    return NextResponse.json({ requests: snapshots.docs.map((item) => customerView(item.data() as Grant, now)), receipts: receipts.docs.map((item) => item.data()) },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const parsed = command.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new PosError('Check the Customer Connect request.');
    const data = parsed.data;
    const now = new Date();
    const at = now.toISOString();
    const userRef = db.collection('users').doc(uid);
    const tokens = db.collection('customerConnectTokens');
    const result = await db.runTransaction(async (tx) => {
      if (data.action === 'GENERATE') {
        const active = userRef.collection('connectSettings').doc('activeCode');
        const [profile, previous] = await Promise.all([tx.get(userRef), tx.get(active)]);
        if (profile.get('role') !== 'CUSTOMER' || !reservationName(profile.get('name'))) {
          throw new PosError('A customer profile with a name is required.', 403);
        }
        if (Date.parse(previous.get('issuedAt') ?? '') > now.getTime() - 3000) throw new PosError('Try again in a few seconds.', 429);
        const raw = 'NSC1.' + randomBytes(24).toString('hex');
        const digest = hash(raw);
        const expiresAt = new Date(now.getTime() + 120_000).toISOString();
        const priorHash = previous.get('hash');
        if (typeof priorHash === 'string') tx.delete(tokens.doc(priorHash));
        tx.create(tokens.doc(digest), { uid, expiresAt });
        tx.set(active, { hash: digest, issuedAt: at });
        return { code: raw, expiresAt };
      }

      if (data.action === 'DECIDE') {
        const grantRef = userRef.collection('connectRequests').doc(data.id);
        const grant = (await tx.get(grantRef)).data() as Grant | undefined;
        if (!grant) throw new PosError('Sharing request unavailable.', 404);
        const state = effectiveState(grant, at);
        const next = data.decision === 'APPROVE' ? 'APPROVED' : data.decision === 'REJECT' ? 'REJECTED' : 'REVOKED';
        if (state === next) return { request: customerView(grant, at) };
        if (next === 'REVOKED' ? state !== 'APPROVED' && state !== 'CLAIMED' : state !== 'PENDING') {
          throw new PosError('This sharing request can no longer be changed.', 409);
        }
        const name = next === 'APPROVED' ? reservationName((await tx.get(userRef)).get('name')) : '';
        if (next === 'APPROVED' && !name) throw new PosError('Add a name to your customer profile first.', 409);
        tx.update(grantRef, { state: next, [next.toLowerCase() + 'At']: at, ...(name ? { approvedName: name } : {}) });
        return { request: customerView({ ...grant, state: next }, at) };
      }

      const branch = await verifyBranch(db, uid, data.storeId, tx);
      const sessionId = hash(uid + ':' + data.storeId + ':' + data.session);
      const sessionRef = db.collection('customerConnectSessions').doc(sessionId);
      const existing = await tx.get(sessionRef);
      const grantRef = (customerId: string) => db.collection('users').doc(customerId).collection('connectRequests').doc(sessionId);
      if (data.action === 'REQUEST') {
        const tokenHash = hash(data.code);
        if (existing.exists) {
          if (existing.get('tokenHash') !== tokenHash) throw new PosError('Start a new checkout sharing request.', 409);
          const grant = (await tx.get(grantRef(existing.get('customerId')))).data() as Grant;
          return { state: effectiveState(grant, at) };
        }
        enforceModules(await merchantSettings(db, uid, tx), 'connect');
        const tokenRef = tokens.doc(tokenHash);
        const token = await tx.get(tokenRef);
        const customerId = token.get('uid');
        if (typeof customerId !== 'string' || customerId === uid || token.get('expiresAt') <= at) {
          throw new PosError('This code is expired or has already been used.', 409);
        }
        const grant: Grant = { id: sessionId, merchantId: uid, storeId: data.storeId,
          storeName: String(branch.get('name') || 'NearStock store'), state: 'PENDING',
          createdAt: at, expiresAt: new Date(now.getTime() + 300_000).toISOString() };
        tx.delete(tokenRef);
        tx.create(sessionRef, { customerId, tokenHash });
        tx.create(grantRef(customerId), grant);
        tx.create(db.collection('notifications').doc(), { userId: customerId, title: 'Customer Connect request',
          body: grant.storeName + ' requested your name for checkout.', read: false, createdAt: at, linkUrl: '/profile' });
        return { state: grant.state };
      }

      const customerId = existing.get('customerId');
      if (typeof customerId !== 'string') throw new PosError('Checkout sharing request unavailable.', 404);
      const ref = grantRef(customerId);
      const grant = (await tx.get(ref)).data() as Grant | undefined;
      if (!grant) throw new PosError('Checkout sharing request unavailable.', 404);
      const state = effectiveState(grant, at);
      if (data.action === 'STATUS') return { state };
      if ((state !== 'APPROVED' && state !== 'CLAIMED') || grant.expiresAt <= at) {
        throw new PosError('The customer must approve this active request.', 409);
      }
      enforceModules(await merchantSettings(db, uid, tx), 'connect');
      const id = 'connect-' + hash(uid + ':' + customerId);
      const businessRef = db.collection('businesses').doc(uid);
      const customerRef = businessRef.collection('customers').doc(id);
      const [existingCustomer, profile, business] = await Promise.all([
        tx.get(customerRef), tx.get(db.collection('users').doc(customerId)), tx.get(businessRef),
      ]);
      if (business.get('ownerId') !== uid || business.get('status') !== 'APPROVED') {
        throw new PosError('Approved merchant access is required.', 403);
      }
      const name = reservationName(grant.approvedName);
      if (!name || profile.get('role') !== 'CUSTOMER' || (existingCustomer.exists && existingCustomer.get('active') !== true)) {
        throw new PosError('The customer record is unavailable.', 409);
      }
      const customer = existingCustomer.exists ? { id, name: reservationName(existingCustomer.get('name')) } : { id, name };
      if (!existingCustomer.exists) tx.create(customerRef, { ...customer, phone: '', email: '', gstin: '', address: '',
        notes: '', active: true, balancePaise: 0, creditLimitPaise: null, createdAt: at });
      if (state === 'APPROVED') tx.update(ref, { state: 'CLAIMED', claimedAt: at, customerRecordId: id });
      return { customer, checkoutId: sessionId };
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return failure(error); }
}
