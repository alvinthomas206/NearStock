'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react';
import { Logo } from '@/components/ui/logo';
import { Button } from '@/components/ui/button';
import { LocationAutocomplete } from '@/components/maps/LocationAutocomplete';
import { useApp } from '@/lib/store';
import type { LocationCoordinates } from '@/lib/types';

const radii = [1, 2, 5, 10, 25, 50, 75, 100];

export default function OnboardingPage() {
  const router = useRouter();
  const { userLocation, hasSearchLocation, updateLocation, searchRadius, updateSearchRadius } = useApp();
  const [draftLocation, setDraftLocation] = useState<LocationCoordinates | null>();
  const [draftRadius, setDraftRadius] = useState<number>();
  const location = draftLocation === undefined ? (hasSearchLocation ? userLocation : null) : draftLocation;
  const radius = draftRadius ?? searchRadius;

  return (
    <main className="grid min-h-[100dvh] place-items-center bg-slate-100 px-3 py-4 sm:px-6 sm:py-10">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm md:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)]">
        <aside className="flex flex-col justify-between gap-5 bg-gradient-to-br from-brand-navy to-teal-950 p-5 text-white sm:p-8 md:p-10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Logo size="sm" />
            <Link href="/search" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-teal-100 hover:bg-white/10">
              <ArrowLeft size={15} aria-hidden="true" /> Back to search
            </Link>
          </div>
          <div className="md:pb-3">
            <h1 className="max-w-sm text-3xl font-bold tracking-tight sm:text-4xl">Where are you shopping?</h1>
            <p className="mt-2 max-w-xs text-sm leading-relaxed text-teal-50/90">Choose a starting point to see straight-line distances to verified stores.</p>
          </div>
        </aside>

        <div className="min-w-0 space-y-6 p-4 sm:p-7 md:p-8">
          <section aria-labelledby="search-location-title" className="space-y-3">
            <h2 id="search-location-title" className="text-lg font-semibold text-slate-900">Search location</h2>
            <LocationAutocomplete onSelectLocation={setDraftLocation} />
            <div role="status" className="flex min-h-12 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              <MapPin className="shrink-0 text-brand-teal" size={17} aria-hidden="true" />
              <span className="break-words">{location?.formattedAddress || 'No location selected'}</span>
            </div>
          </section>

          <fieldset className="space-y-3 border-t border-slate-200 pt-3">
            <legend className="pr-3 font-semibold text-slate-900">Search radius</legend>
            <div className="grid grid-cols-4 gap-1.5">
              {radii.map((value) => (
                <button key={value} type="button" aria-pressed={radius === value} onClick={() => setDraftRadius(value)}
                  className={`min-h-11 rounded-xl border px-1 text-sm font-medium ${radius === value ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-teal-50'}`}>
                  {value} km
                </button>
              ))}
            </div>
            <label htmlFor="search-radius" className="flex justify-between text-sm text-slate-600">
              Custom radius <span className="font-semibold text-brand-teal">{radius} km</span>
            </label>
            <input id="search-radius" type="range" min={1} max={100} step={1} value={radius}
              onChange={(event) => setDraftRadius(Number(event.target.value))}
              className="h-7 w-full cursor-pointer accent-brand-teal" />
          </fieldset>

          <Button type="button" variant="teal" size="lg" className="w-full" disabled={!location}
            onClick={() => {
              if (!location) return;
              updateLocation(location);
              updateSearchRadius(radius);
              router.push('/search');
            }}>
            Search nearby <ArrowRight size={18} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </main>
  );
}
