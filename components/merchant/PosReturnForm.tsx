'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { firebaseCommand } from '@/lib/firebase/services';
import { addAmounts, formatMoney, parsePaise, returnAmounts, tenderTotals, TENDERS, type CreditNote, type Invoice, type Tender } from '@/lib/pos';

const empty = { CASH: '', UPI: '', CARD: '', CREDIT: '' };

export function PosReturnForm({ invoice, notes, onCreated }: {
  invoice: Invoice; notes: CreditNote[]; onCreated: (creditNote: CreditNote) => void;
}) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [tenders, setTenders] = useState<Record<Tender, string>>(empty);
  const [custom, setCustom] = useState(false);
  const [reason, setReason] = useState('');
  const [kind, setKind] = useState<'RETURN' | 'VOID'>('RETURN');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const retry = useRef<{ key: string; id: string }>(undefined);
  if (notes.some((note) => note.kind === 'VOID')) return null;
  const previous = notes.flatMap((note) => note.lines).reduce<Record<string, number>>((all, line) => ({
    ...all, [line.productId]: (all[line.productId] ?? 0) + line.quantity,
  }), {});
  const refundable = invoice.lines.filter((line) => line.quantity > (previous[line.productId] ?? 0));
  if (!refundable.length) return null;
  let mathError = '';
  const lines = refundable.flatMap((line) => {
    const quantity = kind === 'VOID' ? line.quantity : counts[line.productId] ?? 0;
    if (!quantity) return [];
    try {
      return [{ productId: line.productId, quantity, restock: restock[line.productId] ?? false,
        amounts: returnAmounts(line, previous[line.productId] ?? 0, quantity) }];
    } catch (failure) { mathError = failure instanceof Error ? failure.message : 'Invalid return quantity.'; return []; }
  });
  const totals = addAmounts(lines.map((line) => line.amounts));
  const charged = tenderTotals(invoice.payments);
  const credited = tenderTotals(notes.flatMap((note) => note.payments));
  let unallocated = totals.totalPaise;
  const suggested = TENDERS.map((tender) => {
    const amountPaise = Math.min(unallocated, charged[tender] - credited[tender]);
    unallocated -= amountPaise;
    return { method: tender, amountPaise };
  });
  const allocations = custom
    ? TENDERS.map((method) => ({ method, amountPaise: parsePaise(tenders[method] || '0') }))
    : suggested;
  const invalidRefund = allocations.some((payment) => payment.amountPaise === null ||
    payment.amountPaise > charged[payment.method] - credited[payment.method]) ||
    allocations.reduce((total, payment) => total + (payment.amountPaise ?? 0), 0) !== totals.totalPaise;

  return <Card className="space-y-4">
    <h2 className="text-lg font-bold">Return or void sale</h2>
    <p className="text-sm text-slate-600">Post a credit note after returning funds or reducing the customer’s credit balance. Record restock only for sellable units.</p>
    <form className="space-y-4" onSubmit={async (event) => {
      event.preventDefault();
      if (busy || mathError || invalidRefund || !lines.length) return;
      const payload = {
        storeId: invoice.storeId, invoiceId: invoice.id, kind, reason,
        lines: lines.map(({ productId, quantity, restock }) => ({ productId, quantity, restock })),
        payments: allocations.filter((item) => (item.amountPaise ?? 0) > 0),
      };
      const key = JSON.stringify(payload);
      if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
      setBusy(true);
      setError('');
      try {
        const { creditNote } = await firebaseCommand<{ creditNote: CreditNote }>('/api/pos/returns', 'POST', {
          ...payload, requestId: retry.current.id,
        });
        onCreated(creditNote);
        setCounts({});
        setRestock({});
        setKind('RETURN');
        setReason('');
        setCustom(false);
        setTenders(empty);
        retry.current = undefined;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Return could not be posted.');
      } finally { setBusy(false); }
    }}>
      {!notes.length && <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={kind === 'VOID'} onChange={(event) => setKind(event.target.checked ? 'VOID' : 'RETURN')} /> Void the full sale</label>}
      <div className="divide-y divide-slate-100">
        {refundable.map((line) => (
          <div key={line.productId} className="grid items-center gap-3 py-3 sm:grid-cols-[1fr_8rem_9rem]">
            <p className="font-medium">{line.name}<span className="block text-xs text-slate-600">{line.quantity - (previous[line.productId] ?? 0)} returnable</span></p>
            <label className="text-sm">Quantity<Input type="number" min={0} max={line.quantity - (previous[line.productId] ?? 0)} step={1} disabled={kind === 'VOID'} value={kind === 'VOID' ? line.quantity : counts[line.productId] ?? 0} onChange={(event) => setCounts({ ...counts, [line.productId]: Number(event.target.value) })} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={restock[line.productId] ?? false} onChange={(event) => setRestock({ ...restock, [line.productId]: event.target.checked })} /> Restock</label>
          </div>
        ))}
      </div>
      <label className="block text-sm font-medium">Reason<Input value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={300} required /></label>
      <p className="font-semibold">Credit total {formatMoney(totals.totalPaise)}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={custom} onChange={(event) => {
        const enabled = event.target.checked;
        setCustom(enabled);
        if (enabled) setTenders(Object.fromEntries(suggested.map((item) => [item.method, (item.amountPaise / 100).toFixed(2)])) as Record<Tender, string>);
      }} /> Edit refund split</label>
      {custom ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{TENDERS.map((method) => <label key={method} className="text-sm">{method} ₹<Input inputMode="decimal" value={tenders[method]} onChange={(event) => setTenders({ ...tenders, [method]: event.target.value })} /></label>)}</div>
        : <p className="text-sm text-slate-600">{suggested.filter((row) => row.amountPaise > 0).map((row) => `${row.method} ${formatMoney(row.amountPaise)}`).join(' · ')}</p>}
      {(error || mathError || invalidRefund) && <p role="alert" className="text-sm text-rose-700">{error || mathError || 'Check the refund total and remaining tender balances.'}</p>}
      <Button type="submit" variant="teal" isLoading={busy} disabled={!lines.length || invalidRefund || Boolean(mathError)}>{kind === 'VOID' ? 'Void with credit note' : 'Post credit note'}</Button>
    </form>
  </Card>;
}
