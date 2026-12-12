'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { firebaseCommand } from '@/lib/firebase/services';
import { formatMoney, parsePaise } from '@/lib/pos';
import type { LedgerEntry, Party, PartyKind } from '@/lib/trade';

const associated = (kind: PartyKind, entry: LedgerEntry) => {
  if (!entry.storeId) return null;
  const section = kind === 'suppliers' ? 'purchases' : 'sales';
  return `/merchant/${section}/${entry.sourceId}?branch=${encodeURIComponent(entry.storeId)}`;
};

export function PartyDirectory({ kind }: { kind: PartyKind }) {
  const { settings: { enabled } } = useMerchantModules();
  const [parties, setParties] = useState<Party[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [rows, setRows] = useState<LedgerEntry[]>([]);
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const retry = useRef<{ body: string; id: string }>(undefined);
  const url = `/api/merchant/parties?kind=${kind}`;
  const record = parties.find((row) => row.id === selected);
  const noun = kind === 'suppliers' ? 'supplier' : 'customer';
  const filtered = parties.filter((row) => [row.name, row.phone, row.email, row.gstin].some((field) => field.toLowerCase().includes(query.trim().toLowerCase())));

  useEffect(() => {
    let active = true;
    firebaseCommand<{ parties: Party[] }>(url).then(({ parties }) => {
      if (active) { setParties(parties); setLoaded(true); }
    }).catch((failure) => {
      if (active) { setError(failure instanceof Error ? failure.message : 'Directory unavailable.'); setLoaded(true); }
    });
    return () => { active = false; };
  }, [url, version]);

  useEffect(() => {
    setRows([]);
    setLedgerError('');
    if (!selected) return;
    let active = true;
    firebaseCommand<{ ledger: LedgerEntry[] }>(`${url}&id=${encodeURIComponent(selected)}`)
      .then(({ ledger }) => { if (active) setRows(ledger); })
      .catch(() => { if (active) setLedgerError('Could not load the ledger.'); });
    return () => { active = false; };
  }, [selected, url, version]);

  async function submit(payload: object, verb: 'POST' | 'PATCH') {
    const body = JSON.stringify(payload);
    if (retry.current?.body !== body) retry.current = { body, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const response = await firebaseCommand<{ party?: Party }>('/api/merchant/parties', verb, { ...payload, requestId: retry.current.id });
      retry.current = undefined;
      if (response.party) {
        const saved = response.party;
        setParties((previous) => [...previous.filter((item) => item.id !== saved.id), saved]);
        setSelected(saved.id);
      }
      setVersion((previous) => previous + 1);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Changes could not be saved.');
      return false;
    } finally { setBusy(false); }
  }

  return <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-3xl font-bold tracking-tight">{kind === 'suppliers' ? 'Suppliers' : 'Customers'}</h1>
        <p className="mt-1 text-sm text-slate-600">Manage contacts and review outstanding balances.</p></div>
      <Button variant="teal" onClick={() => { setSelected(null); setError(''); }}>Add {noun}</Button>
    </header>
    <div className="grid gap-4 xl:grid-cols-[.85fr_1.15fr]">
      <Card className="space-y-3">
        <Input aria-label={`Search ${kind}`} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, phone, email, or GSTIN" />
        {!loaded && <p role="status" className="text-sm">Loading {kind}…</p>}
        {loaded && !filtered.length && <p className="text-sm text-slate-600">No matching {kind}.</p>}
        <ul className="divide-y divide-slate-100">
          {filtered.map((row) => <li key={row.id}><button type="button" onClick={() => { setSelected(row.id); setError(''); }}
            aria-pressed={row.id === selected} className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-3 text-left hover:bg-teal-50 ${row.id === selected ? 'bg-teal-50' : ''}`}>
            <span><strong className="block">{row.name}</strong><span className="text-xs text-slate-600">{row.phone || row.email || (row.active ? 'Active' : 'Inactive')}</span></span>
            <span className="text-sm font-semibold">{formatMoney(row.balancePaise)}</span>
          </button></li>)}
        </ul>
      </Card>
      <div className="space-y-4">
        {enabled[kind] && <Card>
          <h2 className="mb-3 font-bold">{record ? `Edit ${noun}` : `New ${noun}`}</h2>
          <form key={record?.id ?? 'new'} className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const get = (key: string) => String(fields.get(key) ?? '').trim();
            const credit = get('credit');
            const limit = credit ? parsePaise(credit) : null;
            if (credit && limit === null) { setError('Enter a valid credit limit.'); return; }
            void submit({ kind, id: record?.id, details: {
              name: get('name'), phone: get('phone'), email: get('email'), gstin: get('gstin'), address: get('address'),
              notes: get('notes'), active: fields.has('active'), ...(enabled.credit && kind === 'customers' ? { creditLimitPaise: limit } : {}),
            } }, 'POST');
          }}>
            <label className="text-sm">Name<Input required name="name" maxLength={160} defaultValue={record?.name} /></label>
            <label className="text-sm">Phone<Input name="phone" type="tel" maxLength={30} defaultValue={record?.phone} /></label>
            <label className="text-sm">Email<Input name="email" type="email" maxLength={160} defaultValue={record?.email} /></label>
            <label className="text-sm">GSTIN<Input name="gstin" maxLength={15} defaultValue={record?.gstin} /></label>
            <label className="text-sm sm:col-span-2">Address<Input name="address" maxLength={200} defaultValue={record?.address} /></label>
            {kind === 'customers' && enabled.credit && <label className="text-sm">Credit limit (₹)<Input name="credit" inputMode="decimal"
              defaultValue={record?.creditLimitPaise != null ? (record.creditLimitPaise / 100).toFixed(2) : ''} placeholder="No limit" /></label>}
            <label className="text-sm sm:col-span-2">Notes<textarea name="notes" maxLength={1000} rows={2} defaultValue={record?.notes} className="block w-full rounded-xl border border-slate-200 p-2" /></label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="active" defaultChecked={record?.active ?? true} /> Active</label>
            <Button type="submit" variant="teal" isLoading={busy}>Save {noun}</Button>
          </form>
        </Card>}
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {record && <Card className="space-y-3">
          <h2 className="font-bold">Ledger</h2>
          <p className="text-sm text-slate-600">{record.balancePaise < 0 ? 'Credit balance' : 'Outstanding'} <strong>{formatMoney(Math.abs(record.balancePaise))}</strong></p>
          {kind === 'customers' && enabled.collections && record.balancePaise > 0 && <details className="rounded-xl border border-slate-200 p-3">
            <summary className="cursor-pointer text-sm font-semibold">Record collection</summary>
            <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const data = new FormData(form);
              const amountPaise = parsePaise(String(data.get('amount') ?? ''));
              if (!amountPaise) { setError('Enter a valid collection amount.'); return; }
              if (await submit({ id: record.id, amountPaise, method: data.get('method'), reference: data.get('reference') }, 'PATCH')) form.reset();
            }}>
              <p className="text-xs text-slate-600 sm:col-span-2">Use this for a payment already received outside the POS register.</p>
              <label className="text-sm">Amount (₹)<Input name="amount" inputMode="decimal" required /></label>
              <label className="text-sm">Method<select className="block h-11 w-full rounded-xl border border-slate-200 px-2" name="method"><option>CASH</option><option>UPI</option><option>CARD</option></select></label>
              <label className="text-sm">Reference<Input name="reference" /></label>
              <Button type="submit" variant="outline" isLoading={busy}>Record payment</Button>
            </form>
          </details>}
          {ledgerError ? <p role="alert" className="text-sm">{ledgerError}</p> : !rows.length ? <p className="text-sm text-slate-600">No entries yet.</p> :
            <ul className="divide-y divide-slate-100">{rows.map((row) => {
              const link = associated(kind, row);
              return <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>{row.kind.replace(/_/g, ' ').toLowerCase()} <span className="block text-xs text-slate-600">{new Date(row.at).toLocaleDateString('en-IN')} · {row.reference || row.method || ''}</span>
                  {link && <Link href={link} className="text-xs font-semibold text-brand-teal underline">Open document</Link>}</span>
                <strong>{formatMoney(row.amountPaise)}</strong>
              </li>;
            })}</ul>}
        </Card>}
      </div>
    </div>
  </div>;
}
