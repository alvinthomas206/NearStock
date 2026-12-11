# Phase 3 web POS and billing

## Use the merchant POS

1. Sign in as an approved merchant and select a selling branch in **Point of sale**.
2. Open the register with its actual starting cash. Close any previous open day first.
3. Add items by name, SKU, or barcode. Use F2 to focus product entry. Configure unit, HSN, GST rate, and tax-inclusive pricing on each product when applicable.
4. Enter discounts and the payment allocation. UPI and card selections record payments received separately. NearStock does not initiate payment or issue electronic refunds in this phase.
5. For pickup, choose a ready reservation, scan or enter its code, and keep the reserved product at its exact quantity. Posting completes the existing hold and issues the invoice in one transaction.
6. Open the receipt to print or save as PDF with the browser. Select A4 or 80 mm and match the physical paper size in the printer driver. Saved documents can be reopened from Sales & invoices.
7. Use the original sale to post a return or full void. Enter the reason and mark only sellable returned units for restocking.
8. Count cash at close and record the variance. Credit is recorded on the original invoice and can be reversed through a credit note. Collection and customer ledgers belong to the CRM/accounting phases.

## Data and rollout

The web application continues to use Firestore as its single billing and stock writer. There is no production data migration. Existing prices are converted to integer paise when billed until the product price is edited and saved in paise. Existing products default to zero configured GST. Stock posting uses the Phase 2 movement ledger.

Branch subcollections store issued invoices, credit notes, daily registers, return state, and POS settings. Business-level document counters allocate numbers across branches for each day and document type. Server transactions enforce branch ownership and idempotency. Posted invoices remain immutable. Credit notes record financial reversals separately and preserve historical price, tax, and discount amounts. Quotations and proforma invoices have separate sequences and do not change stock, register balances, or payments.

Taxes are calculated from merchant-configured rates and the cashier-selected supply treatment. Validate tax settings, invoice formats, numbering, and filing requirements with a qualified Indian CA before using the POS for regulated invoicing. GST filing and e-invoicing integrations are outside this phase.

## Files

- `lib/pos.ts` and `lib/firebase/pos-server.ts` contain calculations and authenticated access helpers.
- `app/api/pos/{invoices,register,returns}/route.ts` contains the posting and read APIs.
- `app/merchant/pos/page.tsx` and `components/merchant/PosRegister.tsx` provide cash-register and POS screens.
- `app/merchant/sales/` and `components/merchant/PosReturnForm.tsx` provide history, receipts, returns, and printing.
- `lib/types.ts`, `app/api/inventory/route.ts`, and `components/merchant/ProductForm.tsx` add product billing fields.

Run `node --test tests/phase-1.test.cjs tests/phase-2.test.cjs tests/phase-3.test.cjs`. Use a staging merchant, one selling branch, and an open register to rehearse posting, pickup, partial returns, voids, and closing. Test the intended 80 mm printer in person.
