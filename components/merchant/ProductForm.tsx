'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useApp } from '@/lib/store';
import type { Product } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';

export function ProductForm({ product }: { product?: Product }) {
  const router = useRouter();
  const { user, stores, addProduct, updateProduct } = useApp();
  const branches = stores.filter((store) => store.ownerId === user?.id && store.status === 'APPROVED');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<{ id: string; key: string }>(undefined);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '').trim();
    const details: Partial<Product> = {
      name: value('name'), category: value('category'), brand: value('brand'), variant: value('variant'),
      description: value('description'), sku: value('sku'), barcode: value('barcode'),
      unit: value('unit'), hsn: value('hsn'), gstRateBps: Math.round(Number(value('gstRate')) * 100),
      taxInclusive: form.has('taxInclusive'),
      price: Number(value('price')), image: value('image'), lowStockThreshold: Number(value('threshold')),
      stockVisibility: value('visibility') as Product['stockVisibility'],
      requiresPrescription: form.has('prescription'),
    };
    try {
      const wholesalePrice = value('wholesalePrice') === '' ? null : Number(value('wholesalePrice'));
      if (product) {
        await updateProduct(product.id, { ...details, wholesalePrice, isActive: form.has('active') });
      } else {
        const create = { ...details, storeId: value('branch'), stock: Number(value('opening')),
          ...(wholesalePrice === null ? {} : { wholesalePrice }) };
        const key = JSON.stringify(create);
        if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
        await addProduct(create, request.current.id);
      }
      router.push('/merchant/products');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save product.');
    } finally { setBusy(false); }
  };

  return (
    <div className="max-w-4xl space-y-5">
      <Link href="/merchant/products" className="text-sm font-semibold text-brand-teal hover:underline">Back to products</Link>
      <h1 className="text-3xl font-bold tracking-tight">{product ? 'Edit product' : 'Add product'}</h1>
      <Card>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm font-semibold">Product name<Input name="name" required maxLength={150} defaultValue={product?.name} /></label>
          <label className="space-y-1 text-sm font-semibold">Category<Input name="category" required maxLength={150} defaultValue={product?.category} /></label>
          <label className="space-y-1 text-sm font-semibold">Brand<Input name="brand" maxLength={150} defaultValue={product?.brand} /></label>
          <label className="space-y-1 text-sm font-semibold">Variant<Input name="variant" maxLength={150} placeholder="e.g. 500 g or medium" defaultValue={product?.variant} /></label>
          <label className="space-y-1 text-sm font-semibold">SKU<Input name="sku" maxLength={150} defaultValue={product?.sku} /></label>
          <label className="space-y-1 text-sm font-semibold">Barcode<Input name="barcode" maxLength={150} defaultValue={product?.barcode} /></label>
          <label className="space-y-1 text-sm font-semibold">Retail price (₹)<Input name="price" type="number" required min={0} max={10_000_000} step="0.01" defaultValue={product?.price} /></label>
          <label className="space-y-1 text-sm font-semibold">Wholesale price (₹)<Input name="wholesalePrice" type="number" min={0} max={10_000_000} step="0.01" defaultValue={product?.wholesalePrice ?? undefined} /></label>
          <label className="space-y-1 text-sm font-semibold">Unit of measure<Input name="unit" maxLength={30} placeholder="e.g. piece, box, bottle" defaultValue={product?.unit} /></label>
          <label className="space-y-1 text-sm font-semibold">HSN<Input name="hsn" inputMode="numeric" pattern="[0-9]{0,8}" maxLength={8} defaultValue={product?.hsn} /></label>
          <label className="space-y-1 text-sm font-semibold">GST rate (%)<Input name="gstRate" type="number" min={0} max={100} step="0.01" defaultValue={(product?.gstRateBps ?? 0) / 100} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="taxInclusive" defaultChecked={product?.taxInclusive} /> Retail price includes GST</label>
          {!product && <>
            <label className="space-y-1 text-sm font-semibold">Branch
              <select name="branch" required className="h-11 w-full rounded-xl border border-slate-200 px-3">
                {branches.length === 0 && <option value="">No approved branches</option>}
                {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm font-semibold">Opening units<Input name="opening" type="number" required min={0} max={1_000_000} step={1} defaultValue={0} /></label>
          </>}
          <label className="space-y-1 text-sm font-semibold">Low-stock threshold<Input name="threshold" type="number" required min={0} max={1_000_000} step={1} defaultValue={product?.lowStockThreshold ?? 3} /></label>
          <label className="space-y-1 text-sm font-semibold">Customer visibility
            <select name="visibility" defaultValue={product ? product.stockVisibility ?? 'QUANTITY' : 'PRIVATE'} className="h-11 w-full rounded-xl border border-slate-200 px-3">
              <option value="PRIVATE">Private inventory</option>
              <option value="STATUS">Show availability status</option>
              <option value="QUANTITY">Show available quantity</option>
            </select>
          </label>
          <label className="space-y-1 text-sm font-semibold sm:col-span-2">Image URL<Input name="image" type="url" maxLength={1500} defaultValue={product?.image} /></label>
          <label className="space-y-1 text-sm font-semibold sm:col-span-2">Description
            <textarea name="description" rows={3} maxLength={3000} defaultValue={product?.description} className="w-full rounded-xl border border-slate-200 p-3 text-sm" />
          </label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="prescription" defaultChecked={product?.requiresPrescription} /> Requires a prescription</label>
          {product && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={product.isActive} /> Active product</label>}
          {error && <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{error}</p>}
          <Button type="submit" variant="teal" isLoading={busy} disabled={!product && branches.length === 0}>Save product</Button>
        </form>
      </Card>
    </div>
  );
}
