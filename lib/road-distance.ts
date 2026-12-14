import { hasVerifiedStorePin, type MapPoint } from './maps';

type MatrixElement = {
  destinationIndex?: number;
  distanceMeters?: number;
  condition?: string;
  status?: { code?: number };
};

export class RoadDistanceError extends Error {
  constructor(readonly reason: string) { super('Road routing is unavailable.'); }
}

export function routeKeySource() {
  if (process.env.GOOGLE_ROUTES_API_KEY?.trim()) return 'dedicated';
  return process.env.GOOGLE_MAPS_SERVER_API_KEY?.trim() ? 'shared' : 'missing';
}

export async function driveDistances(origin: MapPoint, destinations: MapPoint[]): Promise<(number | null)[]> {
  if (!destinations.length) return [];
  const apiKey = process.env.GOOGLE_ROUTES_API_KEY?.trim() || process.env.GOOGLE_MAPS_SERVER_API_KEY?.trim();
  if (!apiKey) throw new RoadDistanceError('ROUTES_KEY_MISSING');
  const waypoint = (point: MapPoint) => ({ waypoint: { location: {
    latLng: { latitude: point.lat, longitude: point.lng },
  } } });
  const distances: (number | null)[] = [];
  for (let offset = 0; offset < destinations.length; offset += 100) {
    const batch = destinations.slice(offset, offset + 100);
    const response = await fetch('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'destinationIndex,status,condition,distanceMeters',
      },
      body: JSON.stringify({
        origins: [waypoint(origin)], destinations: batch.map(waypoint), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE',
      }),
    });
    if (!response.ok) {
      type ErrorResponse = { error?: { status?: string; details?: { reason?: string }[] } };
      const payload = await response.json().catch(() => null) as ErrorResponse | ErrorResponse[] | null;
      const failure = (Array.isArray(payload) ? payload.find((item) => item.error) : payload)?.error;
      const safeCode = (code: unknown): code is string => typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,70}$/.test(code);
      const reason = failure?.details?.find((detail) => safeCode(detail.reason))?.reason;
      throw new RoadDistanceError(reason ?? (safeCode(failure?.status) ? failure.status : `ROUTES_HTTP_${response.status}`));
    }
    const rows: MatrixElement[] = await response.json();
    const result = new Array<number | null>(batch.length).fill(null);
    let providerErrors = 0;
    for (const row of rows) {
      const index = row.destinationIndex ?? 0;
      if (!Number.isInteger(index) || index < 0 || index >= batch.length) continue;
      if (row.status?.code) { providerErrors++; continue; }
      if (row.condition === 'ROUTE_EXISTS' && Number.isFinite(row.distanceMeters ?? 0) && (row.distanceMeters ?? 0) >= 0) {
        result[index] = (row.distanceMeters ?? 0) / 1000;
      }
    }
    if (providerErrors === batch.length) throw new RoadDistanceError('ROUTES_MATRIX_UNAVAILABLE');
    distances.push(...result);
  }
  return distances;
}

export async function roadDistancesByStore<T extends { id: string; lat?: number; lng?: number; locationVerifiedAt?: string; googleMapsLink?: string }>(
  origin: MapPoint, stores: T[],
) {
  const pinned = stores.flatMap((store) => hasVerifiedStorePin(store) ? [{ id: store.id, lat: store.lat, lng: store.lng }] : []);
  const values = await driveDistances(origin, pinned);
  return new Map(pinned.map((store, index) => [store.id, values[index]]));
}
