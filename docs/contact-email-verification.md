# Contact email verification rollout

SciLedger accepts an ORCID identity separately from a contact email. A public email in an ORCID record is a suggestion, not proof that SciLedger can use it. New ORCID sign-ins create a short-lived claim; the user record is created or linked only after the email link is opened.

## Existing accounts

No bulk database migration is required. The access gate reads the current user document on every request and requires `emailVerified === true`, a real address, and a verification source other than the legacy `orcid` value. The exact known artificial domain is `@orcid.placeholder`; no other addresses are classified as artificial by inference. Accounts with a real but unverified address are asked to verify that address. Accounts with a placeholder can enter a replacement, which remains in `pendingEmail` until confirmed.

The user's id, ORCID link, papers, reviews, roles, permissions, and history are unchanged. The old address is retained until the new one is confirmed. A failed send does not mark the contact verified. The verified address becomes the normal notification destination automatically.

## Deployment and recovery

Before deployment, confirm that the existing `SMTP_USER`, `SMTP_PASS`, `SMTP_HOST`, `SMTP_PORT`, and `SITE_URL` settings produce working confirmation links for the deployed origin. No new credentials or production settings are introduced by this change.

The gate can be rolled back by reverting the application release; it has no bulk data transformation to undo. User-initiated, confirmed email changes should be retained. If an individual account needs recovery, restore its previous email fields from a database backup after verifying account ownership and then have the user complete the confirmation flow again. Do not bulk-mark accounts as verified.

The legacy ORCID creation API returns HTTP 410 because it bypassed confirmation. Clients must use the OAuth callback and email claim flow.
