'use client';

import { useState } from 'react';
import { Navigation } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GoogleMapsLinkField } from './GoogleMapsLinkField';
import type { LocationCoordinates } from '@/lib/types';
import type { VerifiedMapPin } from '@/lib/maps';

export function LocationAutocomplete({ onSelectLocation }: { onSelectLocation: (coords: LocationCoordinates | null) => void }) {
  const [link, setLink] = useState('');
  const [pin, setPin] = useState<VerifiedMapPin | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');

  function locate() {
    setError('');
    if (!navigator.geolocation) { setError('GPS is unavailable here. Use a Google Maps Share link instead.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setPin(null);
      setLink('');
      onSelectLocation({ lat: coords.latitude, lng: coords.longitude, formattedAddress: 'Current location' });
      setLocating(false);
    }, () => {
      setError('Could not get your location. Check location permissions or use a Google Maps Share link.');
      setLocating(false);
    }, { timeout: 10000, maximumAge: 30000 });
  }

  return <div className="space-y-3">
    <Button onClick={locate} type="button" variant="outline" isLoading={locating} className="w-full">
      <Navigation size={16} aria-hidden="true" /> Use current location
    </Button>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    <GoogleMapsLinkField value={link} pin={pin}
      instruction="You can also paste a short Share link to choose a different search origin."
      onChange={(value) => { setLink(value); setPin(null); onSelectLocation(null); }}
      onVerify={(verified) => {
        setPin(verified);
        onSelectLocation({ lat: verified.lat, lng: verified.lng, formattedAddress: verified.label });
      }} />
  </div>;
}
