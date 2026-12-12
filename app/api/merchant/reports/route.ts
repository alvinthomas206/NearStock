import { enforceModules, merchantSettings } from '@/lib/firebase/merchant-modules';
import { NextResponse } from 'next/server';
import { access, failure, identifier, verifyBranch } from '@/lib/firebase/pos-server';
import { balanceOf } from '@/lib/inventory';
import { PosError, type Invoice } from '@/lib/pos';
import type { Product } from '@/lib/types';

export const dynamic = 'force-dynamic';

function day(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new PosError('Enter valid report dates.');
  const parsed = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new PosError('Enter valid report dates.');
  }
  return parsed.getTime();
}

export async function GET(request: Request) {
  try {
    const { db, uid } = await access(request);
    const params = new URL(request.url).searchParams;
    const branchId = identifier.safeParse(params.get('storeId'));
    if (!branchId.success) throw new PosError('Select a branch.');
    const from = params.get('from');
    const to = params.get('to');
    const start = day(from);
    const end = day(to);
    if (end < start || (end - start) / 86_400_000 > 90) throw new PosError('Choose up to 91 days.');
    const branch = await verifyBranch(db, uid, branchId.data);
    const configuration = await merchantSettings(db, uid);
    enforceModules(configuration, 'reports');
    const [invoices, products] = await Promise.all([
      branch.ref.collection('posInvoices').where('day', '>=', from).where('day', '<=', to).limit(2001).get(),
      db.collection('products').where('storeId', '==', branchId.data).limit(2001).get(),
    ]);
    if (invoices.size > 2000 || products.size > 2000) {
      throw new PosError('This report exceeds its record limit. Shorten the sales date range or select another branch.', 422);
    }
    const daily = new Map<string, { day: string; sales: number; totalPaise: number }>();
    const items = new Map<string, { productId: string; name: string; units: number; totalPaise: number }>();
    const totals = { sales: 0, totalPaise: 0, units: 0 };
    for (const document of invoices.docs) {
      const invoice = document.data() as Invoice;
      if (invoice.kind !== 'SALE') continue;
      totals.sales++;
      totals.totalPaise += invoice.totals.totalPaise;
      const date = daily.get(invoice.day) ?? { day: invoice.day, sales: 0, totalPaise: 0 };
      date.sales++;
      date.totalPaise += invoice.totals.totalPaise;
      daily.set(invoice.day, date);
      for (const line of invoice.lines) {
        totals.units += line.quantity;
        const item = items.get(line.productId) ?? { productId: line.productId, name: line.name, units: 0, totalPaise: 0 };
        item.units += line.quantity;
        item.totalPaise += line.totalPaise;
        items.set(line.productId, item);
      }
    }
    const stock = { products: 0, physical: 0, held: 0, available: 0, low: 0, out: 0, reconciliation: 0 };
    for (const document of products.docs) {
      const product = document.data() as Product;
      if (!product.isActive) continue;
      stock.products++;
      try {
        const balance = balanceOf(product);
        stock.physical += balance.onHand;
        stock.held += balance.reserved;
        stock.available += balance.stock;
        if (!balance.stock) stock.out++;
        else if (balance.stock <= (product.lowStockThreshold ?? 3)) stock.low++;
      } catch {
        stock.reconciliation++;
      }
    }
    return NextResponse.json({
      totals, stock,
      daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)),
      products: (configuration.enabled.productReports ? [...items.values()] : []).sort((a, b) => b.units - a.units || a.name.localeCompare(b.name) ||
        a.productId.localeCompare(b.productId)).slice(0, 20),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return failure(error); }
}
