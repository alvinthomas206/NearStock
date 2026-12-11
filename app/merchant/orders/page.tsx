'use client';

import Link from 'next/link';
import { useApp } from '@/lib/store';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';

export default function MerchantOrdersPage() {
  const { user, stores, reservations } = useApp();

  const merchantStoreIds = stores
    .filter((s) => s.ownerId === user?.id || s.id === `store-${user?.id?.substring(0, 8)}`)
    .map((s) => s.id);
  const primaryStoreId = merchantStoreIds[0] || (user?.id ? `store-${user.id.substring(0, 8)}` : '');
  const allowedStoreIds = user?.role === 'ADMIN' ? stores.map((s) => s.id) : (merchantStoreIds.length > 0 ? merchantStoreIds : [primaryStoreId]);

  const orders = reservations.filter(
    (order) => allowedStoreIds.includes(order.storeId) &&
      ['CONFIRMED', 'READY_FOR_PICKUP', 'COMPLETED'].includes(order.status)
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Online orders</h1>
        <p className="text-sm text-slate-600">Review confirmed reservations and bill orders ready for pickup.</p>
      </div>

      <div className="bg-white rounded-3xl border border-slate-200 shadow-soft overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider">
              <tr>
                <th className="p-4">Transaction ID</th>
                <th className="p-4">Customer</th>
                <th className="p-4">Item Reserved</th>
                <th className="p-4">Qty</th>
                <th className="p-4">Amount</th>
                <th className="p-4">Status</th>
                <th className="p-4">Date & Time</th>
                <th className="p-4">Billing</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {!orders.length && <tr><td className="p-4 text-slate-600" colSpan={8}>No confirmed or completed reservations yet.</td></tr>}
              {orders.map((ord) => (
                <tr key={ord.id} className="hover:bg-slate-50 transition-colors">
                  <td className="p-4 font-bold text-slate-800">{ord.id}</td>
                  <td className="p-4">{ord.customerName || 'Customer'}</td>
                  <td className="p-4 font-bold text-slate-900">{ord.productName || ord.product?.name}</td>
                  <td className="p-4">{ord.quantity}</td>
                  <td className="p-4 font-black text-brand-navy">
                    {formatCurrency(ord.totalPrice ?? ord.unitPrice * ord.quantity)}
                  </td>
                  <td className="p-4">
                    <Badge variant="teal">{ord.status.replace(/_/g, ' ') }</Badge>
                  </td>
                  <td className="p-4 text-slate-600">{formatDateTime(ord.createdAt)}</td>
                  <td className="p-4">
                    {ord.status === 'READY_FOR_PICKUP' && Date.parse(ord.expiresAt) > Date.now() &&
                      <Link className="whitespace-nowrap font-semibold text-brand-teal hover:underline" href={`/merchant/pos?pickup=${encodeURIComponent(ord.id)}`}>
                        Bill in POS
                      </Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
