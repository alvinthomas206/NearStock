'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { firebaseCommand } from '@/lib/firebase/services';
import { formatMoney, parsePaise, type Register } from '@/lib/pos';

export type RegisterSnapshot = {
  day: string;
  register: Register | null;
  open: Register[];
  settings: { invoicePrefix: string; receiptWidth: 'A4' | '80MM' };
};

export function PosRegister({ storeId, snapshot, refresh }: {
  storeId: string; snapshot: RegisterSnapshot | null; refresh: () => Promise<void>;
}) {
  const active = snapshot?.open[0];
  const [amount, setAmount] = useState('0');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [prefix, setPrefix] = useState('NS');
  const [width, setWidth] = useState<'A4' | '80MM'>('A4');

  useEffect(() => {
    setPrefix(snapshot?.settings.invoicePrefix ?? 'NS');
    setWidth(snapshot?.settings.receiptWidth ?? 'A4');
  }, [snapshot?.settings.invoicePrefix, snapshot?.settings.receiptWidth]);

  async function command(data: Record<string, unknown>) {
    setBusy(true);
    setError('');
    setSaved('');
    try {
      await firebaseCommand('/api/pos/register', 'POST', { storeId, ...data });
      if (data.action === 'SETTINGS') setSaved('Receipt settings saved.');
      else setAmount('0');
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Register command failed.');
    } finally { setBusy(false); }
  }
  if (!snapshot) return <p role="status" className="text-sm text-slate-600">Register status unavailable.</p>;

  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4" open={!snapshot.register}>
      <summary className="cursor-pointer font-semibold">Cash register · {active ? `open ${active.day}` : snapshot.register ? 'closed' : 'not open'}</summary>
      <div className="mt-4 space-y-4">
        {active && <div className="grid gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-3">
          <span>Opening cash <strong className="block">{formatMoney(active.openingCashPaise)}</strong></span>
          <span>Cash payments <strong className="block">{formatMoney(active.cashSalesPaise)}</strong></span>
          <span>Cash refunds <strong className="block">{formatMoney(active.cashRefundsPaise)}</strong></span>
        </div>}
        {!active && snapshot.register?.status === 'CLOSED' ? (
          <p className="text-sm text-slate-600">Register closed. Cash variance {formatMoney(snapshot.register.variancePaise ?? 0)}.</p>
        ) : (
          <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
            event.preventDefault();
            const value = parsePaise(amount);
            if (value === null) { setError('Enter a valid cash amount.'); return; }
            void command(active
              ? { action: 'CLOSE', day: active.day, countedCashPaise: value }
              : { action: 'OPEN', day: snapshot.day, openingCashPaise: value });
          }}>
            <label className="space-y-1 text-sm font-medium">{active ? 'Counted cash at close' : 'Opening cash'}
              <Input value={amount} inputMode="decimal" required onChange={(event) => setAmount(event.target.value)} />
            </label>
            <Button variant={active ? 'outline' : 'teal'} type="submit" isLoading={busy}>{active ? 'Close register' : 'Open register'}</Button>
          </form>
        )}
        <form className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3" onSubmit={(event) => {
          event.preventDefault();
          void command({ action: 'SETTINGS', invoicePrefix: prefix, receiptWidth: width });
        }}>
          <label className="space-y-1 text-sm font-medium">Invoice prefix
            <Input value={prefix} maxLength={12} pattern="[A-Za-z0-9]{1,12}" onChange={(event) => setPrefix(event.target.value.toUpperCase())} required />
          </label>
          <label className="space-y-1 text-sm font-medium">Receipt size
            <select value={width} className="block h-11 rounded-xl border border-slate-200 px-3" onChange={(event) => setWidth(event.target.value as typeof width)}>
              <option value="A4">A4</option><option value="80MM">80 mm</option>
            </select>
          </label>
          <Button type="submit" variant="outline" isLoading={busy}>Save receipt settings</Button>
        </form>
        {saved && <p role="status" className="text-sm text-teal-800">{saved}</p>}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      </div>
    </details>
  );
}
