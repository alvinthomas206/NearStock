import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { access, failure, identifier, nextNumber, payment, prefix, verifyBranch } from '@/lib/firebase/pos-server';
import { writeStockMovement } from '@/lib/firebase/inventory-server';
import { balanceOf, moveStock } from '@/lib/inventory';
import { addAmounts, businessDay, PosError, returnAmounts, tenderTotals, TENDERS, type CreditNote, type Invoice, type Register } from '@/lib/pos';
import type { Product } from '@/lib/types';

const input = z.object({
  requestId: z.string().uuid(), storeId: identifier, invoiceId: identifier,
  kind: z.enum(['RETURN', 'VOID']).default('RETURN'),
  reason: z.string().trim().min(3).max(300),
  lines: z.array(z.object({
    productId: identifier, quantity: z.number().int().min(1).max(1000), restock: z.boolean(),
  })).min(1).max(40),
  payments: z.array(payment).max(8).default([]),
});

export async function POST(request: Request) {
  try {
    const { db, uid } = await access(request);
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new PosError('Enter valid return quantities, reason, and refund amounts.');
    const data = parsed.data;
    if (new Set(data.lines.map((line) => line.productId)).size !== data.lines.length) throw new PosError('Use one entry per returned product.');
    const now = new Date();
    const day = businessDay(now);
    const at = now.toISOString();
    const fingerprint = JSON.stringify(data);

    const creditNote = await db.runTransaction(async (tx) => {
      const branch = await verifyBranch(db, uid, data.storeId, tx);
      enforceModules(await merchantSettings(db, uid, tx), 'returns');
      const invoiceRef = branch.ref.collection('posInvoices').doc(data.invoiceId);
      const invoice = (await tx.get(invoiceRef)).data() as Invoice | undefined;
      if (!invoice || invoice.kind !== 'SALE') throw new PosError('Posted sale not found.', 404);
      const noteRef = invoiceRef.collection('creditNotes').doc(data.requestId);
      const previous = await tx.get(noteRef);
      if (previous.exists) {
        if (previous.get('fingerprint') !== fingerprint) throw new PosError('This return request ID is already in use.', 409);
        const { fingerprint: storedFingerprint, ...same } = previous.data()!;
        return same as CreditNote;
      }
      const customerRef = invoice.customerId ? db.collection('businesses').doc(uid).collection('customers').doc(invoice.customerId) : null;
      const customer = customerRef ? await tx.get(customerRef) : null;
      if (customer && !customer.exists) throw new PosError('Customer ledger requires reconciliation.', 409);
      const stateRef = branch.ref.collection('posReturnState').doc(invoice.id);
      const registerRef = branch.ref.collection('posRegisters').doc(day);
      const [state, setting, registerData] = await Promise.all([
        tx.get(stateRef), tx.get(branch.ref.collection('posConfig').doc('settings')), tx.get(registerRef),
      ]);
      const register = registerData.data() as Register | undefined;
      if (!register || register.status !== 'OPEN') throw new PosError('Open today’s cash register before posting a refund or return.', 409);
      if (state.get('voided') === true) throw new PosError('This sale has already been voided.', 409);
      const returned: Record<string, number> = state.get('returnedUnits') ?? {};
      const refunded: Record<typeof TENDERS[number], number> = state.get('refunds') ?? tenderTotals([]);
      const configured = prefix.safeParse(setting.get('invoicePrefix') ?? 'NS');
      if (!configured.success) throw new PosError('Invoice prefix requires review.', 409);
      const sequence = await tx.get(db.collection('businesses').doc(uid).collection('posSequences')
        .doc(`${day}-${configured.data}-CREDIT_NOTE`));
      const sources = new Map(invoice.lines.map((line) => [line.productId, line]));
      if (data.kind === 'VOID' && (Object.values(returned).some(Boolean) ||
        data.lines.length !== sources.size || data.lines.some((line) => sources.get(line.productId)?.quantity !== line.quantity))) {
        throw new PosError('Voiding requires all original quantities and no prior returns.', 409);
      }
      const receipts = data.lines.filter((line) => line.restock);
      const productDocs = await Promise.all(receipts.map((line) => tx.get(db.collection('products').doc(line.productId))));
      const stock = productDocs.map((snapshot, index) => {
        const product = snapshot.data() as Product | undefined;
        if (!product || product.storeId !== branch.id) throw new PosError('The returned product cannot be restocked at this branch.', 409);
        const before = balanceOf(product);
        return { product, ref: snapshot.ref, before, after: moveStock(before, receipts[index].quantity) };
      });
      const lines = data.lines.map((line) => {
        const source = sources.get(line.productId);
        if (!source) throw new PosError('Return contains a product outside the invoice.', 409);
        const count = returned[line.productId] ?? 0;
        const amounts = returnAmounts(source, count, line.quantity);
        returned[line.productId] = count + line.quantity;
        return { ...line, name: source.name, amounts };
      });
      const totals = addAmounts(lines.map((line) => line.amounts));
      const requested = tenderTotals(data.payments);
      const original = tenderTotals(invoice.payments);
      if (Object.values(requested).reduce((sum, value) => sum + value, 0) !== totals.totalPaise) {
        throw new PosError('Refund and credit allocations must equal the return total.', 409);
      }
      if (requested.CASH > register.openingCashPaise + register.cashSalesPaise - register.cashRefundsPaise) {
        throw new PosError('The register does not have enough cash for this refund.', 409);
      }
      for (const method of TENDERS) {
        if (requested[method] + refunded[method] > original[method]) {
          throw new PosError(`The ${method.toLowerCase()} refund exceeds the original tender balance.`, 409);
        }
        refunded[method] += requested[method];
      }

      const number = nextNumber(tx, sequence, configured.data + '-C', day);
      const result: CreditNote = {
        id: noteRef.id, number, invoiceId: invoice.id, invoiceNumber: invoice.number,
        kind: data.kind, reason: data.reason, createdAt: at, day, lines, totals, payments: data.payments,
      };
      tx.create(noteRef, { ...result, fingerprint, postedBy: uid });
      if (customerRef && customer) {
        if (requested.CREDIT) tx.update(customerRef, { balancePaise: Number(customer.get('balancePaise') ?? 0) - requested.CREDIT });
        tx.create(customerRef.collection('ledger').doc('return-' + invoice.id + '-' + noteRef.id), {
          id: 'return-' + invoice.id + '-' + noteRef.id, at, kind: data.kind, sourceId: invoice.id,
          amountPaise: -requested.CREDIT, salePaise: -totals.totalPaise, storeId: branch.id, reference: number,
        });
      }
      tx.set(stateRef, { returnedUnits: returned, refunds: refunded, voided: data.kind === 'VOID' });
      for (const line of stock) {
        writeStockMovement(tx, line.ref, {
          id: `return-${invoice.id}-${noteRef.id}`, sourceId: noteRef.id, actorUid: uid, kind: data.kind, at,
        }, line.before, line.after);
      }
      tx.update(registerRef, {
        cashRefundsPaise: register.cashRefundsPaise + requested.CASH,
        totalsByTender: Object.fromEntries(TENDERS.map((method) => [method, register.totalsByTender[method] - requested[method]])),
      });
      return result;
    });
    return NextResponse.json({ creditNote });
  } catch (error) { return failure(error); }
}
