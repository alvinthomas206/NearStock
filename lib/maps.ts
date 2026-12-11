export type MapPoint = { lat: number; lng: number };
export type VerifiedMapPin = MapPoint & { googleMapsLink: string; label: string };

export function validPoint(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && typeof lng === 'number' &&
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export function shortMapsLink(raw: string): string | null {
  const match = /^https:\/\/maps\.app\.goo\.gl\/([A-Za-z0-9_-]{5,80})\/?(?:\?[^\s#]*)?$/.exec(raw.trim());
  return match ? `https://maps.app.goo.gl/${match[1]}` : null;
}

export function hasVerifiedStorePin(store: { lat?: number; lng?: number; googleMapsLink?: string; locationVerifiedAt?: string }): store is { lat: number; lng: number; googleMapsLink: string; locationVerifiedAt: string } {
  return Boolean(store.locationVerifiedAt && store.googleMapsLink && shortMapsLink(store.googleMapsLink) &&
    validPoint(store.lat, store.lng));
}

export function coordinatesFromParams(params: URLSearchParams, latKey: string, lngKey: string): MapPoint | null {
  const latText = params.get(latKey);
  const lngText = params.get(lngKey);
  if (!latText?.trim() || !lngText?.trim()) return null;
  const lat = Number(latText);
  const lng = Number(lngText);
  return validPoint(lat, lng) ? { lat, lng } : null;
}

export function googleDirections(destination: MapPoint, origin?: MapPoint) {
  const params = new URLSearchParams({ api: '1', destination: `${destination.lat},${destination.lng}`, travelmode: 'driving' });
  if (origin) params.set('origin', `${origin.lat},${origin.lng}`);
  return `https://www.google.com/maps/dir/?${params}`;
}
