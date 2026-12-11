'use client';

import { useId, useRef, useState } from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { shortMapsLink, type VerifiedMapPin } from '@/lib/maps';

export function PinPreview({ pin }: { pin: VerifiedMapPin }) {
  const query = new URLSearchParams({ q: `${pin.lat},${pin.lng}`, z: '16', output: 'embed' });
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="Verified map pin">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-3">
        <p className="flex items-center gap-2 text-sm font-semibold"><MapPin size={16} className="shrink-0 text-brand-teal" aria-hidden="true" />{pin.label}</p>
        <a href={pin.googleMapsLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-teal hover:underline">
          Open in Google Maps <ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
      <iframe title={`Map pin for ${pin.label}`} src={`https://www.google.com/maps?${query}`}
        loading="lazy" referrerPolicy="no-referrer" className="h-56 w-full border-0 bg-slate-100" />
    </section>
  );
}

export function GoogleMapsLinkField({ value, onChange, pin, onVerify, instruction }: {
  value: string;
  onChange: (value: string) => void;
  pin: VerifiedMapPin | null;
  onVerify: (pin: VerifiedMapPin) => void;
  instruction?: string;
}) {
  const id = useId();
  const revision = useRef(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const verified = pin && shortMapsLink(value) === pin.googleMapsLink;

  async function verify() {
    setError('');
    const link = shortMapsLink(value);
    if (!link) { setError('Paste a Share link starting with https://maps.app.goo.gl/.'); return; }
    const current = ++revision.current;
    setLoading(true);
    try {
      const response = await fetch('/api/maps/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link }),
      });
      const result = await response.json();
      if (current !== revision.current) return;
      if (!response.ok) throw new Error(result.error || 'The pin could not be verified.');
      onVerify(result);
    } catch (failure) {
      if (current === revision.current) setError(failure instanceof Error ? failure.message : 'Could not verify the pin.');
    } finally {
      if (current === revision.current) setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-900">Google Maps Share link</label>
      <p id={`${id}-help`} className="text-xs leading-relaxed text-slate-600">
        {instruction ?? 'Open your store or drop a pin in Google Maps. Select Share, copy the short link, and paste it here.'}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id={id} type="url" maxLength={512} autoComplete="off" inputMode="url" spellCheck={false}
          value={value} placeholder="https://maps.app.goo.gl/…" aria-invalid={Boolean(error)} aria-describedby={`${id}-help`}
          onChange={(event) => { revision.current++; setLoading(false); setError(''); onChange(event.target.value); }} />
        <Button type="button" variant="outline" className="shrink-0" isLoading={loading} onClick={() => void verify()}>
          {loading ? 'Verifying…' : 'Verify pin'}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {verified && <><p role="status" className="text-sm font-medium text-teal-800">Pin verified. Check that it marks the right location.</p><PinPreview pin={pin} /></>}
    </div>
  );
}
