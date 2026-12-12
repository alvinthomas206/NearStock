'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { firebaseCommand } from '@/lib/firebase/services';
import { businessDay, formatMoney, parsePaise } from '@/lib/pos';
import type { GoodsReceipt, PurchaseEntry, PurchaseOrder, SupplierBill } from '@/lib/trade';

type Detail = { order: PurchaseOrder; receipts: GoodsReceipt[]; invoices: SupplierBill[]; entries: PurchaseEntry[] };
const select = 'block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-2 text-sm';
const day = () => businessDay(new Date());

export default function Page() {
  const params = useParams<{ id: string }>();
  return <Suspense fallback={<p role="status">Loading purchase…</p>}><DetailPage id={params.id} /></Suspense>;
}

function DetailPage({ id }: { id: string }) {
  const { settings: { enabled } } = useMerchantModules();
  const branch = useSearchParams().get('branch') ?? '';
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const retry = useRef<{ key: string; id: string }>(undefined);
  useEffect(() => {
    let active = true;
    if (!branch) { setError('Open this order from Purchases.'); return; }
    firebaseCommand<Detail>(`/api/merchant/purchases?storeId=${encodeURIComponent(branch)}&id=${encodeURIComponent(id)}`)
      .then((result) => { if (active) setDetail(result); })
      .catch((failure) => { if (active) setError(failure instanceof Error ? failure.message : 'Purchase unavailable.'); });
    return () => { active = false; };
  }, [branch, id, version]);

  async function submit(event: React.FormEvent<HTMLFormElement>, action: string, more: (fields: FormData) => object) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const payload = { action, storeId: branch, orderId: id, ...more(fields) };
    const key = JSON.stringify(payload);
    if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await firebaseCommand('/api/merchant/purchases', 'POST', { ...payload, requestId: retry.current.id });
      form.reset();
      retry.current = undefined;
      setNotice('Purchase record saved.');
      setVersion((value) => value + 1);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Purchase change failed.'); }
    finally { setBusy(false); }
  }

  if (!detail) return <p role={error ? 'alert' : 'status'}>{error || 'Loading purchase…'}</p>;
  const { order, receipts, invoices, entries } = detail;
  const remaining = order.lines.filter((item) => item.quantity > (order.received[item.productId] ?? 0));
  const itemEntries = (fields: FormData, keys: string[]) => keys.map((productId) => ({
    productId, quantity: Number(fields.get(productId) ?? 0),
  })).filter((item) => item.quantity > 0);

  return <div className="max-w-4xl space-y-5">
    <Link href="/merchant/purchases" className="text-sm font-semibold text-brand-teal underline">Back to purchases</Link>
    <header><h1 className="text-3xl font-bold tracking-tight">{order.supplierName}</h1>
      <p className="text-sm text-slate-600">Purchase order · {order.status} · {formatMoney(order.totals.totalPaise)}</p>{order.note && <p className="mt-1 text-sm">{order.note}</p>}</header>
    {notice && <p role="status" className="rounded-xl bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <Card className="space-y-3">
      <h2 className="font-bold">Ordered products</h2>
      <ul className="divide-y divide-slate-100">{order.lines.map((line) => <li key={line.productId} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
        <strong>{line.name}</strong><span>{order.received[line.productId] ?? 0} / {line.quantity} received · {formatMoney(line.unitCostPaise)} each</span>
      </li>)}</ul>
      {enabled.grn && !!remaining.length && <form className="space-y-3 border-t border-slate-200 pt-3" onSubmit={(event) => void submit(event, 'RECEIVE', (fields) => ({
        note: fields.get('note'), lines: itemEntries(fields, remaining.map((item) => item.productId)),
      }))}>
        <h3 className="font-semibold">Receive goods</h3>
        <div className="grid gap-2 sm:grid-cols-2">{remaining.map((line) => <label key={line.productId} className="text-sm">{line.name}
          <Input type="number" name={line.productId} min={0} step={1} max={line.quantity - (order.received[line.productId] ?? 0)} placeholder="Units received" />
        </label>)}</div>
        <label className="block text-sm">Receipt note<Input name="note" maxLength={300} /></label>
        <Button type="submit" variant="teal" isLoading={busy}>Post receipt</Button>
      </form>}
    </Card>
    <Card className="space-y-3">
      <h2 className="font-bold">Goods receipts</h2>
      {!receipts.length && <p className="text-sm text-slate-600">No goods received yet.</p>}
      {receipts.map((receipt) => <section key={receipt.id} className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm">
        <p><strong>{new Date(receipt.at).toLocaleDateString('en-IN')}</strong> · {formatMoney(receipt.totals.totalPaise)} · {receipt.lines.map((line) => `${line.name} × ${line.quantity}`).join(', ')}</p>
        {receipt.invoiceId ? <p className="text-teal-700">Supplier invoice posted</p> : enabled.purchaseRegister && <form className="grid items-end gap-2 sm:grid-cols-3" onSubmit={(event) => void submit(event, 'INVOICE', (fields) => ({
          receiptId: receipt.id, reference: fields.get('reference'), date: fields.get('date'),
        }))}>
          <label>Supplier invoice number<Input name="reference" maxLength={150} required /></label>
          <label>Invoice date<Input name="date" type="date" defaultValue={day()} required /></label>
          <Button type="submit" variant="teal" isLoading={busy}>Post supplier invoice</Button>
        </form>}
      </section>)}
    </Card>
    <Card className="space-y-3">
      <h2 className="font-bold">Supplier invoices</h2>
      {!invoices.length && <p className="text-sm text-slate-600">No supplier invoices posted.</p>}
      {invoices.map((invoice) => {
        const receipt = receipts.find((item) => item.id === invoice.receiptId);
        const returnable = receipt?.lines.filter((line) => line.quantity > (invoice.returned[line.productId] ?? 0)) ?? [];
        return <section key={invoice.id} className="space-y-3 rounded-xl border border-slate-200 p-3">
          <p className="text-sm font-semibold">{invoice.reference} · {invoice.date}</p>
          <p className="text-sm text-slate-600">{formatMoney(invoice.totals.totalPaise)} billed · {formatMoney(invoice.paidPaise)} paid · {formatMoney(Math.abs(invoice.balancePaise))} {invoice.balancePaise < 0 ? 'supplier credit' : 'outstanding'}</p>
          {enabled.purchaseRegister && invoice.balancePaise > 0 && <details><summary className="cursor-pointer text-sm font-semibold text-brand-teal">Record supplier payment</summary>
            <form className="mt-2 grid items-end gap-2 sm:grid-cols-2" onSubmit={(event) => void submit(event, 'PAY', (fields) => ({
              invoiceId: invoice.id, amountPaise: parsePaise(String(fields.get('amount') ?? '')), method: fields.get('method'), reference: fields.get('reference'),
            }))}>
              <label className="text-sm">Amount (₹)<Input required name="amount" inputMode="decimal" /></label>
              <label className="text-sm">Method<select name="method" className={select}><option>BANK</option><option>CASH</option><option>UPI</option><option>CARD</option></select></label>
              <label className="text-sm">Payment reference<Input name="reference" maxLength={300} /></label>
              <Button type="submit" variant="outline" isLoading={busy}>Record payment</Button>
            </form>
          </details>}
          {enabled.purchaseReturns && !!returnable.length && <details><summary className="cursor-pointer text-sm font-semibold text-brand-teal">Return goods to supplier</summary>
            <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(event) => void submit(event, 'RETURN', (fields) => ({
              invoiceId: invoice.id, note: fields.get('note'), lines: itemEntries(fields, returnable.map((item) => item.productId)),
            }))}>
              {returnable.map((line) => <label className="text-sm" key={line.productId}>{line.name}
                <Input name={line.productId} type="number" min={0} step={1} max={line.quantity - (invoice.returned[line.productId] ?? 0)} placeholder="Units returned" /></label>)}
              <label className="text-sm sm:col-span-2">Return reason<Input required name="note" minLength={3} maxLength={300} /></label>
              <Button type="submit" variant="outline" isLoading={busy}>Post return</Button>
            </form>
          </details>}
        </section>;
      })}
    </Card>
    {!!entries.length && <Card><h2 className="mb-2 font-bold">Payments and returns</h2><ul className="divide-y divide-slate-100">{entries.map((entry) => <li key={entry.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
      <span>{entry.kind === 'SUPPLIER_PAYMENT' ? 'Payment' : 'Return'} · {entry.reference}</span><strong>{formatMoney(Math.abs(entry.amountPaise))}</strong>
    </li>)}</ul></Card>}
  </div>;
}
