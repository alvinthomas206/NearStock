import type { InvoiceLine, LineAmounts, Tender } from './pos';

export type PartyKind = 'suppliers' | 'customers';
export type Party = {
  id: string;
  name: string;
  phone: string;
  email: string;
  gstin: string;
  address: string;
  notes: string;
  active: boolean;
  balancePaise: number;
  creditLimitPaise?: number | null;
};

export type LedgerEntry = {
  id: string;
  at: string;
  kind: string;
  sourceId: string;
  amountPaise: number;
  storeId?: string;
  reference?: string;
  method?: Tender;
};

export type PurchaseLine = {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  hsn: string;
  quantity: number;
  unitCostPaise: number;
  gstRateBps: number;
};

export type PurchaseOrder = {
  id: string;
  storeId: string;
  supplierId: string;
  supplierName: string;
  supplierGstin: string;
  at: string;
  note: string;
  status: 'OPEN' | 'PARTIAL' | 'RECEIVED';
  taxMode: 'LOCAL' | 'INTERSTATE';
  lines: PurchaseLine[];
  received: Record<string, number>;
  totals: LineAmounts;
};

export type GoodsReceipt = {
  id: string;
  at: string;
  lines: InvoiceLine[];
  totals: LineAmounts;
  note: string;
  invoiceId?: string;
};

export type SupplierBill = {
  id: string;
  receiptId: string;
  reference: string;
  date: string;
  at: string;
  totals: LineAmounts;
  balancePaise: number;
  paidPaise: number;
  returned: Record<string, number>;
};

export type PurchaseEntry = LedgerEntry & {
  invoiceId: string;
  lines?: { productId: string; quantity: number }[];
  totals?: LineAmounts;
  paymentMethod?: 'CASH' | 'UPI' | 'CARD' | 'BANK';
};

export function phoneKey(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(2)
    : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
}
