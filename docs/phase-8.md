# Phase 8 pilot and release checks

## Customer Connect

Open Customer Connect in the customer profile, generate a checkout code, and select QR code or Barcode. Both formats represent the same temporary token. A merchant can scan either format using the camera in POS, use a keyboard-style USB scanner while the input is focused, or paste the text code. Camera scanning requires HTTPS or localhost and browser camera permission. Ask the customer to approve the request and verify that sharing the code twice does not create two requests.

The browser test runs the merchant checkout in Chrome, streams generated QR and Code 128 video frames through a simulated camera, checks that the media tracks stop, and verifies the consent steps using a test API. Rehearse on the phones and USB scanners planned for the pilot.

## Merchant reports

Reports shows invoices issued before returns, the top 20 products by quantity billed, and a current inventory snapshot for one branch. The sales range supports up to 91 days. Requests fail explicitly when the date range returns more than 2,000 invoice records or the branch has more than 2,000 product records. Use Accounting for credit notes and GST summaries.

## Release verification

1. Use Node.js 24 and install dependencies with `npm ci`. Run `npm run release:verify` on a machine with Chrome installed. This runs type checking, unit and integration tests, camera tests, the production dependency audit, and a production build. Use `NEARSTOCK_CHROMIUM_CHANNEL=msedge` for Microsoft Edge.
2. Use a separate Firebase staging project. Configure Firebase Authentication, Firestore rules and indexes, and the reservation expiry worker for that project. Keep server credentials in the hosting secret configuration.
3. Verify discovery, reservation, pickup and POS billing on mobile and desktop. Use two stores and two customer accounts to test data isolation. Post a test sale, credit note, supplier return and expense, then reconcile the records.
4. Configure scheduled Firestore backups and rehearse a restore into a separate database. Verify counts and sample records for stores, stock, reservations and invoices. Record recovery time and validate access controls in the restored environment. Retain the deployed Firestore rules separately. [Firebase backup and restore documentation](https://firebase.google.com/docs/firestore/backups)
5. Agree on production hosting, monitoring, pilot users and rollback ownership before promotion. A Firestore restore requires a separate recovery decision if production writes occurred after the backup.


## Verified and pending

The upgraded application passed its production build, 30 automated regression tests, the Chrome QR and Code 128 checkout tests, and a production dependency audit with zero reported findings.

For Firebase project `nearstock-9a361`, the database returned no backup schedules. The attempt to create a daily schedule with seven-day retention returned HTTP 403 because project billing is disabled. After billing is approved, enable the daily schedule and confirm that an actual backup is available before rehearsing a restore into a separate database. Record the restore results and complete the staging and hardware checks before promoting.
