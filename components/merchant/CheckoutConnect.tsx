'use client';

import { useRef, useState } from 'react';
import { CheckoutScanner } from './CheckoutScanner';
import { normalizeCheckoutCode } from '@/lib/checkout-code';
import { firebaseCommand } from '@/lib/firebase/services';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type Customer = { id: string; name: string };
const url = '/api/customer-connect';

export function CheckoutConnect({ storeId, onCustomer }: { storeId: string; onCustomer: (customer: Customer, checkoutId: string) => void }) {
  const [code, setCode] = useState('');
  const attempt = useRef<{ code: string; session: string }>(undefined);
  const [state, setState] = useState('');
  const [message, setMessage] = useState('');
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);

  async function command(action: 'REQUEST' | 'STATUS' | 'CLAIM') {
    if (busy) return;
    const token = action === 'REQUEST' ? normalizeCheckoutCode(code) : null;
    if (action === 'REQUEST' && !token) {
      setMessage('Scan or paste a valid NearStock checkout code.');
      return;
    }
    if (token && action === 'REQUEST' && attempt.current?.code !== token) attempt.current = { code: token, session: crypto.randomUUID() };
    if (!attempt.current) return;
    setScanning(false);
    setBusy(true);
    setMessage('');
    try {
      const result = await firebaseCommand<{ state?: string; customer?: Customer; checkoutId?: string }>(url, 'POST', {
        action, storeId, session: attempt.current.session, ...(action === 'REQUEST' ? { code: token } : {}),
      });
      if (result.customer && result.checkoutId) {
        onCustomer(result.customer, result.checkoutId);
        setState('CLAIMED');
        setCode('');
      } else setState(result.state ?? '');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Customer Connect is unavailable.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details onToggle={(event) => { if (!event.currentTarget.open) setScanning(false); }} className="rounded-xl border border-slate-200 p-3">
      <summary className="cursor-pointer text-sm font-semibold">Customer Connect</summary>
      <div className="mt-2 space-y-2">
        {!state && <>
          {scanning ? <CheckoutScanner onClose={() => setScanning(false)} onCode={(value) => {
            setCode(value);
            setScanning(false);
            setMessage('');
          }} /> : <Button type="button" variant="outline" size="sm" disabled={busy}
            onClick={() => setScanning(true)}>Scan with camera</Button>}
          <label className="block text-sm font-medium">Scan or paste the checkout code
            <Input value={code} onChange={(event) => setCode(event.target.value)} maxLength={60} autoComplete="off"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (code.trim()) void command('REQUEST');
                }
              }} />
          </label>
          <Button type="button" size="sm" disabled={busy || !code.trim()} onClick={() => command('REQUEST')}>Request customer name</Button>
        </>}
        {state === 'PENDING' && <>
          <p className="text-sm text-slate-700">Ask the customer to review this request in their NearStock profile.</p>
          <Button type="button" size="sm" disabled={busy} onClick={() => command('STATUS')}>Check approval</Button>
        </>}
        {state === 'APPROVED' && <Button type="button" size="sm" variant="teal" disabled={busy} onClick={() => command('CLAIM')}>Use approved customer</Button>}
        {state && state !== 'PENDING' && state !== 'APPROVED' && <p className="text-sm text-slate-700">
          {state === 'CLAIMED' ? 'Customer added to this checkout.' : `Sharing request ${state.toLowerCase()}.`}
        </p>}
        {state && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => {
          setState(''); setCode(''); setMessage(''); attempt.current = undefined;
        }}>New request</Button>}
        {message && <p role="alert" className="text-sm text-rose-700">{message}</p>}
      </div>
    </details>
  );
}
