import { NextResponse } from 'next/server';
import { coordinatesFromParams, googleDirections } from '@/lib/maps';
import { MapsLinkError, resolveGoogleMapsLink } from '@/lib/maps-server';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = coordinatesFromParams(searchParams, 'originLat', 'originLng');
  if (!origin && (searchParams.has('originLat') || searchParams.has('originLng'))) {
    return NextResponse.json({ error: 'Enter a valid origin.' }, { status: 400 });
  }
  try {
    const pin = await resolveGoogleMapsLink(searchParams.get('link') ?? '');
    return NextResponse.json({ directionsUrl: googleDirections(pin, origin ?? undefined), mode: 'DRIVING' });
  } catch (error) {
    return NextResponse.json({ error: error instanceof MapsLinkError ? error.message : 'Directions are unavailable.' },
      { status: error instanceof MapsLinkError ? error.status : 502 });
  }
}
