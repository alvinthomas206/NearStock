import { NextResponse } from 'next/server';
import { loadPublicCatalog } from '@/lib/firebase/public-catalog';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { products, stores } = await loadPublicCatalog();
    const { id } = await params;
    const product = products.find((entry) => entry.id === id);
    if (!product) return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    return NextResponse.json({ product: { ...product, store: stores.find((s) => s.id === product.storeId) } });
  } catch {
    return NextResponse.json({ error: 'Catalogue unavailable' }, { status: 503 });
  }
}
