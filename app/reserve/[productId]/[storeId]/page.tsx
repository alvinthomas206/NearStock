'use client';

import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useApp } from '@/lib/store';
import { availabilityLabel, getAvailability } from '@/lib/inventory';
import { calculateReservationFeeDetails, formatPaiseToRupees } from '@/lib/utils';
import { DEFAULT_HOLD_MINUTES, type BookingPolicy } from '@/lib/merchant-modules';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export default function ReservePage() {
  const params = useParams<{ productId: string; storeId: string }>();
  const router = useRouter();
  const { products, stores, user, createReservation, catalogStatus } = useApp();
  const [quantity, setQuantity] = useState(1);
  const [policy, setPolicy] = useState<{ storeId: string; data?: BookingPolicy; failed?: boolean }>();
  const current = policy?.storeId === params.storeId ? policy : undefined;
  const durationMinutes = current?.data?.holdMinutes ?? DEFAULT_HOLD_MINUTES;
  useEffect(() => {
    const abort = new AbortController();
    fetch(`/api/reservations/policy?storeId=${encodeURIComponent(params.storeId)}`, { signal: abort.signal })
      .then((response) => { if (!response.ok) throw new Error(); return response.json() as Promise<BookingPolicy>; })
      .then((data) => setPolicy({ storeId: params.storeId, data }))
      .catch(() => { if (!abort.signal.aborted) setPolicy({ storeId: params.storeId, failed: true }); });
    return () => abort.abort();
  }, [params.storeId]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ key: string; id: string }>(undefined);
  const product = products.find((item) => item.id === params.productId && item.storeId === params.storeId);
  const store = stores.find((item) => item.id === params.storeId);
  if (catalogStatus === 'loading' && (!product || !store)) return <p role="status">Loading listing…</p>;
  if (!product || !store || !product.isActive || product.stockVisibility === 'PRIVATE' || store.discoverable === false) {
    return <Card><p>This listing is unavailable.</p><Link href="/search" className="text-brand-teal underline">Back to search</Link></Card>;
  }

  const available = getAvailability(product) !== 'OUT_OF_STOCK';
  const max = product.stockVisibility === 'STATUS' ? 1000 : Math.min(1000, product.stock);
  const estimate = calculateReservationFeeDetails(product.price, quantity, durationMinutes);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !current?.data?.preBooking || !available || product?.requiresPrescription) return;
    const key = JSON.stringify([quantity, durationMinutes]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const record = await createReservation({ ...params, quantity, durationMinutes, requestId: request.current.id });
      router.push(`/reservations/${record.id}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not request reservation.');
    } finally { setBusy(false); }
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Link href={`/product/${product.id}`} className="text-sm font-semibold text-brand-teal hover:underline">Back to product</Link>
      <h1 className="text-3xl font-bold tracking-tight">Request a reservation</h1>
      <Card className="space-y-5">
        <div><h2 className="text-lg font-bold">{product.name}</h2><p className="text-sm text-slate-600">{store.name} · {availabilityLabel(product)}</p></div>
        <p className="rounded-xl bg-teal-50 p-3 text-sm text-teal-900">The store has 30 minutes to respond. Your pickup window starts when the store confirms. No payment is collected at this step.</p>
        {product.requiresPrescription && <p role="status" className="text-sm text-amber-800">Online reservation is unavailable for this prescription item. Contact the store for assistance.</p>}
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-semibold">Quantity<Input type="number" min={1} max={Math.max(1, max)} step={1} required value={quantity} onChange={(event) => setQuantity(Number(event.target.value))} /></label>
            <div className="text-sm font-semibold">Pickup window
              <p className="pt-2 font-normal">{current?.failed ? 'Unavailable' : current?.data ? `${durationMinutes === 120 ? '2 hours' : durationMinutes + ' minutes'} after confirmation` : 'Loading…'}</p>
            </div>
          </div>
          {current?.failed && <p role="alert">Could not load the store’s reservation settings. Refresh and try again.</p>}
          {current?.data?.preBooking === false && <p role="status">This store is currently accepting walk-ins only.</p>}
          {current?.data?.preBooking && <dl className="space-y-2 border-t border-slate-100 pt-3 text-sm">
            <div className="flex justify-between"><dt>Pay at store</dt><dd className="font-semibold">{formatPaiseToRupees(estimate.amountPayableAtStorePaise)}</dd></div>
            <div className="flex justify-between"><dt>Reservation charges after confirmation</dt><dd className="font-semibold">{formatPaiseToRupees(estimate.amountPayableNowPaise)}</dd></div>
          </dl>}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          {user
            ? <Button type="submit" variant="teal" className="w-full" disabled={!current?.data?.preBooking || !available || product.requiresPrescription} isLoading={busy}>Send reservation request</Button>
            : <Link className="inline-flex min-h-11 items-center rounded-xl bg-brand-teal px-4 font-semibold text-white" href={`/login?next=${encodeURIComponent(`/reserve/${params.productId}/${params.storeId}`)}`}>Sign in to reserve</Link>}
        </form>
      </Card>
    </div>
  );
}
