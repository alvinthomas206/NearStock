import { parsePaise } from './pos';

export type CartLine = { productId: string; quantity: number; discount: string };

export function readCartDraft(raw: string | null): CartLine[] | null {
  if (!raw || raw.length > 50_000) return null;
  try {
    const lines = JSON.parse(raw) as CartLine[];
    if (!Array.isArray(lines) || !lines.length || lines.length > 100) return null;
    if (!lines.every((line) => line && typeof line.productId === 'string' && line.productId.length > 0 &&
      Number.isInteger(line.quantity) && line.quantity >= 1 && line.quantity <= 1000 &&
      typeof line.discount === 'string' && parsePaise(line.discount || '0') !== null)) return null;
    return new Set(lines.map((line) => line.productId)).size === lines.length ? lines : null;
  } catch {
    return null;
  }
}
