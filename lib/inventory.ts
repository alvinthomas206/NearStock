import type { Product } from './types';

export type StockBalance = { onHand: number; reserved: number; stock: number };

export class InventoryError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export function balanceOf(product: Pick<Product, 'stock' | 'onHand' | 'reserved'>): StockBalance {
  const onHand = product.onHand ?? product.stock;
  const reserved = product.reserved ?? 0;
  if (!Number.isSafeInteger(onHand) || !Number.isSafeInteger(reserved) || onHand < reserved || reserved < 0) {
    throw new InventoryError('This product needs stock reconciliation.');
  }
  return { onHand, reserved, stock: onHand - reserved };
}

export function moveStock(balance: StockBalance, onHandDelta: number, reservedDelta = 0): StockBalance {
  const onHand = balance.onHand + onHandDelta;
  const reserved = balance.reserved + reservedDelta;
  if (!Number.isSafeInteger(onHand) || !Number.isSafeInteger(reserved) || onHand < reserved || reserved < 0) {
    throw new InventoryError('There are not enough unreserved units for this operation.');
  }
  return { onHand, reserved, stock: onHand - reserved };
}

export function getAvailability(product: Pick<Product, 'stock' | 'availability' | 'lowStockThreshold'>) {
  return product.availability ?? (product.stock <= 0 ? 'OUT_OF_STOCK'
    : product.stock <= (product.lowStockThreshold ?? 3) ? 'LOW_STOCK' : 'IN_STOCK');
}

export function availabilityLabel(product: Pick<Product, 'stock' | 'availability' | 'stockVisibility' | 'lowStockThreshold'>) {
  const status = getAvailability(product);
  if (status === 'OUT_OF_STOCK') return 'Out of stock';
  if (product.stockVisibility === 'STATUS') return status === 'LOW_STOCK' ? 'Low stock' : 'In stock';
  return `${product.stock} in stock`;
}

type AvailabilityEntry = Pick<Product, 'stock' | 'availability' | 'stockVisibility' | 'lowStockThreshold'>;

export function availabilityOrder(left: AvailabilityEntry, right: AvailabilityEntry) {
  const rank = { OUT_OF_STOCK: 0, LOW_STOCK: 1, IN_STOCK: 2 };
  const status = rank[getAvailability(right)] - rank[getAvailability(left)];
  return status || (left.stockVisibility !== 'STATUS' && right.stockVisibility !== 'STATUS' ? right.stock - left.stock : 0);
}
