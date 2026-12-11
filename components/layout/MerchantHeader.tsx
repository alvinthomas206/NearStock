'use client';

import Link from 'next/link';
import { Search } from 'lucide-react';
import { MerchantNotifications } from './MerchantNotifications';
import { useApp } from '@/lib/store';

export function MerchantHeader() {
  const { stores, user } = useApp();
  const store = stores.find((entry) => entry.ownerId === user?.id);
  const name = store?.name || user?.merchantRegistration?.shopName || 'Merchant workspace';

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <div className="min-w-0">
          <p className="truncate font-bold text-slate-900">{name}</p>
          {store?.formattedAddress && <p className="truncate text-xs text-slate-600">{store.formattedAddress}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Link href="/merchant/products" aria-label="Find a product" className="inline-flex h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100">
            <Search size={18} aria-hidden="true" /> <span className="hidden sm:inline">Find product</span>
          </Link>
          <MerchantNotifications />
          <Link href="/merchant/store" aria-label="Edit store profile" className="grid h-10 w-10 place-items-center rounded-full bg-brand-navy text-sm font-semibold text-white hover:bg-slate-700">
            {user?.name?.slice(0, 1).toUpperCase() || 'M'}
          </Link>
        </div>
      </div>
    </header>
  );
}
