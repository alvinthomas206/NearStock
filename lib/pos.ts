export const TENDERS = ['CASH', 'UPI', 'CARD', 'CREDIT'] as const;
export type Tender = typeof TENDERS[number];
export type Payment = { method: Tender; amountPaise: number; reference?: string };
export type DocumentKind = 'SALE' | 'QUOTATION' | 'PROFORMA';
export type TaxMode = 'LOCAL' | 'INTERSTATE';
export type LineAmounts = {
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
};
export type PricingLine = {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  hsn: string;
  quantity: number;
  unitPricePaise: number;
  itemDiscountPaise: number;
  gstRateBps: number;
  taxInclusive: boolean;
};
export type InvoiceLine = PricingLine & LineAmounts & { billDiscountPaise: number };
export type Invoice = {
  id: string;
  number: string;
  kind: DocumentKind;
  storeId: string;
  storeName: string;
  storeAddress: string;
  gstin: string;
  createdAt: string;
  day: string;
  taxMode: TaxMode;
  supplyState: string;
  customerId?: string;
  customerName: string;
  customerGstin: string;
  lines: InvoiceLine[];
  totals: LineAmounts;
  payments: Payment[];
  reservationId?: string;
};
export type ReturnLine = {
  productId: string;
  name: string;
  quantity: number;
  restock: boolean;
  amounts: LineAmounts;
};
export type CreditNote = {
  id: string;
  number: string;
  invoiceId: string;
  invoiceNumber: string;
  kind: 'RETURN' | 'VOID';
  reason: string;
  createdAt: string;
  day: string;
  lines: ReturnLine[];
  totals: LineAmounts;
  payments: Payment[];
};
export type Register = {
  day: string;
  openingCashPaise: number;
  cashSalesPaise: number;
  cashRefundsPaise: number;
  totalsByTender: Record<Tender, number>;
  status: 'OPEN' | 'CLOSED';
  countedCashPaise?: number;
  expectedCashPaise?: number;
  variancePaise?: number;
};

export class PosError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const keys = ['grossPaise', 'discountPaise', 'taxablePaise', 'cgstPaise', 'sgstPaise', 'igstPaise', 'totalPaise'] as const;
export const zeroTotals = (): LineAmounts => ({
  grossPaise: 0, discountPaise: 0, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: 0,
});

export function addAmounts(rows: LineAmounts[]): LineAmounts {
  const totals = zeroTotals();
  for (const row of rows) {
    for (const key of keys) totals[key] += row[key];
  }
  return totals;
}

function roundedRatio(amount: number, numerator: number, denominator: number) {
  const divisor = BigInt(denominator);
  return Number((BigInt(amount) * BigInt(numerator) * BigInt(2) + divisor) / (BigInt(2) * divisor));
}

export function parsePaise(text: string): number | null {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(text.trim())) return null;
  const [rupees, cents = ''] = text.trim().split('.');
  return Number(rupees) * 100 + Number(cents.padEnd(2, '0'));
}

export function priceInvoice(input: PricingLine[], billDiscountPaise: number, mode: TaxMode) {
  if (input.length === 0) throw new PosError('Add at least one product.');
  if (!Number.isSafeInteger(billDiscountPaise) || billDiscountPaise < 0) throw new PosError('Invalid bill discount.');
  const bases = input.map((line) => {
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
      !Number.isSafeInteger(line.unitPricePaise) || line.unitPricePaise < 0 ||
      !Number.isSafeInteger(line.gstRateBps) || line.gstRateBps < 0 || line.gstRateBps > 10000 ||
      !Number.isSafeInteger(line.itemDiscountPaise) || line.itemDiscountPaise < 0) {
      throw new PosError('Invalid line quantity, price, tax, or discount.');
    }
    const gross = line.quantity * line.unitPricePaise;
    if (!Number.isSafeInteger(gross) || line.itemDiscountPaise > gross) throw new PosError(`Invalid discount for ${line.name}.`);
    return { gross, afterItem: gross - line.itemDiscountPaise };
  });
  const base = bases.reduce((sum, line) => sum + line.afterItem, 0);
  if (!Number.isSafeInteger(base) || billDiscountPaise > base) throw new PosError('Bill discount exceeds the order value.');
  let running = 0;
  let allocated = 0;
  const lines = input.map((line, index): InvoiceLine => {
    const { gross, afterItem } = bases[index];
    running += afterItem;
    const cumulative = base === 0 ? 0 : roundedRatio(billDiscountPaise, running, base);
    const billDiscount = cumulative - allocated;
    allocated = cumulative;
    const net = afterItem - billDiscount;
    const tax = roundedRatio(net, line.gstRateBps, line.taxInclusive ? 10000 + line.gstRateBps : 10000);
    const cgst = mode === 'LOCAL' ? Math.floor(tax / 2) : 0;
    return {
      ...line, grossPaise: gross, billDiscountPaise: billDiscount,
      discountPaise: line.itemDiscountPaise + billDiscount,
      taxablePaise: line.taxInclusive ? net - tax : net,
      cgstPaise: cgst, sgstPaise: mode === 'LOCAL' ? tax - cgst : 0,
      igstPaise: mode === 'INTERSTATE' ? tax : 0,
      totalPaise: line.taxInclusive ? net : net + tax,
    };
  });
  return { lines, totals: addAmounts(lines) };
}

export function returnAmounts(line: InvoiceLine, previouslyReturned: number, quantity: number): LineAmounts {
  if (!Number.isSafeInteger(previouslyReturned) || previouslyReturned < 0 ||
    !Number.isSafeInteger(quantity) || quantity < 1 || previouslyReturned + quantity > line.quantity) {
    throw new PosError(`Return quantity exceeds the remaining units for ${line.name}.`, 409);
  }
  const result = zeroTotals();
  for (const key of keys.filter((field) => field !== 'totalPaise')) {
    result[key] = roundedRatio(line[key], previouslyReturned + quantity, line.quantity) -
      roundedRatio(line[key], previouslyReturned, line.quantity);
  }
  result.totalPaise = result.taxablePaise + result.cgstPaise + result.sgstPaise + result.igstPaise;
  return result;
}

export function tenderTotals(payments: Payment[]): Register['totalsByTender'] {
  const totals = { CASH: 0, UPI: 0, CARD: 0, CREDIT: 0 };
  for (const payment of payments) totals[payment.method] += payment.amountPaise;
  return totals;
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function businessDay(now: Date) {
  const parts = Object.fromEntries(dayFormatter.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatMoney = (paise: number) => currency.format(paise / 100);
