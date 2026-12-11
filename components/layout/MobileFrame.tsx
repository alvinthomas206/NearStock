'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { CustomerHeader } from './CustomerHeader';
import { BottomNav } from './BottomNav';

interface MobileFrameProps {
  children: React.ReactNode;
}

export const MobileFrame: React.FC<MobileFrameProps> = ({ children }) => {
  const pathname = usePathname();

  const isAuthPage = ['/login', '/signup', '/forgot-password'].some((p) =>
    pathname.startsWith(p)
  );
  const isOnboarding = pathname === '/onboarding';
  const isMerchantPage = pathname.startsWith('/merchant');
  const isLanding = pathname === '/';
  const isAdmin = pathname.startsWith('/admin');

  // Merchant pages: render as-is
  if (isMerchantPage || isAdmin || isLanding || isOnboarding) {
    return <>{children}</>;
  }

  if (isAuthPage) {
    return (
      <main className="min-h-[100dvh] bg-slate-100 px-4 py-6 sm:grid sm:place-items-center sm:px-8 sm:py-12">
        <div className="mx-auto grid w-full max-w-4xl overflow-hidden rounded-3xl bg-white shadow-card md:grid-cols-[0.9fr_1.1fr]">
          <aside className="hidden flex-col justify-end bg-gradient-to-br from-brand-navy via-slate-900 to-teal-950 p-10 text-white md:flex">
            <p className="mb-4 text-sm font-semibold text-teal-200">NearStock</p>
            <p className="text-4xl font-black leading-tight">Find it nearby.<br />Reserve it. Get it.</p>
          </aside>
          {children}
        </div>
      </main>
    );
  }

  // Customer app pages: full-width desktop layout
  return (
    <div className="min-h-[100dvh] bg-[#F5F9FC] text-slate-800 flex flex-col antialiased">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:z-[60] focus:rounded-lg focus:bg-white focus:p-3">
        Skip to content
      </a>
      <CustomerHeader />

      <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pt-8 xl:pb-10">
        {children}
      </main>

      {/* Bottom nav only on mobile */}
      <BottomNav />
    </div>
  );
};
