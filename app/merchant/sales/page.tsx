'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { firebaseCommand } from '@/lib/firebase/services';
import { useApp } from '@/lib/store';
import { formatMoney, type Invoice } from '@/lib/pos';
import { formatDateTime } from '@/lib/utils';

type Row = Pick<Invoice, 'id' | 'number' | 'kind' | 'customerName' | 'createdAt' | 'totals'>;
type Page = { invoices: Row[]; next: string | null };

export default function SalesHistoryPage() {
  const { user, stores } = useApp();
  const branches = stores.filter((store) => store.ownerId === user?.id && store.status === 'APPROVED' && store.locationType !== 'WAREHOUSE');
  const [selected, setSelected] = useState('');
  const storeId = branches.find((store) => store.id === selected)?.id ?? branches[0]?.id;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-bold tracking-tight">Sales &amp; invoices</h1>
          <p className="mt-1 text-sm text-slate-600">Find posted sales, quotations, and proforma documents.</p></div>
        <Link href="/merchant/pos" className="inline-flex min-h-11 items-center rounded-xl bg-brand-teal px-4 font-semibold text-white">Open point of sale</Link>
      </header>
      <label className="block text-sm font-medium">Branch
        <select value={storeId ?? ''} onChange={(event) => setSelected(event.target.value)} className="mt-1 block h-11 rounded-xl border border-slate-200 px-3">
          {!branches.length && <option value="">No approved selling branches</option>}
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
      </label>
      {storeId && <Documents key={storeId} storeId={storeId} />}
    </div>
  );
}

function Documents({ storeId }: { storeId: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const url = `/api/pos/invoices?storeId=${encodeURIComponent(storeId)}`;
  useEffect(() => {
    let active = true;
    firebaseCommand<Page>(url).then((data) => {
      if (!active) return;
      setRows(data.invoices);
      setNext(data.next);
      setStatus('ready');
    }).catch((failure) => {
      if (!active) return;
      setError(failure instanceof Error ? failure.message : 'Documents unavailable.');
      setStatus('error');
    });
    return () => { active = false; };
  }, [url]);
  async function more() {
    if (!next || busy) return;
    setBusy(true);
    setError('');
    try {
      const page = await firebaseCommand<Page>(`${url}&after=${encodeURIComponent(next)}`);
      setRows((previous) => [...previous, ...page.invoices]);
      setNext(page.next);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not load more documents.'); }
    finally { setBusy(false); }
  }

  return <Card>
    {status === 'loading' && <p role="status">Loading documents…</p>}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    {status === 'ready' && !rows.length && <p className="text-sm text-slate-600">No sales or quotations yet.</p>}
    {!!rows.length && <ul className="divide-y divide-slate-100">
      {rows.map((row) => (
        <li key={row.id}>
          <Link href={`/merchant/sales/${row.id}?branch=${encodeURIComponent(storeId)}`} className="flex flex-wrap justify-between gap-2 rounded-xl px-3 py-3 hover:bg-slate-50">
            <span><strong className="block">{row.number}</strong><span className="text-sm text-slate-600">{row.kind === 'SALE' ? 'Sale' : row.kind === 'QUOTATION' ? 'Quotation' : 'Proforma'} · {row.customerName || 'Walk-in'} · {formatDateTime(row.createdAt)}</span></span>
            <strong>{formatMoney(row.totals.totalPaise)}</strong>
          </Link>
        </li>
      ))}
    </ul>}
    {next && <Button className="mt-3" variant="outline" isLoading={busy} onClick={() => void more()}>Load more</Button>}
  </Card>;
}
