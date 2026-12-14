'use client';

import React, { useState, useMemo, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { availabilityOrder, getAvailability } from '@/lib/inventory';
import { useApp } from '@/lib/store';
import { ProductCard } from '@/components/customer/ProductCard';
import { GoogleMapContainer } from '@/components/maps/GoogleMapContainer';
import { StockRequestModal } from '@/components/customer/StockRequestModal';
import {
  Search as SearchIcon,
  Map,
  List,
  Radio,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import Link from 'next/link';

function SearchContent() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get('q') || '';
  const initialCat = searchParams.get('category') || '';

  const { products, stores, userLocation, hasSearchLocation, searchRadius, updateSearchRadius, catalogStatus, distanceStatus } = useApp();

  const [query, setQuery] = useState(initialQuery);
  const [selectedCategory, setSelectedCategory] = useState(initialCat);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'distance' | 'price' | 'availability'>('distance');
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [isStockRequestOpen, setIsStockRequestOpen] = useState(false);

  useEffect(() => {
    setQuery(initialQuery);
    setSelectedCategory(initialCat);
  }, [initialQuery, initialCat]);

  const categories = Array.from(new Set([
    ...products.filter((product) => product.isActive).map((product) => product.category),
    ...(initialCat ? [initialCat] : []),
  ])).filter(Boolean).sort();

  // Attach store details to products
  const productsWithStore = useMemo(() => {
    return products.filter((prod) => prod.isActive && prod.stockVisibility !== 'PRIVATE').map((prod) => {
      const store = stores.find((s) => s.id === prod.storeId);
      if (!store || store.discoverable === false) return null;
      return {
        ...prod,
        store,
        distanceKm: store?.distanceKm ?? Infinity,
      };
    }).filter((item): item is NonNullable<typeof item> => item !== null);
  }, [products, stores]);

  // Filter & Sort Products
  const filteredProducts = useMemo(() => {
    return productsWithStore
      .filter((p) => {
        const matchesQuery =
          !query ||
          p.name.toLowerCase().includes(query.toLowerCase()) ||
          p.category.toLowerCase().includes(query.toLowerCase()) ||
          p.brand?.toLowerCase().includes(query.toLowerCase());

        const matchesCat = !selectedCategory || p.category === selectedCategory;
        const matchesStock = !inStockOnly || getAvailability(p) !== 'OUT_OF_STOCK';
        const matchesDistance = !hasSearchLocation || distanceStatus !== 'ready' || (p.distanceKm ?? Infinity) <= searchRadius;

        return matchesQuery && matchesCat && matchesStock && matchesDistance;
      })
      .sort((a, b) => {
        if (sortBy === 'distance') return (a.distanceKm ?? 0) - (b.distanceKm ?? 0);
        if (sortBy === 'price') return a.price - b.price;
        if (sortBy === 'availability') return availabilityOrder(a, b);
        return 0;
      });
  }, [productsWithStore, query, selectedCategory, inStockOnly, searchRadius, sortBy, hasSearchLocation, distanceStatus]);

  return (
    <div className="space-y-5 pb-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Search nearby</h1>
          <p className="mt-1 text-sm text-slate-600">{hasSearchLocation ? (
            distanceStatus === 'loading' ? 'Calculating driving distances…' : distanceStatus === 'error' ? 'Road distances are temporarily unavailable.' :
            `Within ${searchRadius} km of ${userLocation.formattedAddress.split(',')[0]} by road.`
          ) : 'Set a search location to see distances to verified stores.'}</p>
        </div>
        <Link href="/onboarding" className="inline-flex min-h-11 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-brand-teal hover:bg-teal-50">
          Change location
        </Link>
      </div>
      {/* Header Search Input */}
      <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex gap-2">
          <Input
            type="search"
            aria-label="Search products"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products, brands, or categories"
            icon={<SearchIcon className="w-4 h-4 text-brand-teal" />}
          />
          <div className="flex bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`p-2 rounded-lg text-xs font-bold transition-all ${
                viewMode === 'list' ? 'bg-white text-brand-navy shadow-xs' : 'text-slate-500'
              }`}
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
            >
              <List className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className={`p-2 rounded-lg text-xs font-bold transition-all ${
                viewMode === 'map' ? 'bg-white text-brand-navy shadow-xs' : 'text-slate-500'
              }`}
              aria-label="Map view"
              aria-pressed={viewMode === 'map'}
            >
              <Map className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={inStockOnly}
              onClick={() => setInStockOnly(!inStockOnly)}
              className={`min-h-10 px-3 rounded-xl font-bold transition-colors border ${
                inStockOnly
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                  : 'bg-slate-50 text-slate-600 border-slate-200'
              }`}
            >
              In Stock Only
            </button>

            <select
              aria-label="Product category"
              value={selectedCategory}
              onChange={(event) => setSelectedCategory(event.target.value)}
              className="min-h-10 max-w-[13rem] rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-700"
            >
              <option value="">All categories</option>
              {categories.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
            <select
              aria-label="Sort products"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="bg-slate-50 border border-slate-200 text-slate-700 font-semibold min-h-10 px-3 rounded-xl"
            >
              <option value="distance">Sort: Nearest</option>
              <option value="price">Sort: Price Low to High</option>
              <option value="availability">Sort: Highest Stock</option>
            </select>

            {/* Radius Selector up to 100 KM (Requirement 7) */}
            <select
              aria-label="Search radius"
              value={searchRadius}
              onChange={(e) => updateSearchRadius(Number(e.target.value))}
              className="bg-brand-tealLight border border-brand-teal/40 text-brand-navy font-black min-h-10 px-3 rounded-xl"
            >
              {![1, 2, 5, 10, 25, 50, 75, 100].includes(searchRadius) &&
                <option value={searchRadius}>Radius: {searchRadius} km</option>}
              <option value={1}>Radius: 1 KM</option>
              <option value={2}>Radius: 2 KM</option>
              <option value={5}>Radius: 5 KM</option>
              <option value={10}>Radius: 10 KM</option>
              <option value={25}>Radius: 25 KM</option>
              <option value={50}>Radius: 50 KM</option>
              <option value={75}>Radius: 75 KM</option>
              <option value={100}>Radius: 100 KM (Max)</option>
            </select>
          </div>

          {(query || selectedCategory || inStockOnly || sortBy !== 'distance') && (
            <button type="button" onClick={() => {
              setQuery('');
              setSelectedCategory('');
              setInStockOnly(false);
              setSortBy('distance');
            }} className="min-h-10 rounded-xl px-3 font-semibold text-brand-teal hover:bg-teal-50">
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Main Content: Map or List */}
      {catalogStatus === 'loading' ? (
        <p role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">Loading nearby products…</p>
      ) : catalogStatus === 'error' && !products.length ? (
        <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">The catalogue is unavailable. Refresh the page to try again.</p>
      ) : viewMode === 'map' ? (
        <div className="space-y-4">
          {hasSearchLocation ? (distanceStatus === 'loading' ? <p role="status">Calculating driving distances…</p> : distanceStatus === 'error' ? <p role="status">Road distances are temporarily unavailable.</p> : <GoogleMapContainer radiusKm={searchRadius} stores={stores} />) :
            <Link href="/onboarding" className="block rounded-xl border border-slate-200 bg-white p-5 text-sm font-semibold text-brand-teal">Set your search location to view nearby pins</Link>}

          <div className="space-y-3">
            <h3 className="font-extrabold text-slate-900 text-sm">
              Products Found ({filteredProducts.length})
            </h3>
            <div className="grid grid-cols-1 gap-3">
              {filteredProducts.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-500 px-1">
            <span>Showing {filteredProducts.length} local items</span>
            {query && <span>Filter: &quot;{query}&quot;</span>}
          </div>

          {filteredProducts.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {filteredProducts.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          ) : (
            <div className="bg-white p-6 rounded-3xl border border-slate-200 text-center space-y-4 shadow-soft">
              <div className="p-4 bg-amber-50 text-amber-600 rounded-full w-16 h-16 mx-auto flex items-center justify-center">
                <Radio className="w-8 h-8" />
              </div>
              <div className="space-y-1">
                <h3 className="font-extrabold text-slate-900 text-base">No Local Stock Found</h3>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  {hasSearchLocation && distanceStatus === 'ready' ? `No products match your filters within ${searchRadius} km of your search location.` : 'No products match your filters.'} You can ask local stores for stock.
                </p>
              </div>

              <Button
                variant="teal"
                size="md"
                onClick={() => setIsStockRequestOpen(true)}
                className="gap-2 shadow-md mx-auto"
              >
                <Radio className="w-4 h-4" />
                <span>Send Smart Stock Request</span>
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Stock Request Modal */}
      <StockRequestModal
        initialProductName={query}
        isOpen={isStockRequestOpen}
        onClose={() => setIsStockRequestOpen(false)}
      />
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-500">Loading search...</div>}>
      <SearchContent />
    </Suspense>
  );
}
