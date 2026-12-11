'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Logo } from '@/components/ui/logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Mail, Lock, UserCheck, Store, AlertCircle, ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { useApp } from '@/lib/store';

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get('next');
  const customerDestination = next && /^\/reserve\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(next) ? next : '/dashboard';
  const initialPortal = searchParams.get('portal') === 'merchant' ? 'MERCHANT' : 'CUSTOMER';

  const { login, user, isLoaded } = useApp();
  const [portal, setPortal] = useState<'CUSTOMER' | 'MERCHANT'>(initialPortal);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  // Automatic session routing for authenticated users
  useEffect(() => {
    if (isLoaded && user) {
      if (user.role === 'MERCHANT') {
        if (user.merchantStatus === 'APPROVED') {
          router.push('/merchant/overview');
        } else {
          router.push('/merchant/application-status');
        }
      } else if (user.role === 'ADMIN') {
        router.push('/admin/overview');
      } else {
        router.push(customerDestination);
      }
    }
  }, [isLoaded, user, router, customerDestination]);

  const handlePortalSwitch = (selectedPortal: 'CUSTOMER' | 'MERCHANT') => {
    setPortal(selectedPortal);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    
    if (!email.trim() || !password) {
      setError('Please enter both Email Address and Password.');
      return;
    }

    setIsLoading(true);

    try {
      await login(email.trim(), password, portal);
    } catch (failure) {
      const err = failure as { code?: string; message?: string };
      if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(err.code ?? '')) {
        setError('That email and password do not match. Check your details or reset your password.');
      } else if (err.code === 'permission-denied') {
        setError('Your account could not be loaded. Try again in a moment.');
      } else if (err.code === 'auth/too-many-requests') {
        setError('Too many sign-in attempts. Wait a few minutes and try again.');
      } else {
        setError(err.code ? 'Sign-in is temporarily unavailable. Please try again.' : err.message ?? 'Sign-in failed.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col justify-between p-6 sm:p-10">
      <div>
        <div className="flex items-center justify-between mb-6">
          <Link href="/" className="flex items-center gap-1 text-xs text-brand-navy font-bold hover:underline">
            <ArrowLeft className="w-4 h-4" />
            Back
          </Link>
          <Logo size="sm" />
        </div>

        <div className="space-y-2 mb-6">
          <h2 className="text-3xl font-black tracking-tight text-brand-navy">
            {portal === 'MERCHANT' ? 'Merchant sign-in' : 'Customer sign-in'}
          </h2>
          <p className="text-xs text-slate-500">
            {portal === 'CUSTOMER' ? 'Browse nearby products and manage reservations.' : 'Manage your store, inventory, and bookings.'}
          </p>
        </div>

        {/* Portal Selection Tabs (Requirement 11, 12, 13) */}
        <div className="bg-slate-100 p-1.5 rounded-2xl flex gap-1 mb-6 border border-slate-200">
          <button
            type="button"
            aria-pressed={portal === 'CUSTOMER'}
            disabled={isLoading}
            onClick={() => handlePortalSwitch('CUSTOMER')}
            className={`flex-1 min-h-11 px-2 text-sm font-black rounded-xl flex items-center justify-center gap-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal ${
              portal === 'CUSTOMER' ? 'bg-white text-brand-navy shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <UserCheck className="w-4 h-4 text-emerald-500" />
            Customer Login
          </button>
          <button
            type="button"
            aria-pressed={portal === 'MERCHANT'}
            disabled={isLoading}
            onClick={() => handlePortalSwitch('MERCHANT')}
            className={`flex-1 min-h-11 px-2 text-sm font-black rounded-xl flex items-center justify-center gap-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal ${
              portal === 'MERCHANT' ? 'bg-white text-brand-navy shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Store className="w-4 h-4 text-brand-teal" />
            Merchant Login
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold rounded-xl mb-4 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} aria-busy={isLoading} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-bold text-slate-700 mb-1">
              Email address
            </label>
            <Input
              id="login-email"
              type="email"
              autoComplete="username"
              disabled={isLoading}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              icon={<Mail className="w-4 h-4 text-slate-400" />}
              placeholder="e.g. name@example.com"
              required
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="login-password" className="block text-sm font-bold text-slate-700">
                Password
              </label>
              <Link
                href="/forgot-password"
                className="text-[11px] text-brand-teal font-bold hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            
            <div className="relative">
              <Input
                id="login-password"
                className="pr-14"
                autoComplete="current-password"
                disabled={isLoading}
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                icon={<Lock className="w-4 h-4 text-slate-400" />}
                placeholder="••••••••"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-xl text-slate-500 hover:text-brand-teal focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <Button type="submit" variant="teal" size="lg" isLoading={isLoading} className="w-full shadow-lg font-extrabold mt-2">
            {isLoading ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </div>

      <div className="text-center pt-6 border-t border-slate-100 mt-6">
        <p className="text-xs text-slate-500">
          Don&apos;t have an account?{' '}
          <Link
            href={portal === 'MERCHANT' ? '/merchant/register' : '/signup'}
            className="text-brand-teal font-extrabold hover:underline"
          >
            {portal === 'MERCHANT' ? 'Register Merchant Store' : 'Create Customer Account'}
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-400 font-bold">Loading portal...</div>}>
      <LoginContent />
    </Suspense>
  );
}
