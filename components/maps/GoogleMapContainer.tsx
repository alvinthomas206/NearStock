'use client';

import { useState } from 'react';
import { MapPin } from 'lucide-react';
import { hasVerifiedStorePin } from '@/lib/maps';
import { formatDistanceKm } from '@/lib/utils';
import type { Store } from '@/lib/types';
import { PinPreview } from './GoogleMapsLinkField';

export function GoogleMapContainer({ radiusKm, stores }: {
  radiusKm: number;
  stores: Store[];
}) {
  const [selectedId, select] = useState('');
  const pins = stores.filter((store) => hasVerifiedStorePin(store) && store.discoverable !== false)
    .filter((store) => (store.distanceKm ?? Infinity) <= radiusKm).sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  const selected = pins.find((pin) => pin.id === selectedId) ?? pins[0];
  if (!selected) {
    return <p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">No verified stores with a driving route within {radiusKm} km.</p>;
  }
  return (
    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2">
        {pins.map((pin) => <button key={pin.id} type="button" onClick={() => select(pin.id)} aria-pressed={selected.id === pin.id}
          className={`flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm ${selected.id === pin.id ? 'bg-teal-50 text-teal-950' : 'hover:bg-slate-50'}`}>
          <MapPin size={16} className="shrink-0 text-brand-teal" aria-hidden="true" />
          <span className="min-w-0"><strong className="block truncate">{pin.name}</strong><span className="text-xs">{formatDistanceKm(pin.distanceKm)}</span></span>
        </button>)}
      </div>
      <PinPreview pin={{ lat: selected.lat, lng: selected.lng, googleMapsLink: selected.googleMapsLink!, label: selected.name }} />
    </div>
  );
}
