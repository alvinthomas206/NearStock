'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/lib/store';
import { firebaseCommand } from '@/lib/firebase/services';
import { formatDateTime } from '@/lib/utils';
import { balanceOf } from '@/lib/inventory';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';

type Reason = 'COUNT' | 'RECEIPT' | 'DAMAGE' | 'TRANSFER' | 'RETURN';
type Movement = { id: string; kind: string; at: string; onHandDelta: number; reservedDelta: number };
const control = 'h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm';

export default function InventoryPage() {
  const { settings: { enabled } } = useMerchantModules();
  const { user, stores, products, moveInventory } = useApp();
  const [branch, setBranch] = useState('');
  const [selected, setSelected] = useState('');
  const actions = [
    ['RECEIPT','Receive stock','stockIn'], ['RETURN','Receive returned units','stockIn'], ['DAMAGE','Remove damaged units','stockOut'],
    ['COUNT','Correct physical count','adjustment'], ['TRANSFER','Transfer to another branch','transfer'],
  ] as const;
  const availableActions = actions.filter(([, , module]) => enabled[module]);
  const [selectedReason, setReason] = useState<Reason>('RECEIPT');
  const reason = availableActions.find(([value]) => value === selectedReason)?.[0] ?? availableActions[0]?.[0] ?? 'COUNT';
  const [quantity, setQuantity] = useState('');
  const [destinationId, setDestinationId] = useState('');
  const [countBaseline, setCountBaseline] = useState<number>();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Movement[]>([]);
  const [historyState, setHistoryState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [historyVersion, setHistoryVersion] = useState(0);
  const request = useRef<{ id: string; command: string }>(undefined);
  const branches = stores.filter((store) => store.ownerId === user?.id && store.status === 'APPROVED');
  const branchId = branches.find((store) => store.id === branch)?.id ?? branches[0]?.id;
  const branchProducts = products.filter((product) => product.storeId === branchId);
  const product = branchProducts.find((item) => item.id === selected);
  const balance = product ? balanceOf(product) : null;
  const destinations = product?.sku ? products.filter((item) => item.sku === product.sku &&
    (item.variant ?? '') === (product.variant ?? '') && item.storeId !== branchId &&
    branches.some((store) => store.id === item.storeId)) : [];

  useEffect(() => {
    if (!selected) return;
    let active = true;
    setHistoryState('loading');
    firebaseCommand<{ movements: Movement[] }>(`/api/inventory?productId=${encodeURIComponent(selected)}`)
      .then(({ movements }) => { if (active) { setHistory(movements); setHistoryState('ready'); } })
      .catch(() => { if (active) setHistoryState('error'); });
    return () => { active = false; };
  }, [selected, historyVersion]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!product || busy) return;
    const command = {
      productId: product.id, reason, quantity: Number(quantity),
      ...(reason === 'COUNT' ? { expectedOnHand: countBaseline } : {}),
      ...(reason === 'TRANSFER' ? { destinationId } : {}),
    };
    const serialized = JSON.stringify(command);
    if (request.current?.command !== serialized) request.current = { command: serialized, id: crypto.randomUUID() };
    setError('');
    setSaved('');
    setBusy(true);
    try {
      await moveInventory({ ...command, requestId: request.current.id });
      setSaved('Stock movement recorded.');
      setQuantity('');
      request.current = undefined;
      setCountBaseline(undefined);
      setHistoryVersion((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update stock.');
      if (reason === 'COUNT') { setQuantity(''); setCountBaseline(undefined); }
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div><h1 className="text-3xl font-bold tracking-tight">Inventory</h1><p className="mt-1 text-sm text-slate-600">Track physical units, reservations, and available stock by branch.</p></div>
        <Link className="font-semibold text-brand-teal hover:underline" href="/merchant/branches">Manage branches</Link>
      </header>
      <label className="block max-w-sm space-y-1 text-sm font-semibold">Branch
        <select className={control} value={branchId ?? ''} onChange={(event) => { setBranch(event.target.value); setSelected(''); setQuantity(''); }}>
          {!branches.length && <option value="">No approved branches</option>}
          {branches.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
        </select>
      </label>
      <div className="grid gap-5 lg:grid-cols-[1fr_0.9fr]">
        <Card className="overflow-hidden p-0">
          <h2 className="p-4 font-bold">Branch products</h2>
          {branchProducts.length ? (
            <div className="divide-y divide-slate-100 border-t border-slate-100">
              {branchProducts.map((item) => {
                const current = balanceOf(item);
                return (
                  <button key={item.id} type="button" aria-pressed={selected === item.id}
                    onClick={() => { setSelected(item.id); setQuantity(''); setCountBaseline(undefined); setDestinationId(''); setError(''); setSaved(''); }}
                    className={`flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-teal-50 ${selected === item.id ? 'bg-teal-50' : ''}`}>
                    <span><span className="block font-semibold">{item.name}{item.variant ? ` · ${item.variant}` : ''}</span><span className="text-xs text-slate-600">{item.sku || item.category}</span></span>
                    <span className="text-sm font-medium">{current.stock} available</span>
                  </button>
                );
              })}
            </div>
          ) : <p className="px-4 pb-4 text-sm text-slate-600">No products for this branch. <Link className="font-semibold text-brand-teal underline" href="/merchant/products/new">Add a product</Link>.</p>}
        </Card>
        {product && balance && (
          <Card className="space-y-5">
            <h2 className="font-bold">{product.name}</h2>
            <dl className="grid grid-cols-3 gap-2 text-sm">
              {[['On hand', balance.onHand], ['Reserved', balance.reserved], ['Available', balance.stock]].map(([label, count]) => (
                <div key={label} className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-600">{label}</dt><dd className="font-bold">{count}</dd></div>
              ))}
            </dl>
            {availableActions.length > 0 && <form onSubmit={submit} className="space-y-3">
              <label className="block space-y-1 text-sm font-semibold">Movement
                <select className={control} value={reason} onChange={(event) => { setReason(event.target.value as Reason); setQuantity(''); setCountBaseline(undefined); }}>
                  {availableActions.map(([value,label]) => <option value={value} key={value}>{label}</option>)}
                </select>
              </label>
              {reason === 'TRANSFER' && <label className="block space-y-1 text-sm font-semibold">Destination
                <select className={control} required value={destinationId} onChange={(event) => setDestinationId(event.target.value)}>
                  <option value="">{destinations.length ? 'Choose a branch product' : 'No matching SKU at another branch'}</option>
                  {destinations.map((item) => <option key={item.id} value={item.id}>{branches.find((store) => store.id === item.storeId)?.name} · {item.name}</option>)}
                </select>
              </label>}
              <label className="block space-y-1 text-sm font-semibold">{reason === 'COUNT' ? 'Counted units on hand' : 'Units'}
                <Input required type="number" min={reason === 'COUNT' ? 0 : 1} max={1_000_000} step={1} value={quantity}
                  onChange={(event) => { if (reason === 'COUNT' && countBaseline === undefined) setCountBaseline(balance.onHand); setQuantity(event.target.value); }} />
              </label>
              {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
              {saved && <p role="status" className="text-sm text-teal-700">{saved}</p>}
              <Button type="submit" variant="teal" isLoading={busy}>Record movement</Button>
            </form>}
            <section aria-label="Stock history" className="border-t border-slate-200 pt-4">
              <h3 className="font-semibold">Movement history</h3>
              {historyState === 'loading' ? <p role="status" className="mt-2 text-sm">Loading history…</p>
                : historyState === 'error' ? <p role="alert" className="mt-2 text-sm">History unavailable.</p>
                : history.length ? <ul className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto">
                  {history.map((entry) => <li key={entry.id} className="py-2 text-sm">
                    <p className="font-medium">{entry.kind.toLowerCase().replace(/_/g, ' ')}</p>
                    <p className="text-xs text-slate-600">{formatDateTime(entry.at)} · On hand {entry.onHandDelta > 0 ? '+' : ''}{entry.onHandDelta} · Reserved {entry.reservedDelta > 0 ? '+' : ''}{entry.reservedDelta}</p>
                  </li>)}
                </ul> : <p className="mt-2 text-sm text-slate-600">No movements recorded yet.</p>}
            </section>
          </Card>
        )}
      </div>
    </div>
  );
}
