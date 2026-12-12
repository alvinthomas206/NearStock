'use client';

import { useMerchantModules } from '@/components/merchant/MerchantModulesProvider';

import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Copy, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { firebaseCommand } from '@/lib/firebase/services';
import { formatDateTime } from '@/lib/utils';
import { formatMoney, type CreditNote, type Invoice, type LineAmounts } from '@/lib/pos';
import { PosReturnForm } from '@/components/merchant/PosReturnForm';

const labels = { SALE: 'Sales invoice', QUOTATION: 'Quotation', PROFORMA: 'Proforma invoice' } as const;
type Details = { invoice: Invoice; creditNotes: CreditNote[] };

export default function SalePage() {
  const params = useParams<{ id: string }>();
  return <Suspense fallback={<p role="status">Loading invoice…</p>}><SaleDetails invoiceId={params.id} /></Suspense>;
}

function SaleDetails({ invoiceId }: { invoiceId: string }) {
  const { settings: { enabled } } = useMerchantModules();
  const storeId = useSearchParams().get('branch') ?? '';
  const [data, setData] = useState<Details>();
  const [error, setError] = useState('');
  const [paper, setPaper] = useState<'A4' | '80MM'>('A4');
  const [selected, setSelected] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    let active = true;
    const branch = encodeURIComponent(storeId);
    setError('');
    setData(undefined);
    setSelected('');
    if (!storeId) { setError('Open this document from sales history.'); return; }
    firebaseCommand<Details>(`/api/pos/invoices?storeId=${branch}&invoiceId=${encodeURIComponent(invoiceId)}`)
      .then((response) => { if (active) setData(response); })
      .catch((failure) => { if (active) setError(failure instanceof Error ? failure.message : 'Document unavailable.'); });
    firebaseCommand<{ settings: { receiptWidth: 'A4' | '80MM' } }>(`/api/pos/register?storeId=${branch}`)
      .then(({ settings }) => { if (active) setPaper(settings.receiptWidth); }).catch(() => {});
    return () => { active = false; };
  }, [storeId, invoiceId]);

  if (!data) return <div className="space-y-3">
    {error ? <p role="alert" className="text-rose-700">{error}</p> : <p role="status">Loading invoice…</p>}
    <Link href="/merchant/sales" className="text-brand-teal underline">Sales history</Link>
  </div>;
  const { invoice, creditNotes } = data;
  const note = creditNotes.find((entry) => entry.id === selected);
  const title = note ? 'Credit note' : labels[invoice.kind];
  const number = note?.number ?? invoice.number;
  const totals = note?.totals ?? invoice.totals;
  const createdAt = note?.createdAt ?? invoice.createdAt;
  const payments = note?.payments ?? invoice.payments;
  const rows = note ? note.lines.map((line) => ({
    productId: line.productId, name: line.name, quantity: line.quantity,
    hsn: invoice.lines.find((source) => source.productId === line.productId)?.hsn ?? '',
    unit: invoice.lines.find((source) => source.productId === line.productId)?.unit ?? '',
    amount: line.amounts.totalPaise,
  })) : invoice.lines.map((line) => ({ ...line, amount: line.totalPaise }));

  return <div className="mx-auto max-w-3xl space-y-5">
    <div className="pos-print-controls flex flex-wrap items-center gap-2">
      <Link href="/merchant/sales" className="mr-auto py-2 text-sm font-semibold text-brand-teal hover:underline">Sales history</Link>
      <select aria-label="Receipt paper size" value={paper} onChange={(event) => setPaper(event.target.value as typeof paper)} className="h-11 rounded-xl border border-slate-200 px-3">
        <option value="A4">A4</option><option value="80MM">80 mm receipt</option>
      </select>
      <Button variant="outline" onClick={async () => {
        try {
          await navigator.clipboard.writeText([
            `${title} ${number} · ${invoice.storeName}`, formatDateTime(createdAt),
            ...rows.map((row) => `${row.name} × ${row.quantity}: ${formatMoney(row.amount)}`),
            `Total ${formatMoney(totals.totalPaise)}`,
          ].join('\n'));
          setCopied('Receipt summary copied.');
        } catch { setCopied('Could not copy the receipt summary.'); }
      }}><Copy size={16} /> Copy summary</Button>
      <Button variant="teal" onClick={() => window.print()}><Printer size={16} /> Print / PDF</Button>
    </div>
    {copied && <p role="status" className="pos-print-controls text-sm text-slate-600">{copied}</p>}
    {creditNotes.length > 0 && <label className="pos-print-controls block text-sm">Document
      <select className="ml-2 h-11 rounded-xl border border-slate-200 px-3" value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">{invoice.number}</option>
        {creditNotes.map((entry) => <option key={entry.id} value={entry.id}>{entry.number} · {entry.kind === 'VOID' ? 'Void' : 'Return'}</option>)}
      </select>
    </label>}
    <style>{paper === 'A4' ? '@media print { @page { size: A4; margin: 14mm; } }' : '@media print { @page { margin: 3mm; } }'}</style>
    <Card className="pos-print-document space-y-5" data-paper={paper}>
      <div className="border-b border-slate-200 pb-4">
        <p className="font-bold text-brand-navy">{invoice.storeName}</p>
        <p className="text-sm text-slate-600">{invoice.storeAddress}</p>
        {invoice.gstin && <p className="text-sm">GSTIN {invoice.gstin}</p>}
        <h1 className="mt-4 text-2xl font-bold">{title}</h1>
        <p className="text-sm">{number} · {formatDateTime(createdAt)}</p>
        {note && <p className="mt-2 text-sm">Original invoice {note.invoiceNumber} · {note.reason}</p>}
        <p className="mt-2 text-sm">Customer {invoice.customerName || 'Walk-in'}</p>
        {invoice.customerGstin && <p className="text-sm">Customer GSTIN {invoice.customerGstin}</p>}
        {invoice.supplyState && <p className="text-sm">Place of supply {invoice.supplyState}</p>}
      </div>
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200"><tr>
          <th className="px-2 py-2" scope="col">Item</th><th className="px-2 py-2" scope="col">Qty</th><th className="px-2 py-2 text-right" scope="col">Amount</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-100">{rows.map((line) => <tr key={line.productId}>
          <td className="px-2 py-2">{line.name}{line.hsn && <span className="block text-xs text-slate-600">HSN {line.hsn}</span>}</td>
          <td className="px-2 py-2">{line.quantity} {line.unit}</td><td className="px-2 py-2 text-right">{formatMoney(line.amount)}</td>
        </tr>)}</tbody>
      </table>
      <DocumentTotals totals={totals} />
      {!!payments.length && <ul className="space-y-1 border-t border-slate-200 pt-3 text-sm">
        {payments.map((method, index) => <li key={`${method.method}-${index}`} className="flex justify-between"><span>{method.method}</span><span>{formatMoney(method.amountPaise)}</span></li>)}
      </ul>}
      {invoice.kind !== 'SALE' && <p className="text-sm font-medium">Estimate only. No sale or payment has been posted.</p>}
    </Card>
    {enabled.returns && invoice.kind === 'SALE' && <div className="pos-print-controls">
      <PosReturnForm invoice={invoice} notes={creditNotes} onCreated={(newNote) => {
        setData((previous) => previous ? ({
          invoice: previous.invoice, creditNotes: [newNote, ...previous.creditNotes.filter((existing) => existing.id !== newNote.id)],
        }) : previous);
        setSelected(newNote.id);
      }} />
    </div>}
  </div>;
}

function DocumentTotals({ totals }: { totals: LineAmounts }) {
  const details = [
    ['Discount', totals.discountPaise], ['Taxable value', totals.taxablePaise],
    ['CGST', totals.cgstPaise], ['SGST', totals.sgstPaise], ['IGST', totals.igstPaise],
  ] as const;
  return <dl className="space-y-1 border-t border-slate-200 pt-3 text-sm">
    {details.map(([label, amount]) => amount > 0 && <div className="flex justify-between" key={label}><dt>{label}</dt><dd>{formatMoney(amount)}</dd></div>)}
    <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 font-bold"><dt>Total</dt><dd>{formatMoney(totals.totalPaise)}</dd></div>
  </dl>;
}
