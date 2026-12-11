'use client';

import { useEffect, useState } from 'react';
import { encodeCheckoutBarcode } from '@/lib/checkout-code';
import { formatMoney } from '@/lib/pos';
import QRCode from 'qrcode';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { firebaseCommand } from '@/lib/firebase/services';

type Request = { id: string; storeName: string; state: string; createdAt: string; expiresAt: string };
type Receipt = { id: string; number: string; storeName: string; createdAt: string; totalPaise: number };
type Code = { code: string; expiresAt: string; image: string; barcodeImage: string };
const url = '/api/customer-connect';

export function CustomerConnect() {
  const [requests, setRequests] = useState<Request[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [token, setToken] = useState<Code>();
  const [format, setFormat] = useState<'qr' | 'barcode'>('qr');
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const result = await firebaseCommand<{ requests: Request[]; receipts: Receipt[] }>(url);
        if (active) {
          setRequests(result.requests);
          setReceipts(result.receipts);
          setLoadError(false);
        }
      } catch {
        if (active) setLoadError(true);
      }
    };
    void refresh();
    const poll = window.setInterval(refresh, 5000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { active = false; window.clearInterval(poll); window.clearInterval(clock); };
  }, []);

  async function generate() {
    setBusy(true);
    setMessage('');
    try {
      const result = await firebaseCommand<Omit<Code, 'image' | 'barcodeImage'>>(url, 'POST', { action: 'GENERATE' });
      const image = await QRCode.toDataURL(result.code, { width: 224, margin: 3, errorCorrectionLevel: 'M' });
      const { default: JsBarcode } = await import('jsbarcode');
      const canvas = document.createElement('canvas');
      JsBarcode(canvas, encodeCheckoutBarcode(result.code), {
        format: 'CODE128C', width: 3, height: 125, margin: 30, displayValue: false,
      });
      setToken({ ...result, image, barcodeImage: canvas.toDataURL() });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not generate a code.');
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: string, decision: 'APPROVE' | 'REJECT' | 'REVOKE') {
    setBusy(true);
    setMessage('');
    try {
      const { request } = await firebaseCommand<{ request: Request }>(url, 'POST', { action: 'DECIDE', id, decision });
      setRequests((previous) => previous.map((item) => item.id === id ? request : item));
      if (decision !== 'REVOKE') setToken(undefined);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update your decision.');
    } finally {
      setBusy(false);
    }
  }

  const expiresIn = token ? Math.max(0, Math.ceil((Date.parse(token.expiresAt) - now) / 1000)) : 0;
  return (
    <Card className="space-y-4 p-4" id="customer-connect">
      <div>
        <h2 className="text-lg font-bold">Customer Connect</h2>
        <p className="text-sm text-slate-600">Show a temporary code at checkout. If you approve, the store can save your display name and the completed checkout appears in your purchase history.</p>
      </div>
      <Button type="button" variant="teal" disabled={busy} onClick={generate}>{token ? 'Generate a new code' : 'Show checkout code'}</Button>
      {token && (expiresIn > 0 ? <div className="max-w-xl space-y-2 rounded-xl border bg-white p-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={format === 'qr' ? 'teal' : 'outline'} aria-pressed={format === 'qr'} onClick={() => setFormat('qr')}>QR code</Button>
          <Button type="button" size="sm" variant={format === 'barcode' ? 'teal' : 'outline'} aria-pressed={format === 'barcode'} onClick={() => setFormat('barcode')}>Barcode</Button>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={format === 'qr' ? 'mx-auto h-auto w-56 max-w-full' : 'mx-auto h-auto w-full'}
          src={format === 'qr' ? token.image : token.barcodeImage}
          alt={format === 'qr' ? 'Temporary checkout QR code' : 'Temporary checkout barcode'} />
        <p className="break-all font-mono text-xs text-slate-700">{token.code}</p>
        <p className="text-xs text-slate-600">Expires in {expiresIn} seconds. Each code starts one request.</p>
      </div> : <p className="text-sm text-slate-600">Code expired. Generate a new one to share.</p>)}
      {message && <p role="alert" className="text-sm text-rose-700">{message}</p>}
      <div className="space-y-2">
        <h3 className="font-semibold">Purchase history</h3>
        {!receipts.length && <p className="text-sm text-slate-600">No Customer Connect purchases yet.</p>}
        {receipts.map((receipt) => <div key={receipt.id} className="flex flex-wrap justify-between gap-2 rounded-xl border p-3 text-sm">
          <div><p className="font-semibold">{receipt.storeName}</p>
            <p className="text-slate-600">{receipt.number} · {new Date(receipt.createdAt).toLocaleDateString()}</p></div>
          <p className="font-semibold">{formatMoney(receipt.totalPaise)}</p>
        </div>)}
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold">Sharing history</h3>
        {loadError && <p role="alert" className="text-sm text-rose-700">Sharing requests are temporarily unavailable.</p>}
        {!loadError && !requests.length && <p className="text-sm text-slate-600">No sharing requests yet.</p>}
        {requests.map((item) => {
          const state = (item.state === 'PENDING' || item.state === 'APPROVED') && Date.parse(item.expiresAt) <= now ? 'EXPIRED' : item.state;
          return <div key={item.id} className="space-y-2 rounded-xl border p-3">
            <p className="font-semibold">{item.storeName}</p>
            <p className="text-sm text-slate-600">Display name · {new Date(item.createdAt).toLocaleString()} · {state === 'CLAIMED' ? 'Shared' : state.toLowerCase()}</p>
            {state === 'PENDING' && <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="teal" disabled={busy} onClick={() => decide(item.id, 'APPROVE')}>Approve sharing</Button>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => decide(item.id, 'REJECT')}>Reject</Button>
            </div>}
            {(state === 'APPROVED' || state === 'CLAIMED') && <div className="space-y-2">
              {state === 'CLAIMED' && <p className="text-xs text-slate-600">Revoking ends this permission. Records the store already saved may remain.</p>}
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => decide(item.id, 'REVOKE')}>Revoke permission</Button>
            </div>}
          </div>;
        })}
      </div>
    </Card>
  );
}
