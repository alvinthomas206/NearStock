# Phase 2 inventory and reservations

Firestore remains authoritative for the running application. Phase 2 adds transactional inventory commands to it without dual writes or a PostgreSQL cutover. The existing PostgreSQL access foundation remains separate.

## Stock model

Each branch listing has a physical sellable count, reserved units, and available units. Available units are physical minus reserved. Opening stock, receipts, sellable returns, damage, count corrections, transfers, holds, releases, and pickups record before and after balances. Physical count entry compares the balance last seen by the merchant with the current balance. A transfer writes both sides together and requires the same SKU and variant in another branch under the same owner.

Products and branches can stay private. Warehouses always stay private. Low- and out-of-stock notifications are generated when movement crosses the product threshold. A published item can show quantity or availability status. Status-only API responses omit exact stock. Wholesale pricing is recorded in the merchant product master. It is not returned in the public catalogue.

A pending request expires after 30 minutes. Approval holds stock and issues a pickup code. Only pickup reduces physical stock for a new hold. Cancellation and expiry release holds once. Old records that previously debited physical stock are handled separately to avoid a second pickup debit. Review old stock records before relying on reconstructed physical counts. When deploying to a project with active Phase 1 reservations, backfill `expiryDueAt` from `expiresAt` for PENDING, CONFIRMED, and READY_FOR_PICKUP records. The NearStock project had no such records at this rollout.

## Run and verify

- Start the web app with `npm run dev` and use an approved merchant in staging.
- Apply the Firestore rules in `firebase.json`. Phase 2 expiry uses the default single-field index on `expiryDueAt`. Roll out the web application and rules together so older direct inventory writes are denied.
- Set a random `RESERVATION_EXPIRY_SECRET` in the app and worker environments. Run `npm run reservations:expire` locally or supervise `node scripts/reservation-expiry.cjs` on a server. Set `NEARSTOCK_APP_URL` to the deployed web address. The process retries every minute and each pass handles up to 100 expired records.
- Run `node --test tests/phase-1.test.cjs tests/phase-2.test.cjs`. Verify one unit cannot be held by two concurrent approvals. Check transfers across two branches, pickup codes, cancellation, expiry, status-only publication, and stock visibility.
