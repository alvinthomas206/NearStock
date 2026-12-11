'use client';

import { useParams } from 'next/navigation';
import { ProductForm } from '@/components/merchant/ProductForm';
import { useApp } from '@/lib/store';

export default function EditProductPage() {
  const params = useParams<{ id: string }>();
  const { products, stores, user } = useApp();
  const product = products.find((entry) => entry.id === params.id &&
    stores.some((store) => store.id === entry.storeId && store.ownerId === user?.id));
  if (!product) return <p role="status" className="text-sm text-slate-600">Product unavailable or still loading.</p>;
  return <ProductForm key={product.id} product={product} />;
}
