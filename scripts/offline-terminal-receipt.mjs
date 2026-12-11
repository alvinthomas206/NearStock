import { formatMoney } from '../lib/pos.ts';

const escaped = (value) => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export function printReceipt(invoice) {
  const money = (paise) => escaped(formatMoney(paise));
  const rows = invoice.lines.map((line) => `<tr><td>${escaped(line.name)}</td><td>${escaped(line.hsn)}</td>
    <td>${line.quantity}</td><td>${money(line.taxablePaise)}</td><td>${money(line.totalPaise)}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escaped(invoice.number)}</title>
    <style>body{font:14px system-ui;margin:2rem auto;max-width:45rem;padding:0 1rem;color:#111}h1{font-size:1.3rem}
    table{border-collapse:collapse;width:100%}td,th{padding:.4rem;border-bottom:1px solid #bbb;text-align:left}
    p{margin:.4rem 0} @media print{body{padding:0;margin:0}tr{break-inside:avoid}}</style>
    <h1>${escaped(invoice.storeName)}</h1><p>${escaped(invoice.storeAddress)}</p>
    ${invoice.gstin ? `<p>GSTIN ${escaped(invoice.gstin)}</p>` : ''}
    <p>Invoice ${escaped(invoice.number)}</p><p>${escaped(invoice.day)}</p>
    ${invoice.customerName ? `<p>Customer ${escaped(invoice.customerName)}</p>` : ''}
    <table><thead><tr><th>Item</th><th>HSN</th><th>Qty</th><th>Taxable</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table>
    <p>CGST ${money(invoice.totals.cgstPaise)} · SGST ${money(invoice.totals.sgstPaise)}</p>
    <p><strong>Total ${money(invoice.totals.totalPaise)}</strong></p>
    <p>${invoice.payments.map(({ method, amountPaise }) => `${escaped(method)} ${money(amountPaise)}`).join(' · ')}</p></html>`;
}
