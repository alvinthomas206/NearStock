import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const value = new URL(request.url).searchParams.get('input')?.trim() ?? '';
  if (value.length < 3 || value.length > 250) {
    return NextResponse.json({ error: 'Enter a location between 3 and 250 characters.' }, { status: 400 });
  }
  const key = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  if (!key) return NextResponse.json({ error: 'Address search is not configured. Use a Maps Share link.' }, { status: 503 });
  const query = new URLSearchParams({ input: value, key });
  try {
    const result = await fetch(`https://maps.googleapis.com/maps/api/place/autocomplete/json?${query}`, {
      signal: AbortSignal.timeout(6000), cache: 'no-store',
    });
    if (!result.ok) throw new Error('Upstream request failed');
    const data = await result.json();
    if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') throw new Error('Google did not return locations');
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: 'Google address lookup is unavailable. Use a Maps Share link.' }, { status: 502 });
  }
}
