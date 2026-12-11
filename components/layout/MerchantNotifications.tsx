'use client';

import * as Dialog from '@radix-ui/react-dialog';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { useApp } from '@/lib/store';
import { markNotificationReadInFirestore } from '@/lib/firebase/services';
import { formatRelativeTime } from '@/lib/utils';

export function MerchantNotifications() {
  const { notifications } = useApp();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const unread = notifications.filter((item) => !item.read);
  const recent = [...notifications].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || content.current?.contains(event.target) || trigger.current?.contains(event.target)) return;
      setOpen(false);
      setError('');
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [open]);

  async function mark(ids: string[]) {
    setBusy(true);
    setError('');
    try { await Promise.all(ids.map(markNotificationReadInFirestore)); }
    catch { setError('Could not update notifications. Try again.'); }
    finally { setBusy(false); }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(value) => { setOpen(value); if (!value) setError(''); }} modal={false}>
      <Dialog.Trigger asChild>
        <button type="button" ref={trigger} aria-label={unread.length ? `Notifications, ${unread.length} unread` : 'Notifications'}
          className="relative grid h-11 w-11 place-items-center rounded-xl text-slate-700 hover:bg-slate-100">
          <Bell size={18} aria-hidden="true" />
          {unread.length > 0 && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-teal-600" />}
        </button>
      </Dialog.Trigger>
      <Dialog.Content ref={content} className="absolute right-2 top-[calc(100%+0.25rem)] z-50 w-[calc(100%_-_1rem)] max-w-[23rem] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card sm:right-12">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-2">
          <Dialog.Title className="font-bold">Notifications</Dialog.Title>
          <Dialog.Description className="sr-only">Recent merchant updates</Dialog.Description>
          <div className="flex items-center gap-2">
            {unread.length > 0 && <button type="button" disabled={busy} onClick={() => void mark(unread.map((item) => item.id))}
              className="min-h-10 rounded-lg px-2 text-xs font-semibold text-brand-teal hover:bg-teal-50">Mark all read</button>}
            <Dialog.Close asChild><button type="button" aria-label="Close notifications" className="grid h-10 w-10 place-items-center rounded-lg hover:bg-slate-100"><X size={17} aria-hidden="true" /></button></Dialog.Close>
          </div>
        </div>
        {error && <p role="alert" className="px-4 pt-2 text-sm text-rose-700">{error}</p>}
        {recent.length ? <ul className="max-h-[min(24rem,55dvh)] divide-y divide-slate-100 overflow-y-auto overscroll-contain">
          {recent.map((item) => <li key={item.id} className={`min-w-0 break-words px-4 py-3 text-sm ${item.read ? '' : 'bg-teal-50/50'}`}>
            <p className="font-semibold">{item.title}</p><p className="text-slate-600">{item.body}</p>
            <p className="mt-1 text-xs text-slate-500">{formatRelativeTime(item.createdAt)}</p>
            <div className="mt-1 flex flex-wrap gap-3">
              {item.linkUrl && /^\/merchant\/[A-Za-z0-9_/-]+$/.test(item.linkUrl) && <Link href={item.linkUrl} onClick={() => setOpen(false)} className="inline-flex min-h-9 items-center text-xs font-semibold text-brand-teal hover:underline">Open details</Link>}
              {!item.read && <button type="button" disabled={busy} onClick={() => void mark([item.id])} className="min-h-9 text-xs font-semibold text-brand-teal hover:underline">Mark read</button>}
            </div>
          </li>)}
        </ul> : <p className="px-4 py-8 text-center text-sm text-slate-600">You’re all caught up.</p>}
      </Dialog.Content>
    </Dialog.Root>
  );
}
