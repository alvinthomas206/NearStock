'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/lib/store';
import { getAvailability } from '@/lib/inventory';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import { Package, Plus, Search, ShieldAlert } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

export default function MerchantProductsPage() {
  const { user, stores, products, updateStock } = useApp();
  const [searchQuery, setSearchQuery] = useState('');
  const [availability, setAvailability] = useState('all');
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState('');

  const changeStock = async (id: string, quantity: number, expected: number) => {
    setUpdating(id);
    setError('');
    try {
      await updateStock(id, quantity, expected);
    } catch {
      setError('Stock could not be updated. Try again.');
    } finally {
      setUpdating(null);
    }
  };

  const merchantStoreIds = stores
    .filter((s) => s.ownerId === user?.id || s.id === `store-${user?.id?.substring(0, 8)}`)
    .map((s) => s.id);
  const primaryStoreId = merchantStoreIds[0] || (user?.id ? `store-${user.id.substring(0, 8)}` : '');
  const allowedStoreIds = user?.role === 'ADMIN' ? stores.map((s) => s.id) : (merchantStoreIds.length > 0 ? merchantStoreIds : [primaryStoreId]);

  const merchantProducts = products.filter((p) => allowedStoreIds.includes(p.storeId));

  const query = searchQuery.trim().toLowerCase();
  const filtered = merchantProducts.filter((product) => {
    const matchesQuery = [product.name, product.category, product.sku, product.barcode]
      .some((value) => value?.toLowerCase().includes(query));
    const matchesAvailability = availability === 'all' ||
      (availability === 'low' && getAvailability(product) === 'LOW_STOCK') ||
      (availability === 'out' && product.stock === 0);
    return matchesQuery && matchesAvailability;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Products</h1>
          <p className="mt-1 text-sm text-slate-600">Manage products, pricing, categories, and active availability status.</p>
        </div>

        <Link href="/merchant/products/new" className="inline-flex min-h-11 w-fit items-center gap-2 rounded-xl bg-brand-teal px-4 text-sm font-semibold text-white hover:bg-brand-tealHover">
            <Plus className="w-4 h-4" />
            <span>Add New Product</span>
        </Link>
      </div>

      {/* Search toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col gap-3 sm:flex-row">
        <Input
          type="search"
          aria-label="Filter products"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Product name, category, SKU, or barcode"
          icon={<Search className="w-4 h-4 text-slate-400" />}
        />
        <select aria-label="Filter by stock level" value={availability} onChange={(event) => setAvailability(event.target.value)} className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm">
          <option value="all">All stock levels</option>
          <option value="low">Low stock</option>
          <option value="out">Out of stock</option>
        </select>
      </div>
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      <p role="status" className="text-sm text-slate-600">{filtered.length} of {merchantProducts.length} products</p>
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <Package className="mx-auto mb-3 text-brand-teal" aria-hidden="true" />
          <h2 className="font-bold text-slate-900">{merchantProducts.length ? 'No matching products' : 'No products yet'}</h2>
          {merchantProducts.length ? (
            <button type="button" onClick={() => { setSearchQuery(''); setAvailability('all'); }} className="mt-3 min-h-11 rounded-xl px-3 text-sm font-semibold text-brand-teal hover:bg-teal-50">Clear filters</button>
          ) : (
            <Link href="/merchant/products/new" className="mt-3 inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-brand-teal hover:bg-teal-50">Add your first product</Link>
          )}
        </div>
      ) : (

        <div className="bg-white rounded-3xl border border-slate-200 shadow-soft overflow-hidden">
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Product inventory table">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider">
                <tr>
                  <th className="p-4">Product Name</th>
                  <th className="p-4">Category</th>
                  <th className="p-4">Price</th>
                  <th className="p-4">Stock Level</th>
                  <th className="p-4">SKU / Rx</th>
                  <th className="p-4">Last Updated</th>
                  <th className="p-4 text-right">Quick Stock Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filtered.map((prod) => (
                  <tr key={prod.id} className="hover:bg-slate-50 transition-colors">
                    <td className="p-4">
                      <Link href={`/merchant/products/${prod.id}/edit`} className="font-bold text-slate-900 block text-sm hover:underline">{prod.name}</Link>
                      <span className="text-[10px] text-slate-400">{prod.brand || 'Generic'}</span>
                    </td>
                    <td className="p-4">
                      <Badge variant="outline">{prod.category}</Badge>
                    </td>
                    <td className="p-4 font-black text-brand-navy">
                      {formatCurrency(prod.price)}
                    </td>
                    <td className="p-4">
                      {prod.stock > 0 ? (
                        <Badge variant={getAvailability(prod) === 'LOW_STOCK' ? 'warning' : 'success'}>
                          {prod.stock} in stock
                        </Badge>
                      ) : (
                        <Badge variant="danger">Out of Stock</Badge>
                    )}
                  </td>
                  <td className="p-4">
                    <span className="text-slate-500 block">{prod.sku || 'N/A'}</span>
                    {prod.requiresPrescription && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded">
                        <ShieldAlert className="w-3 h-3" /> Rx Req
                      </span>
                    )}
                  </td>
                  <td className="p-4 text-slate-400 text-[11px]">
                    {formatDateTime(prod.updatedAt)}
                  </td>
                  <td className="p-4 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => void changeStock(prod.id, (prod.onHand ?? prod.stock) - 1, prod.onHand ?? prod.stock)}
                        disabled={updating !== null || prod.stock === 0}
                        aria-label={`Decrease stock for ${prod.name}`}
                        className="w-11 h-11 disabled:opacity-40 bg-slate-100 hover:bg-slate-200 font-bold rounded-lg text-slate-700"
                        title="Decrease Stock"
                      >
                        -
                      </button>
                      <span className="w-8 text-center font-bold">{prod.stock}</span>
                      <button
                        onClick={() => void changeStock(prod.id, (prod.onHand ?? prod.stock) + 1, prod.onHand ?? prod.stock)}
                        disabled={updating !== null}
                        aria-label={`Increase stock for ${prod.name}`}
                        className="w-11 h-11 disabled:opacity-40 bg-slate-100 hover:bg-slate-200 font-bold rounded-lg text-slate-700"
                        title="Increase Stock"
                      >
                        +
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
}
