import { PosError, type LineAmounts, type Payment } from './pos';

export const accounts = {
  '1010': 'Cash', '1020': 'Bank and electronic payments', '1100': 'Accounts receivable',
  '1200': 'Billed inventory purchases', '1310': 'Input CGST', '1320': 'Input SGST', '1330': 'Input IGST',
  '2000': 'Accounts payable', '2110': 'Output CGST', '2120': 'Output SGST', '2130': 'Output IGST',
  '4000': 'Sales revenue', '4100': 'Sales returns', '4900': 'Purchase return reconciliation',
  '5100': 'Rent', '5200': 'Utilities', '5300': 'Payroll', '5400': 'Transport', '5500': 'Other operating expenses',
} as const;
export type Account = keyof typeof accounts;
export const expenseAccounts = ['5100', '5200', '5300', '5400', '5500'] as const;
type Line = { account: Account; debit: number; credit: number };
export type Journal = { id: string; day: string; reference: string; kind: string; lines: Line[];
  gst?: { direction: 'sales' | 'purchases'; taxable: number; cgst: number; sgst: number; igst: number } };
type Identity = Pick<Journal, 'id' | 'day' | 'reference'>;
export type Expense = Identity & { account: typeof expenseAccounts[number]; amount: number; method: 'CASH' | 'BANK' };

function entry(identity: Identity, kind: string, values: [Account, number][], gst?: Journal['gst']): Journal {
  if (values.some(([, amount]) => !Number.isSafeInteger(amount)) ||
    values.reduce((sum, [, amount]) => sum + amount, 0) !== 0) {
    throw new PosError('An accounting document is out of balance. Review its source amounts.', 409);
  }
  return { ...identity, kind, lines: values.filter(([, amount]) => amount !== 0)
    .map(([account, amount]) => ({ account, debit: Math.max(0, amount), credit: Math.max(0, -amount) })), ...(gst ? { gst } : {}) };
}

function taxes(direction: 'sales' | 'purchases', totals: LineAmounts, sign: number) {
  return { direction, taxable: sign * totals.taxablePaise, cgst: sign * totals.cgstPaise,
    sgst: sign * totals.sgstPaise, igst: sign * totals.igstPaise };
}

export function saleJournal(identity: Identity, totals: LineAmounts, payments: Payment[], returned = false) {
  const sign = returned ? -1 : 1;
  const gst = taxes('sales', totals, sign);
  return entry(identity, returned ? 'Sales credit note' : 'Sale', [
    ...payments.map(({ method, amountPaise }): [Account, number] =>
      [method === 'CASH' ? '1010' : method === 'CREDIT' ? '1100' : '1020', amountPaise * sign]),
    [returned ? '4100' : '4000', -gst.taxable], ['2110', -gst.cgst], ['2120', -gst.sgst], ['2130', -gst.igst],
  ], gst);
}

export function purchaseJournal(identity: Identity, totals: LineAmounts, returned = false) {
  const gst = taxes('purchases', totals, returned ? -1 : 1);
  return entry(identity, returned ? 'Purchase return' : 'Supplier bill', [
    ['1200', gst.taxable], ['1310', gst.cgst], ['1320', gst.sgst], ['1330', gst.igst],
    ['2000', -(gst.taxable + gst.cgst + gst.sgst + gst.igst)],
  ], gst);
}

export function supplierPayment(identity: Identity, amount: number, method: string) {
  return entry(identity, 'Supplier payment', [['2000', amount], [method === 'CASH' ? '1010' : '1020', -amount]]);
}
export function legacyPurchaseReturn(identity: Identity, amount: number) {
  return entry(identity, 'Purchase return pending tax reconciliation', [['2000', amount], ['4900', -amount]]);
}
export function expenseJournal({ id, day, reference, account, amount, method }: Expense) {
  return entry({ id, day, reference }, 'Expense', [[account, amount], [method === 'CASH' ? '1010' : '1020', -amount]]);
}

export function summarize(journal: Journal[]) {
  const trial = Object.entries(accounts).map(([account, name]) => ({ account, name, debit: 0, credit: 0 }));
  const gst = {
    sales: { taxable: 0, cgst: 0, sgst: 0, igst: 0 },
    purchases: { taxable: 0, cgst: 0, sgst: 0, igst: 0 },
  };
  for (const item of journal) {
    for (const line of item.lines) {
      const row = trial.find(({ account }) => account === line.account)!;
      row.debit += line.debit;
      row.credit += line.credit;
    }
    if (item.gst) {
      const { direction, taxable, cgst, sgst, igst } = item.gst;
      gst[direction].taxable += taxable;
      gst[direction].cgst += cgst;
      gst[direction].sgst += sgst;
      gst[direction].igst += igst;
    }
  }
  return { journal, trial, gst };
}
