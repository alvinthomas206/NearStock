# Phase 1 staging and rollout

## Configuration

Use a separate Firebase staging project. Enable Email/Password in Firebase Authentication and provide the six web values from `.env.example`. The Next.js server also needs `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` for the same project. Keep the Admin credentials in the server environment.

Grant the Firebase custom claim `admin: true` to an authorized staging administrator through a trusted Admin SDK session. Preserve any unrelated claims when updating the account. Have the administrator sign out and back in to refresh the ID token. Firestore profile roles cannot grant administrator access.

Apply `firebase.json` to staging with the Firebase CLI. Wait for the reservation expiry index to finish building. Run `npm ci` and `npm run dev` for local staging checks. Set a high-entropy `RESERVATION_EXPIRY_SECRET` and configure a scheduler to POST to `/api/internal/reservation-expiry` with that value in the bearer header. Each invocation processes up to 100 bookings. Monitor the response and retry failures.

## Data and cutover

Export Firestore and preserve Storage data and the current app release before changing production. Review historical merchant registrations for password and confirmation fields, remove those fields in a controlled migration, and require resets for affected accounts. Review other potentially overexposed historical records and access logs before making the new release available.

Use the administrator dashboard to verify legacy merchants. Each decision records a new review and audit event. Approval creates an owner-scoped business and branch mapping while preserving store IDs. Legacy approval flags have no authority until reviewed under the new flow. Existing reservations may predate reliable stock deductions. Reconcile those manually before adjusting on-hand balances.

Deploy the application and rules together after verifying public discovery in staging. If the release must roll back, retain the stricter access rules and use a compatible secured application build or pause affected writes while reconciling changes. Restore backups to a separate project for inspection before replacing any production data.

## Staging checks

- Verify anonymous catalogue access returns approved stores and active listings without owner IDs, licence details, or private product fields.
- Verify a new merchant remains pending after registration, another merchant cannot change the application, and an administrator can approve or reject it.
- Verify a merchant can read and update their own inventory and cannot access another merchant's private products, bookings, or files.
- Verify customer stock requests are private and eligible merchants receive a summary without customer contact details.
- Send two valid booking requests against the last unit. Verify only one succeeds. Repeat the successful request with its original request ID and verify the stock balance is unchanged.
- Verify cancelled and expired reservations restore stock once, and pickup requires a matching code.
- Verify server calls without credentials, with malformed JSON, and with a customer token against the approval endpoint fail.

## PostgreSQL foundation

The running storefront still uses Firestore. The FastAPI foundation provides an authenticated branch-list endpoint and an initial PostgreSQL access schema for the phased migration. Phase 1 does not copy Firestore business data into PostgreSQL. Keep the PostgreSQL endpoint out of the storefront until there is a reconciled import.

For a local backend run, set `FIREBASE_PROJECT_ID` and `FIREBASE_CREDENTIAL_FILE` in the terminal or Compose environment. Point the credential path at a staging Admin SDK JSON stored outside the repository. Run `docker compose up --build`, then check `http://localhost:8000/health/ready`. Compose runs the initial Alembic migration before starting FastAPI.

Run the web authorization tests with `node --test tests/phase-1.test.cjs`. These exercise request handling with test doubles for Firebase. The staging checks above are needed for real rules, credentials, and transaction behavior.
