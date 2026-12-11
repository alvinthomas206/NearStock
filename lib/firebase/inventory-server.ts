import type { DocumentReference, Transaction } from 'firebase-admin/firestore';
import type { Product } from '../types';
import { balanceOf, moveStock, type StockBalance } from '../inventory';

export function writeStockMovement(
  tx: Transaction, product: DocumentReference,
  event: { id: string; actorUid: string; kind: string; sourceId?: string; at: string },
  before: StockBalance, after: StockBalance,
  alert?: { threshold: number; ownerId: string; name: string }
) {
  tx.create(product.collection('movements').doc(event.id), {
    ...event, productId: product.id, before, after,
    onHandDelta: after.onHand - before.onHand, reservedDelta: after.reserved - before.reserved,
  });
  tx.update(product, { ...after, updatedAt: event.at });
  if (!alert || before.stock === after.stock || after.stock > alert.threshold) return;
  if (after.stock > 0 && before.stock <= alert.threshold) return;
  tx.create(product.firestore.collection('notifications').doc(), {
    userId: alert.ownerId, title: after.stock === 0 ? 'Out of stock' : 'Low stock',
    body: `${alert.name}: ${after.stock} available`, read: false, createdAt: event.at,
    linkUrl: '/merchant/inventory',
  });
}

export function reservationStockChange(
  product: Product, reservation: { quantity: number; stockDebited?: boolean; inventoryHold?: boolean },
  action: 'CONFIRMED' | 'COMPLETED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED'
) {
  const before = balanceOf(product);
  const qty = reservation.quantity;
  if (action === 'CONFIRMED') return { before, after: moveStock(before, 0, qty) };
  if (reservation.inventoryHold) {
    return { before, after: moveStock(before, action === 'COMPLETED' ? -qty : 0, -qty) };
  }
  if (reservation.stockDebited && action !== 'COMPLETED') {
    return { before, after: moveStock(before, qty) };
  }
  return null;
}
