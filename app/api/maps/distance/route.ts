import { NextResponse } from 'next/server';
import { driveDistances } from '@/lib/road-distance';
import { coordinatesFromParams } from '@/lib/maps';
import { MapsLinkError, resolveGoogleMapsLink } from '@/lib/maps-server';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = coordinatesFromParams(searchParams, 'originLat', 'originLng');
  if (!origin) return NextResponse.json({ error: 'A valid search origin is required.' }, { status: 400 });
  try {
    const pin = await resolveGoogleMapsLink(searchParams.get('link') ?? '');
    const [distanceKm] = await driveDistances(origin, [pin]);
    return NextResponse.json({ origin, destination: pin, distanceKm, method: 'DRIVING' }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof MapsLinkError ? error.message : 'Distance could not be calculated.' },
      { status: error instanceof MapsLinkError ? error.status : 502 });
  }
}
