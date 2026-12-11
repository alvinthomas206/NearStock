# Phase 4 purchasing and customer accounts

The running application continues to use Firestore. These additions use new owner- and branch-scoped subcollections and require no data migration or rule change.

## Purchases

1. Create a supplier in **Suppliers**. Contacts are deduplicated per business by normalized phone, email, and GSTIN.
2. Select a branch or warehouse and create an order in **Purchases**. Enter supplier unit costs before tax. The order is a plan and does not add stock.
3. Receive each delivery against its order. Receipts add stock and create movement records. Partial deliveries may be recorded separately.
4. Post one supplier invoice per receipt using the supplier’s invoice number and date. The invoice records the payable without receiving stock again. If a supplier sends one bill for several deliveries, reconcile it separately before posting because bills currently link to a single receipt.
5. Record payments already made against the invoice. A purchase return reduces available stock and the supplier balance. An overpaid invoice after a return shows a supplier credit.

## Customers

Create a saved customer before posting a POS credit sale. A customer can have a credit limit. Sales, returns, credit reversals, and collections appear in the customer ledger. Existing sales without a customer ID remain as issued. Collections entered in the customer ledger record money received outside the POS cash register.

This phase records external payments and credits. Bank or UPI settlement, general-ledger posting, GST filing, and bulk vendor invoice reconciliation belong to later phases.

## Files and checks

- `app/api/merchant/parties/route.ts`, `lib/trade.ts`, and `components/merchant/PartyDirectory.tsx` provide contact management and balance ledgers.
- `app/api/merchant/purchases/route.ts` and `app/merchant/purchases/` handle order, receiving, invoicing, payment, and return workflows.
- The web POS invoice and return routes update the linked customer ledger in the posting transaction.
- `components/layout/MerchantNotifications.tsx` provides the merchant header popout.

Run `node --test tests/phase-1.test.cjs tests/phase-2.test.cjs tests/phase-3.test.cjs tests/phase-4.test.cjs tests/maps.test.cjs`. Tests cover partial receiving, retry safety, supplier overpayments, returns, contacts, and customer credit. Rehearse postings with a private test merchant before using financial records from a real business.
