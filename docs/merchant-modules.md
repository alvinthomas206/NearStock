# Merchant module settings

Approved merchant owners manage business-wide settings at Merchant Settings. A missing settings document uses the existing enabled modules, allows reservations, and gives customers a two-hour pickup window. A version check prevents stale saves from replacing newer settings. The settings API validates dependencies and records each update in an audit document.

Firestore stores the current settings in `businesses/{ownerId}/settings/modules` and the changes in `businesses/{ownerId}/moduleAudit/{version}`. These private paths use the Admin SDK through the settings API. The public booking policy returns only the shop's pre-booking availability and hold duration.

Active switches cover POS, GST billing, quotations, returns, barcode entry, stock movements and alerts, warehouse and branch creation, purchase actions, journal and trial balance views, expenses, customer and supplier actions, payment methods, reports, Customer Connect, and new offline allocations. Merchant Settings lists other requested features as planned. Historic invoices, stock movements, purchase documents, and customer and supplier ledgers remain accessible. A terminal can still sync sales already accepted offline and release its held stock after offline billing is disabled.

The customer booking page displays the merchant's pickup window and cannot submit a stale duration. The server sets the duration on the new reservation, and confirmation starts the pickup window. Disabling pre-booking blocks new requests and preserves existing reservations. The existing reservation fee formula still applies, including the existing extended-window fee for durations over 60 minutes.

Use `npm test`, `npm run typecheck`, and `npm run build` to verify the implementation.
