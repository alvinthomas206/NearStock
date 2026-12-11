'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '@/lib/firebase/client';
import { Logo } from '@/components/ui/logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Mail, ArrowLeft, CheckCircle2 } from 'lucide-react';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [isSubmitted, setIsSubmitted] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    setError('');

    if (!auth) {
      setError('Password reset is temporarily unavailable. Please try again later.');
      return;
    }

    setIsSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setIsSubmitted(true);
    } catch (failure) {
      const code = (failure as { code?: string })?.code;
      if (code === 'auth/user-not-found') {
        setIsSubmitted(true);
      } else if (code === 'auth/too-many-requests') {
        setError('Too many reset requests. Wait a few minutes before trying again.');
      } else {
        setError('Could not request a reset link. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-lg p-6 sm:p-10">
      <div>
        <div className="flex items-center justify-between mb-8">
          <Logo size="md" />
          <Link href="/login" className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Login
          </Link>
        </div>

        <div className="space-y-2 mb-6">
          <h2 className="text-3xl font-black tracking-tight text-brand-navy">Reset Password</h2>
          <p className="text-xs text-slate-500">
            Enter your registered email address to receive password reset instructions.
          </p>
        </div>

        {isSubmitted ? (
          <div className="p-6 bg-emerald-50 rounded-2xl border border-emerald-200 text-center space-y-3">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <h3 className="font-bold text-slate-900 text-base">Check Your Inbox</h3>
            <p className="text-xs text-slate-600">
              If <strong>{email.trim()}</strong> is registered, you’ll receive a password reset link. Check your spam folder if it doesn’t arrive.
            </p>
            <button type="button" className="text-sm font-semibold text-brand-teal hover:underline" onClick={() => setIsSubmitted(false)}>
              Use a different email or try again
            </button>
            <Link href="/login" className="block pt-2">
              <Button variant="teal" size="md" className="w-full">
                Return to Sign In
              </Button>
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} aria-busy={isSubmitting} className="space-y-4">
            <div>
              <label htmlFor="reset-email" className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Email Address
              </label>
              <Input
                id="reset-email"
                type="email"
                autoComplete="email"
                disabled={isSubmitting}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                icon={<Mail className="w-4 h-4 text-slate-400" />}
                placeholder="your-email@example.com"
                required
              />
            </div>

            {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
            <Button type="submit" variant="teal" size="lg" isLoading={isSubmitting} className="w-full shadow-lg">
              {isSubmitting ? 'Requesting link…' : 'Send reset link'}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
