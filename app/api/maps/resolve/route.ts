import { NextResponse } from 'next/server';
import { z } from 'zod';
import { MapsLinkError, resolveGoogleMapsLink } from '@/lib/maps-server';

export async function POST(request: Request) {
  const input = z.object({ link: z.string().max(512) }).safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Enter a Google Maps Share link.' }, { status: 400 });
  try {
    return NextResponse.json(await resolveGoogleMapsLink(input.data.link));
  } catch (error) {
    const known = error instanceof MapsLinkError;
    return NextResponse.json({ error: known ? error.message : 'The map pin could not be verified.' }, { status: known ? error.status : 502 });
  }
}
