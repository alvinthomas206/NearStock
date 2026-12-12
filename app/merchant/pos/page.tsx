'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Barcode, Plus, Search, Trash2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CheckoutConnect } from '@/components/merchant/CheckoutConnect';
import { PosRegister, type RegisterSnapshot } from '@/components/merchant/PosRegister';
import { firebaseCommand } from '@/lib/firebase/services';
import { useApp } from '@/lib/store';
import { formatMoney, parsePaise, priceInvoice, TENDERS, type DocumentKind, type Invoice, type TaxMode, type Tender } from '@/lib/pos';
import type { Party } from '@/lib/trade';
import { readCartDraft, type CartLine } from '@/lib/pos-drafts';
import type { Product } from '@/lib/types';

const selectStyle = 'h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm';
const emptyAmounts = { CASH: '', UPI: '', CARD: '', CREDIT: '' };

export default function PointOfSalePage() {
  const { settings: { enabled } } = useMerchantModules();
  const { stores, products, user, reservations } = useApp();
  const router = useRouter();
  const searchInput = useRef<HTMLInputElement>(null);
  const command = useRef<{ id: string; key: string }>(undefined);
  const linkedFromBookings = useRef(false);
  const registerRequest = useRef(0);
  const [storeId, setStoreId] = useState('');
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customers, setCustomers] = useState<Party[]>([]);
  const [connectCheckoutId, setConnectCheckoutId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerLoadError, setCustomerLoadError] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [supplyState, setSupplyState] = useState('');
  const [billDiscount, setBillDiscount] = useState('');
  const [kind, setKind] = useState<DocumentKind>('SALE');
  const [taxMode, setTaxMode] = useState<TaxMode>('LOCAL');
  const [tenders, setTenders] = useState<Record<Tender, string>>(emptyAmounts);
  const [split, setSplit] = useState(false);
  const [method, setMethod] = useState<Tender>('CASH');
  const [pickupId, setPickupId] = useState('');
  const [pickupCode, setPickupCode] = useState('');
  const [snapshot, setSnapshot] = useState<RegisterSnapshot | null>(null);
  const [registerError, setRegisterError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draftStatus, setDraftStatus] = useState('');
  const [online, setOnline] = useState(true);
  const branches = stores.filter((store) => store.ownerId === user?.id && store.status === 'APPROVED' && store.locationType !== 'WAREHOUSE');
  const branch = branches.find((store) => store.id === storeId) ?? branches[0];
  const activeStoreId = branch?.id;
  const draftKey = user?.id && activeStoreId ? `nearstock:pos-draft:v1:${user.id}:${activeStoreId}` : '';
  useEffect(() => {
    const updateConnection = () => setOnline(navigator.onLine);
    updateConnection();
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    return () => {
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
    };
  }, []);
  const refresh = useCallback(async () => {
    if (!activeStoreId) return;
    const request = ++registerRequest.current;
    try {
      setRegisterError('');
      const result = await firebaseCommand<RegisterSnapshot>(`/api/pos/register?storeId=${encodeURIComponent(activeStoreId)}`);
      if (request === registerRequest.current) setSnapshot(result);
    } catch (failure) {
      if (request !== registerRequest.current) return;
      setSnapshot(null);
      setRegisterError(failure instanceof Error ? failure.message : 'Could not load the register.');
    }
  }, [activeStoreId]);
  useEffect(() => {
    setSnapshot(null);
    if (online) void refresh();
    return () => { registerRequest.current++; };
  }, [online, refresh]);
  useEffect(() => {
    if (linkedFromBookings.current) return;
    const id = new URLSearchParams(window.location.search).get('pickup');
    if (!id) { linkedFromBookings.current = true; return; }
    const entry = reservations.find((row) => row.id === id && row.status === 'READY_FOR_PICKUP' && Date.parse(row.expiresAt) > Date.now());
    if (!entry) return;
    linkedFromBookings.current = true;
    setStoreId(entry.storeId);
    setPickupId(entry.id);
    setConnectCheckoutId('');
    setCustomerId('');
    setCustomerName('');
    setCustomerGstin('');
    setCart([{ productId: entry.productId, quantity: entry.quantity, discount: '' }]);
  }, [reservations]);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key === 'F2') { event.preventDefault(); searchInput.current?.focus(); }
    };
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    firebaseCommand<{ parties: Party[] }>('/api/merchant/parties?kind=customers')
      .then(({ parties }) => { if (active) setCustomers(parties.filter((party) => party.active)); })
      .catch(() => { if (active) setCustomerLoadError(true); });
    return () => { active = false; };
  }, [user?.id]);

  const methods = TENDERS.filter((tender) => enabled[{ CASH: 'cash', UPI: 'upi', CARD: 'card', CREDIT: 'credit' }[tender] as 'cash' | 'upi' | 'card' | 'credit']);
  const paymentMethod = methods.includes(method) ? method : methods[0];
  const taxTreatment = enabled.gst ? taxMode : 'LOCAL';
  const availableProducts = products.filter((product) => product.storeId === activeStoreId);
  const matches = availableProducts.filter((product) => product.isActive && [product.name, enabled.barcode ? product.barcode : '', product.sku, product.variant]
    .some((value) => value?.toLowerCase().includes(query.trim().toLowerCase()))).slice(0, 12);
  const inCart = cart.flatMap((line) => {
    const product = availableProducts.find((entry) => entry.id === line.productId);
    return product ? [{ ...line, product }] : [];
  });
  const pickup = reservations.find((entry) => entry.id === pickupId && entry.storeId === activeStoreId);
  const pickups = reservations.filter((entry) => entry.storeId === activeStoreId && entry.status === 'READY_FOR_PICKUP' && Date.parse(entry.expiresAt) > Date.now());
  const discountTotal = parsePaise(billDiscount || '0');
  let preview: ReturnType<typeof priceInvoice> | null = null;
  let priceError = '';
  if (inCart.length) {
    try {
      if (discountTotal === null) throw new Error('Enter a valid bill discount.');
      preview = priceInvoice(inCart.map(({ product, quantity, discount }) => ({
        productId: product.id, name: product.name, sku: product.sku || '', hsn: product.hsn || '',
        unit: product.unit || 'unit', quantity, itemDiscountPaise: parsePaise(discount || '0') ?? -1,
        unitPricePaise: pickup?.productId === product.id ? Math.round(pickup.unitPrice * 100) :
          product.pricePaise ?? Math.round(product.price * 100),
        gstRateBps: enabled.gst ? product.gstRateBps ?? 0 : 0, taxInclusive: product.taxInclusive ?? false,
      })), discountTotal, taxTreatment);
    } catch (failure) { priceError = failure instanceof Error ? failure.message : 'The cart contains invalid amounts.'; }
  }
  const due = preview?.totals.totalPaise ?? 0;
  const selectedMethod = split && enabled.split ? tenders : { ...emptyAmounts, ...(paymentMethod ? { [paymentMethod]: (due / 100).toFixed(2) } : {}) };
  const allocations = kind === 'SALE' ? methods.map((tender) => ({
    method: tender, amountPaise: parsePaise(selectedMethod[tender] || '0'),
  })) : [];
  const validTenders = allocations.every((item) => item.amountPaise !== null);
  const applied = allocations.reduce((sum, item) => sum + (item.amountPaise ?? 0), 0);
  const cashOpen = snapshot?.register?.status === 'OPEN';
  const stockError = kind === 'SALE' && inCart.find((line) => pickup?.productId === line.productId
    ? line.quantity !== pickup.quantity : line.quantity > line.product.stock);

  function add(product: Product) {
    setError('');
    setCart((previous) => {
      const existing = previous.find((item) => item.productId === product.id);
      if (existing) return previous.map((item) => item === existing ? { ...item, quantity: item.quantity + 1 } : item);
      return [...previous, { productId: product.id, quantity: 1, discount: '' }];
    });
  }
  function saveDraft() {
    if (!draftKey || pickupId || !cart.length) return;
    try {
      const serialized = JSON.stringify(cart);
      if (!readCartDraft(serialized)) {
        setDraftStatus('Check item quantities and discounts before saving.');
        return;
      }
      localStorage.setItem(draftKey, serialized);
      setDraftStatus('Cart saved on this device.');
    } catch {
      setDraftStatus('This device could not save the cart.');
    }
  }

  function restoreDraft() {
    if (!draftKey || pickupId || cart.length) return;
    try {
      const saved = readCartDraft(localStorage.getItem(draftKey));
      if (!saved) {
        setDraftStatus('There is no saved cart for this branch on this device.');
        return;
      }
      const available = saved.filter((line) => availableProducts.some((product) => product.isActive && product.id === line.productId));
      setCart(available);
      setDraftStatus(available.length === saved.length ? 'Saved cart restored. Review current prices and stock before billing.' :
        'Some saved items are unavailable. Review the cart before billing.');
    } catch {
      setDraftStatus('This device could not open the saved cart.');
    }
  }

  function changeBranch(id: string) {
    setStoreId(id);
    setDraftStatus('');
    setCart([]);
    setPickupId('');
    setPickupCode('');
    setConnectCheckoutId('');
    setCustomerId('');
    setCustomerName('');
    setCustomerGstin('');
    setQuery('');
    setError('');
  }

  async function pay(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || busy || !preview || !activeStoreId || stockError || inCart.length !== cart.length || (kind === 'SALE' && (!validTenders || applied !== due || !cashOpen))) return;
    const payload = {
      storeId: activeStoreId, kind, lines: inCart.map((item) => ({
        productId: item.productId, quantity: item.quantity, discountPaise: parsePaise(item.discount || '0'),
      })), billDiscountPaise: discountTotal, taxMode: taxTreatment, supplyState, customerName: pickup?.customerName || customerName, customerGstin: enabled.gst ? customerGstin : '',
      ...(customerId ? { customerId } : {}),
      ...(connectCheckoutId && kind === 'SALE' && !pickupId ? { connectCheckoutId } : {}),
      payments: allocations.filter((item) => (item.amountPaise ?? 0) > 0),
      ...(pickupId ? { reservation: { id: pickupId, pickupCode } } : {}),
    };
    const key = JSON.stringify(payload);
    if (command.current?.key !== key) command.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const { invoice } = await firebaseCommand<{ invoice: Invoice }>('/api/pos/invoices', 'POST', {
        ...payload, requestId: command.current.id,
      });
      if (draftKey && !pickupId) {
        try {
          if (localStorage.getItem(draftKey) === JSON.stringify(cart)) localStorage.removeItem(draftKey);
        } catch {
          // Billing has already succeeded even if browser storage is unavailable.
        }
      }
      router.push(`/merchant/sales/${invoice.id}?branch=${encodeURIComponent(activeStoreId)}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The order could not be posted.');
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-bold tracking-tight">Point of sale</h1><p className="mt-1 text-sm text-slate-600">Scan a barcode or search stock to start an invoice.</p></div>
        <label className="space-y-1 text-sm font-medium">Selling branch
          <select className={`block ${selectStyle}`} value={activeStoreId ?? ''} onChange={(event) => changeBranch(event.target.value)}>
            {branches.length === 0 && <option value="">No approved selling branches</option>}
            {branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </header>
      {activeStoreId && <PosRegister key={activeStoreId} storeId={activeStoreId} snapshot={snapshot} refresh={refresh} />}
      {registerError && <div role="alert" className="flex items-center gap-3 text-sm text-rose-700">{registerError}<Button size="sm" variant="outline" onClick={() => void refresh()}>Retry</Button></div>}
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_1.2fr]">
        <Card className="space-y-4">
          <form className="flex gap-2" onSubmit={(event) => {
            event.preventDefault();
            const code = query.trim().toLowerCase();
            if (!code) return;
            const exact = availableProducts.filter((product) => product.isActive &&
              [enabled.barcode ? product.barcode : '', product.sku].some((value) => value?.toLowerCase() === code));
            const product = exact.length === 1 ? exact[0] : exact.length === 0 && matches.length === 1 ? matches[0] : undefined;
            if (product) { add(product); setQuery(''); }
          }}>
            <Input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Scan barcode or search products" placeholder={enabled.barcode ? "Barcode, SKU, or product name (F2)" : "SKU or product name (F2)"} icon={<Barcode size={17} />} />
            <Button type="submit" size="icon" variant="outline" aria-label="Add matching product"><Search size={18} /></Button>
          </form>
          {matches.length ? <ul className="divide-y divide-slate-100">
            {matches.map((product) => <li key={product.id}>
              <button type="button" className="flex w-full items-center justify-between gap-3 rounded-lg p-3 text-left hover:bg-teal-50" onClick={() => add(product)}>
                <span className="min-w-0"><strong className="block truncate text-sm">{product.name}{product.variant ? ` · ${product.variant}` : ''}</strong>
                  <span className="text-xs text-slate-600">{product.stock} available · {product.sku || product.unit || 'unit'}</span></span>
                <span className="flex shrink-0 items-center gap-2 text-sm font-semibold">{formatMoney(product.pricePaise ?? Math.round(product.price * 100))}<Plus size={16} /></span>
              </button>
            </li>)}
          </ul> : <p className="p-3 text-sm text-slate-600">{query ? 'No matching products.' : 'No products for this branch yet.'}</p>}
          {!availableProducts.length && <Link href="/merchant/products/new" className="text-sm font-semibold text-brand-teal underline">Add a product</Link>}
        </Card>
        <Card>
          <form className="space-y-4" onSubmit={pay}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">Cart</h2>
              <select aria-label="Document type" className={selectStyle} value={kind} onChange={(event) => {
                setKind(event.target.value as DocumentKind);
                if (event.target.value !== 'SALE') setConnectCheckoutId('');
                if (event.target.value !== 'SALE' && pickupId) {
                  setPickupId('');
                  setPickupCode('');
                  setConnectCheckoutId('');
                  setCustomerId('');
                  setCustomerName('');
                  setCustomerGstin('');
                }
              }}>
                <option value="SALE">Sale</option>{enabled.quotes && <><option value="QUOTATION">Quotation</option><option value="PROFORMA">Proforma invoice</option></>}
              </select>
            </div>
            {!online && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">You’re offline. You can save this cart on this device. Reconnect to issue the invoice.</p>}
            {kind === 'SALE' && !pickupId && draftKey && <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={saveDraft} disabled={!cart.length || busy}>Save cart</Button>
              <Button type="button" variant="outline" onClick={restoreDraft} disabled={Boolean(cart.length) || busy}>Restore saved cart</Button>
            </div>}
            {draftStatus && <p role="status" className="text-sm text-slate-600">{draftStatus}</p>}
            {kind === 'SALE' && pickups.length > 0 && <div className="grid gap-2 sm:grid-cols-2">
              <select aria-label="Link pickup reservation" className={selectStyle} value={pickupId} onChange={(event) => {
                const id = event.target.value;
                setPickupId(id);
                setPickupCode('');
                setConnectCheckoutId('');
                setCustomerId('');
                setCustomerName('');
                setCustomerGstin('');
                const entry = pickups.find((item) => item.id === id);
                setCart((lines) => {
                  const remaining = lines.filter((item) => item.productId !== pickup?.productId && item.productId !== entry?.productId);
                  return entry ? [...remaining, { productId: entry.productId, quantity: entry.quantity, discount: '' }] : remaining;
                });
              }}>
                <option value="">Link pickup reservation</option>
                {pickups.map((item) => <option key={item.id} value={item.id}>{item.productName} × {item.quantity}{item.customerName ? ` · ${item.customerName}` : ''} · {item.id.slice(-6)}</option>)}
              </select>
              {pickupId && <Input value={pickupCode} onChange={(event) => setPickupCode(event.target.value)} required placeholder="Pickup code" aria-label="Pickup code" />}
            </div>}
            {!inCart.length && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Add a product to start.</p>}
            {inCart.map((line) => <div key={line.productId} className="grid grid-cols-[1fr_auto] gap-2 rounded-xl border border-slate-200 p-3">
              <p className="min-w-0 font-semibold">{line.product.name}</p>
              <button type="button" aria-label={`Remove ${line.product.name}`} className="grid h-9 w-9 place-items-center rounded-lg text-rose-700 hover:bg-rose-50"
                onClick={() => setCart((items) => items.filter((item) => item.productId !== line.productId))}><Trash2 size={16} /></button>
              <div className="col-span-2 grid grid-cols-2 gap-2">
                <label className="text-xs font-medium">Quantity <Input type="number" min={1} max={1000} step={1} required value={line.quantity} onChange={(event) => {
                  const quantity = Number(event.target.value);
                  setCart((items) => items.map((item) => item.productId === line.productId ? { ...item, quantity } : item));
                }} /></label>
                <label className="text-xs font-medium">Item discount ₹ <Input inputMode="decimal" value={line.discount} onChange={(event) => {
                  const discount = event.target.value;
                  setCart((items) => items.map((item) => item.productId === line.productId ? { ...item, discount } : item));
                }} /></label>
              </div>
            </div>)}
            {enabled.connect && kind === 'SALE' && !pickupId && activeStoreId && <CheckoutConnect key={activeStoreId} storeId={activeStoreId} onCustomer={(customer, checkoutId) => {
              const existing = customers.find((item) => item.id === customer.id);
              if (!existing) setCustomers((items) => [...items, { ...customer, phone: '', email: '', gstin: '',
                address: '', notes: '', active: true, balancePaise: 0 }]);
              setConnectCheckoutId(checkoutId);
              setCustomerId(customer.id);
              setCustomerName(customer.name);
              setCustomerGstin(existing?.gstin ?? '');
            }} />}
            <div className="grid gap-3 sm:grid-cols-2">
              {enabled.customers && <label className="text-sm font-medium sm:col-span-2">Saved customer
                <select className={`block w-full ${selectStyle}`} value={customerId} onChange={(event) => {
                  setConnectCheckoutId('');
                  setCustomerId(event.target.value);
                  const selected = customers.find((party) => party.id === event.target.value);
                  setCustomerName(selected?.name ?? '');
                  setCustomerGstin(selected?.gstin ?? '');
                }}>
                  <option value="">Walk-in or manual name</option>
                  {customers.map((party) => <option key={party.id} value={party.id}>{party.name}{party.phone ? ` · ${party.phone}` : ''}</option>)}
                </select>
              </label>
              }
              {connectCheckoutId && <div className="sm:col-span-2">
                <Button type="button" variant="outline" size="sm" onClick={() => {
                  setConnectCheckoutId('');
                  setCustomerId('');
                  setCustomerName('');
                  setCustomerGstin('');
                }}>Clear linked checkout</Button>
              </div>}
              {customerLoadError && <p className="text-sm text-amber-800 sm:col-span-2">Saved customers are unavailable.</p>}
              <label className="text-sm font-medium">Customer name<Input readOnly={Boolean(customerId || pickup?.customerName)} value={pickup?.customerName || customerName} maxLength={160} onChange={(event) => setCustomerName(event.target.value)} placeholder="Walk-in" /></label>
              {enabled.gst && <label className="text-sm font-medium">Customer GSTIN<Input readOnly={Boolean(customerId)} value={customerGstin} maxLength={15} onChange={(event) => setCustomerGstin(event.target.value.toUpperCase())} /></label>}
              <label className="text-sm font-medium">Bill discount ₹<Input value={billDiscount} inputMode="decimal" onChange={(event) => setBillDiscount(event.target.value)} /></label>
              {enabled.gst && <label className="text-sm font-medium">Tax treatment
                <select className={`block w-full ${selectStyle}`} value={taxMode} onChange={(event) => setTaxMode(event.target.value as TaxMode)}><option value="LOCAL">Local · CGST + SGST</option><option value="INTERSTATE">Interstate · IGST</option></select>
              </label>
              }
              {taxTreatment === 'INTERSTATE' && <label className="text-sm font-medium sm:col-span-2">Place of supply<Input required value={supplyState} maxLength={80} onChange={(event) => setSupplyState(event.target.value)} /></label>}
            </div>
            {preview && <dl className="space-y-1 rounded-xl bg-slate-50 p-3 text-sm">
              <div className="flex justify-between"><dt>Taxable value</dt><dd>{formatMoney(preview.totals.taxablePaise)}</dd></div>
              <div className="flex justify-between"><dt>GST</dt><dd>{formatMoney(preview.totals.cgstPaise + preview.totals.sgstPaise + preview.totals.igstPaise)}</dd></div>
              <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 text-lg font-bold"><dt>Total</dt><dd>{formatMoney(due)}</dd></div>
            </dl>}
            {kind === 'SALE' && <div className="space-y-2">
              {enabled.split && <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={split} onChange={(event) => setSplit(event.target.checked)} /> Split payment</label>}
              {split && enabled.split ? <div className="grid grid-cols-2 gap-2">{methods.map((tender) => <label className="text-sm" key={tender}>{tender} ₹<Input inputMode="decimal" value={tenders[tender]} onChange={(event) => setTenders({ ...tenders, [tender]: event.target.value })} /></label>)}</div>
                : <select aria-label="Payment method" className={`w-full ${selectStyle}`} value={paymentMethod ?? ''} onChange={(event) => setMethod(event.target.value as Tender)}>{methods.map((tender) => <option value={tender} key={tender}>{tender}</option>)}</select>}
              {split && <p className="text-sm text-slate-600">Allocated {formatMoney(applied)} of {formatMoney(due)}</p>}
              {!cashOpen && <p className="text-sm text-amber-800">Open today’s register to post a sale.</p>}
            </div>}
            {(error || priceError || stockError || inCart.length !== cart.length) && <p role="alert" className="text-sm text-rose-700">{error || priceError || 'Check available or reserved units for the cart.'}</p>}
            <Button className="w-full" type="submit" variant="teal" isLoading={busy}
              disabled={!online || !preview || inCart.length !== cart.length || Boolean(stockError) || (kind === 'SALE' && (!cashOpen || !validTenders || applied !== due))}>
              {kind === 'SALE' ? 'Post sale and open receipt' : kind === 'QUOTATION' ? 'Save quotation' : 'Save proforma invoice'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
