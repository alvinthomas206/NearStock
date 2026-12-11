'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useApp } from '@/lib/store';
import { Logo } from '@/components/ui/logo';
import { ArrowRight, MapPin, Search, Store } from 'lucide-react';

export default function WelcomePage() {
  const router = useRouter();
  const { user, isLoaded } = useApp();

  // Automatic session routing for authenticated users
  useEffect(() => {
    if (user) {
      if (user.role === 'MERCHANT') {
        if (user.merchantStatus === 'APPROVED') {
          router.push('/merchant/overview');
        } else {
          router.push('/merchant/application-status');
        }
      } else if (user.role === 'ADMIN') {
        router.push('/admin/overview');
      } else {
        router.push('/dashboard');
      }
    }
  }, [user, router]);

  return (
    <main className="min-h-[100dvh] bg-[#F5F9FC]">
      <header className="mx-auto flex min-h-20 max-w-7xl items-center justify-between gap-3 px-5 sm:px-8">
        <Link href="/" aria-label="NearStock home"><Logo size="md" /></Link>
        <Link href="/login" className="inline-flex min-h-11 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50">
          Sign in
        </Link>
      </header>
      <div className="mx-auto grid max-w-7xl gap-5 px-5 pb-10 sm:px-8 lg:grid-cols-[1.75fr_1fr]">
        <section className="flex min-h-[28rem] flex-col justify-center rounded-[2rem] bg-gradient-to-br from-brand-navy via-slate-900 to-teal-950 p-7 text-white sm:p-12">
          <h1 className="max-w-2xl text-5xl font-black leading-[1.05] tracking-tight sm:text-6xl">
            Find it nearby.<br /><span className="text-teal-200">Reserve it. Get it.</span>
          </h1>
          <p className="mt-6 max-w-lg text-base leading-relaxed text-slate-200 sm:text-lg">
            Check what’s in stock at local stores and reserve it for pickup.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/search" className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-teal-200 px-5 font-semibold text-slate-950 hover:bg-teal-100">
              <Search size={18} aria-hidden="true" /> Search nearby
            </Link>
            <Link href="/signup" className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-white/35 px-5 font-semibold text-white hover:bg-white/10">
              Create account <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </section>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-1">
          <section className="flex flex-col rounded-[1.75rem] border border-slate-200 bg-white p-7">
            <MapPin className="mb-5 text-brand-teal" size={26} aria-hidden="true" />
            <h2 className="text-xl font-bold text-slate-900">Shopping near you</h2>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-600">Set your location to see stores within pickup distance.</p>
            <Link href="/onboarding" className="mt-4 inline-flex min-h-11 items-center gap-2 font-semibold text-brand-teal hover:underline">
              Set location <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
          <section className="flex flex-col rounded-[1.75rem] border border-slate-200 bg-white p-7">
            <Store className="mb-5 text-brand-teal" size={26} aria-hidden="true" />
            <h2 className="text-xl font-bold text-slate-900">For local merchants</h2>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-600">List products, update stock, and manage pickup bookings.</p>
            <Link href="/merchant/register" className="mt-4 inline-flex min-h-11 items-center gap-2 font-semibold text-brand-teal hover:underline">
              Register a store <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
        </div>
      </div>
      <footer className="mx-auto flex max-w-7xl flex-wrap gap-x-6 gap-y-3 border-t border-slate-200 px-5 py-6 text-sm text-slate-600 sm:px-8" aria-label="NearStock information">
        <Link href="/about" className="hover:text-brand-teal hover:underline">About</Link>
        <Link href="/help" className="hover:text-brand-teal hover:underline">Help</Link>
        <Link href="/privacy" className="hover:text-brand-teal hover:underline">Privacy</Link>
        <Link href="/terms" className="hover:text-brand-teal hover:underline">Terms</Link>
      </footer>
    </main>
  );
}
