import { NextResponse } from 'next/server';
import { loadPublicCatalog } from '@/lib/firebase/public-catalog';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json(await loadPublicCatalog());
  } catch (error) {
    console.error('Public catalogue unavailable', error);
    return NextResponse.json({ error: 'Catalogue unavailable' }, { status: 503 });
  }
}
