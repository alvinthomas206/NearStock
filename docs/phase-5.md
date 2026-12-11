# Phase 5 offline terminal pilot

The offline terminal runs on Windows with Node.js 24 and stores allocations, sales, and receipts in SQLite. The web POS remains available for reservations, quotations, credit sales, and transactions that need a customer GSTIN, interstate tax, or discounts. The terminal currently handles local counter sales with recorded cash, card, or UPI payments. Card and UPI settlement need to be completed separately.

## Open and allocate

Open the branch register in web POS. From the project directory, use the Firebase configuration in .env.local. For a remote deployment, set NEARSTOCK_POS_URL to the HTTPS origin.

```powershell
node --env-file=.env.local scripts/offline-pos.mjs catalog
node --env-file=.env.local scripts/offline-pos.mjs catalog STORE_ID
node --env-file=.env.local scripts/offline-pos.mjs allocate STORE_ID PRODUCT_ID=5
```

The terminal asks for merchant credentials on connected commands and does not store them in SQLite. Stock allocated to a terminal becomes unavailable to other terminals, web sales, and online reservations. Each allocation gets its own invoice-number series. Use a separate SQLite file per physical terminal. The default is %LOCALAPPDATA%/NearStock/terminal.sqlite. Override it with NEARSTOCK_TERMINAL_DB.

## Sell and reconcile

```powershell
node scripts/offline-pos.mjs sell CASH PRODUCT_ID=1
node scripts/offline-pos.mjs receipts
node scripts/offline-pos.mjs print O000000001-0001 receipt.html
node --env-file=.env.local scripts/offline-pos.mjs sync
node --env-file=.env.local scripts/offline-pos.mjs release
```

Optionally add '--customer=Customer Name' to a sale. Open a generated receipt in a browser and use the Windows print dialog. Sync preserves the original invoice number. Re-run the same allocation command if its response is lost. If the request was rejected, run the connected command with the same environment file and the argument `abandon` before trying different items. The server confirms that no stock was allocated before the terminal clears the request. Rerun sync or release after a connection interruption. Release the allocation after its final sale and before closing the register. Finish issuing local sales on the allocation business date. An invoice already issued can sync later while its register is still open.

Keep the database and its SQLite journal files together and retain the terminal until its invoices have synced. Loss of an unsynced terminal requires reconciliation before its stock can be released. The desktop GUI, barcode scanner input, direct thermal printing, and lost-terminal recovery workflow remain pending.

Run the pilot against a staging branch before relying on it for merchant operations.
