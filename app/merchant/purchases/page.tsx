'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { firebaseCommand } from '@/lib/firebase/services';
import { formatMoney, parsePaise } from '@/lib/pos';
import { useApp } from '@/lib/store';
import type { Party, PurchaseOrder } from '@/lib/trade';

const select = 'block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-2 text-sm';
type Draft = { productId: string; quantity: string; unitCost: string; gst: string };

export default function PurchasesPage() {
  const { settings: { enabled } } = useMerchantModules();
  const { user, stores, products } = useApp();
  const router = useRouter();
  const branches = stores.filter((store) => store.ownerId === user?.id && store.status === 'APPROVED');
  const [chosen, setChosen] = useState('');
  const branch = branches.find((store) => store.id === chosen) ?? branches[0];
  const branchId = branch?.id;
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<Party[]>([]);
  const [lines, setLines] = useState<Draft[]>([]);
  const [productId, setProductId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const retry = useRef<{ key: string; id: string }>(undefined);

  useEffect(() => {
    let live = true;
    if (user?.id) firebaseCommand<{ parties: Party[] }>('/api/merchant/parties?kind=suppliers')
      .then(({ parties }) => { if (live) setSuppliers(parties.filter((party) => party.active)); })
      .catch(() => { if (live) setError('Could not load suppliers.'); });
    return () => { live = false; };
  }, [user?.id]);
  useEffect(() => {
    let live = true;
    setOrders([]);
    if (branchId) firebaseCommand<{ orders: PurchaseOrder[] }>(`/api/merchant/purchases?storeId=${encodeURIComponent(branchId)}`)
      .then(({ orders }) => { if (live) setOrders(orders); })
      .catch(() => { if (live) setError('Could not load purchase orders.'); });
    return () => { live = false; };
  }, [branchId]);
  const branchProducts = products.filter((item) => item.storeId === branchId && item.isActive);

  return <div className="space-y-5">
    <header><h1 className="text-3xl font-bold tracking-tight">Purchases</h1>
      <p className="mt-1 text-sm text-slate-600">Order from suppliers, receive inventory, and track bills and payments.</p></header>
    <label className="block max-w-sm space-y-1 text-sm font-medium">Branch or warehouse
      <select className={select} value={branchId ?? ''} onChange={(event) => { setChosen(event.target.value); setLines([]); setProductId(''); setError(''); }}>
        {!branches.length && <option value="">No approved locations</option>}
        {branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <div className="grid gap-4 xl:grid-cols-[1.2fr_.8fr]">
      {enabled.purchases && <Card className="space-y-4">
        <h2 className="font-bold">New purchase order</h2>
        {!suppliers.length && <p className="text-sm text-slate-600">Before ordering, <Link href="/merchant/suppliers" className="font-semibold text-brand-teal underline">add a supplier</Link>.</p>}
        <form className="space-y-4" onSubmit={async (event) => {
          event.preventDefault();
          if (!branchId || busy) return;
          const values = new FormData(event.currentTarget);
          const entries = lines.map((line) => ({ productId: line.productId, quantity: Number(line.quantity),
            unitCostPaise: parsePaise(line.unitCost), gstRateBps: parsePaise(line.gst || '0') }));
          if (!entries.length || entries.some((line) => line.unitCostPaise === null || line.gstRateBps === null)) {
            setError('Enter an item, quantity, unit cost, and valid tax rate.'); return;
          }
          const payload = { action: 'ORDER', storeId: branchId, supplierId: values.get('supplier'),
            taxMode: values.get('tax'), note: values.get('note'), lines: entries };
          const key = JSON.stringify(payload);
          if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
          setBusy(true);
          setError('');
          try {
            const result = await firebaseCommand<{ orderId: string }>('/api/merchant/purchases', 'POST', { ...payload, requestId: retry.current.id });
            router.push(`/merchant/purchases/${result.orderId}?branch=${encodeURIComponent(branchId)}`);
          } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save purchase order.'); setBusy(false); }
        }}>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">Supplier<select className={select} name="supplier" required><option value="">Choose supplier</option>
              {suppliers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="text-sm">Tax treatment<select className={select} name="tax"><option value="LOCAL">CGST + SGST</option><option value="INTERSTATE">IGST</option></select></label>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-sm">Product<select className={select} value={productId} onChange={(event) => setProductId(event.target.value)}>
              <option value="">Select an item</option>
              {branchProducts.filter((item) => !lines.some((line) => line.productId === item.id)).map((item) => (
                <option key={item.id} value={item.id}>{item.name}{item.sku ? ` · ${item.sku}` : ''}</option>))}
            </select></label>
            <Button type="button" variant="outline" disabled={!productId} onClick={() => {
              const product = branchProducts.find((item) => item.id === productId);
              if (!product) return;
              setLines((previous) => [...previous, { productId, quantity: '1', unitCost: '', gst: String((product.gstRateBps ?? 0) / 100) }]);
              setProductId('');
            }}>Add line</Button>
          </div>
          {!branchProducts.length && <p className="text-sm text-slate-600">Add a product to this branch in <Link href="/merchant/products" className="font-semibold text-brand-teal underline">Products</Link>.</p>}
          {lines.map((line) => <div key={line.productId} className="space-y-2 rounded-xl border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-2 text-sm"><strong>{branchProducts.find((item) => item.id === line.productId)?.name}</strong>
              <button type="button" className="min-h-9 text-rose-700 hover:underline" onClick={() => setLines((previous) => previous.filter((item) => item.productId !== line.productId))}>Remove</button></div>
            <div className="grid grid-cols-3 gap-2">
              {([['quantity', 'Quantity'], ['unitCost', 'Unit cost before GST (₹)'], ['gst', 'GST %']] as const).map(([key, label]) => <label className="min-w-0 text-xs" key={key}>{label}
                <Input type="number" min={key === 'quantity' ? 1 : 0} max={key === 'gst' ? 100 : undefined} step={key === 'quantity' ? 1 : '0.01'} required value={line[key]}
                  onChange={(event) => setLines((previous) => previous.map((item) => item.productId === line.productId ? { ...item, [key]: event.target.value } : item))} />
              </label>)}
            </div>
          </div>)}
          <label className="block text-sm">Order note<Input name="note" maxLength={300} /></label>
          <Button type="submit" variant="teal" isLoading={busy} disabled={!lines.length}>Save purchase order</Button>
        </form>
      </Card>}
      <Card className="space-y-2">
        <h2 className="font-bold">Recent purchase orders</h2>
        {!orders.length && <p className="text-sm text-slate-600">No purchase orders for this location.</p>}
        <ul className="divide-y divide-slate-100">{orders.map((order) => <li key={order.id}>
          <Link className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-3 text-sm hover:bg-teal-50" href={`/merchant/purchases/${order.id}?branch=${encodeURIComponent(order.storeId)}`}>
            <span><strong className="block">{order.supplierName}</strong><span className="text-xs text-slate-600">{order.status} · {new Date(order.at).toLocaleDateString('en-IN')}</span></span>
            <strong>{formatMoney(order.totals.totalPaise)}</strong>
          </Link>
        </li>)}</ul>
      </Card>
    </div>
  </div>;
}
