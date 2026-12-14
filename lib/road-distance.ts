import { hasVerifiedStorePin, type MapPoint } from './maps';

type MatrixElement = {
  destinationIndex?: number;
  distanceMeters?: number;
  condition?: string;
  status?: { code?: number };
};

export class RoadDistanceError extends Error {}

export async function driveDistances(origin: MapPoint, destinations: MapPoint[]): Promise<(number | null)[]> {
  if (!destinations.length) return [];
  const apiKey = process.env.GOOGLE_ROUTES_API_KEY || process.env.GOOGLE_MAPS_SERVER_API_KEY;
  if (!apiKey) throw new RoadDistanceError('Road routing is unavailable.');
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
    if (!response.ok) throw new RoadDistanceError('Road routing is unavailable.');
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
    if (providerErrors === batch.length) throw new RoadDistanceError('Road routing is unavailable.');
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
