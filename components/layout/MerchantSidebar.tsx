'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Store as StoreIcon,
  Package,
  Layers,
  ClipboardList,
  Receipt,
  Settings,
  ArrowLeft,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { Logo } from '../ui/logo';
import { cn } from '@/lib/utils';
import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';
import { pageModules } from '@/lib/merchant-modules';
import { useApp } from '@/lib/store';

export const MerchantSidebar: React.FC = () => {
  const pathname = usePathname();
  const { settings } = useMerchantModules();
  const router = useRouter();
  const { reservations, logout } = useApp();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [pathname]);

  const handleLogout = () => {
    logout();
    router.push('/');
  };

  const pendingBookingsCount = reservations.filter(
    (r) => r.status === 'PENDING' || r.status === 'CONFIRMED'
  ).length;

  const navItems = [
    { label: 'Point of sale', href: '/merchant/pos', icon: Receipt },
    { label: 'Sales & invoices', href: '/merchant/sales', icon: ClipboardList },
    { label: 'Overview', href: '/merchant/overview', icon: LayoutDashboard },
    { label: 'Store Profile', href: '/merchant/store', icon: StoreIcon },
    { label: 'Products', href: '/merchant/products', icon: Package },
    { label: 'Reports', href: '/merchant/reports', icon: LayoutDashboard },
    { label: 'Accounting', href: '/merchant/accounting', icon: Receipt },
    { label: 'Purchases', href: '/merchant/purchases', icon: Receipt },
    { label: 'Suppliers', href: '/merchant/suppliers', icon: StoreIcon },
    { label: 'Customers', href: '/merchant/customers', icon: ClipboardList },
    { label: 'Inventory', href: '/merchant/inventory', icon: Layers },
    { label: 'Branches', href: '/merchant/branches', icon: StoreIcon },
    {
      label: 'Bookings',
      href: '/merchant/bookings',
      icon: ClipboardList,
      badge: pendingBookingsCount > 0 ? pendingBookingsCount : undefined,
    },
    { label: 'Orders', href: '/merchant/orders', icon: Receipt },
    { label: 'Settings', href: '/merchant/settings', icon: Settings },
  ];

  return (
    <aside className="bg-brand-navy text-white lg:sticky lg:top-0 lg:h-[100dvh] lg:w-60 lg:shrink-0 lg:overflow-y-auto">
      <div className="flex min-h-16 items-center justify-between px-4 lg:hidden">
        <Link href="/merchant/overview"><Logo size="sm" className="[&_span]:text-white [&_.text-brand-navy]:text-white" /></Link>
        <button type="button" aria-expanded={expanded} aria-controls="merchant-navigation" aria-label={expanded ? "Close navigation" : "Open navigation"} onClick={() => setExpanded(!expanded)} className="grid h-11 w-11 place-items-center rounded-xl hover:bg-white/10">
          {expanded ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>
      <div id="merchant-navigation" className={cn("p-3 lg:flex lg:min-h-full lg:flex-col lg:justify-between lg:p-4", expanded ? "block" : "hidden")}>
      <div>
        <div className="hidden px-3 py-4 mb-4 border-b border-white/10 lg:block">
          <Link href="/merchant/overview"><Logo size="sm" className="[&_span]:text-white [&_.text-brand-navy]:text-white" /></Link>
        </div>
        <nav aria-label="Merchant navigation" className="space-y-1">
          {navItems.filter((item) => !pageModules[item.href] || settings.enabled[pageModules[item.href]]).map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200',
                  isActive
                    ? 'bg-brand-teal text-white shadow-md shadow-brand-teal/20 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                )}
              >
                <div className="flex items-center gap-3">
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </div>
                {item.badge && (
                  <span className="bg-rose-500 text-white text-[11px] font-bold px-2 py-0.5 rounded-full">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-slate-700/50">
        <button
          type="button"
          onClick={handleLogout}
          className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-400 hover:text-rose-400 transition-colors w-full text-left cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out of Merchant Portal</span>
        </button>
      </div>
      </div>
    </aside>
  );
};
