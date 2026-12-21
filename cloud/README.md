# MakeRealm Link cloud 2.5

This folder mirrors the application code of the hosted Worker. It contains no site credentials or user records.

## Building the Worker

- Copy all assets from `../web` alongside the TypeScript files and bundle `index.ts` with Vite raw imports. Use a Worker with Node.js compatibility, HTTPS, a D1 binding named `DB` and an R2 binding named `BUCKET`.
- Install `@simplewebauthn/server@14.2.1` and `qrcode@1.5.4`. QR generation runs inside the Worker. No authenticator seed is sent to an external image service.
- For a fresh database use `schema.sql` once. To upgrade an existing deployment, take a database and object-store backup first. Apply each missing migration in order through `upgrade-2.5.sql`. The 2.5 migration adds tables, creates management IDs for existing sessions and leaves the new key identifier null for existing rooms. Do not apply an incremental migration over the full 2.5 schema.
- Use a stable HTTPS origin. Changing it affects cookies, passkeys and browser storage. Verify `/api/health` and `/api/features` before inviting users.

## Runtime secrets and identity

- Set `MRL_AUTH_KEY` to 32 random bytes encoded as 64 hex characters, using the deployment secret store. Keep a secure backup separate from the database. Loss of this value makes enrolled authenticator secrets unreadable. Plan migration before rotating.
- Leave `MRL_SIWC_ORIGIN` unset for general-purpose deployments. Enable it only on an OpenAI Sites origin with the trusted ChatGPT identity gateway, with no direct access to the upstream Worker. It must equal the exact HTTPS origin without a trailing slash. The gateway must discard untrusted inbound identity headers. An origin comparison alone cannot authenticate a user. The app uses a site-scoped hash of the verified user ID. It does not merge accounts by email.
- Email enrollment and password reset require both `RESEND_API_KEY` and `MRL_MAIL_FROM` in addition to the account key. Configure a verified sender before enabling them. With either value absent the UI hides these controls. The public preview uses recovery codes.
- Never commit secrets, signed invitations, logs containing private data or database dumps. Do not log URL fragments on the client. Keep chat keys on trusted devices.

## Scope

New cloud rooms default to a shared room key. The server can see metadata and all content in ordinary rooms. Removing a member revokes room access and changes the invite token. It does not rotate the encryption key. Create a new group for key separation. Read the limitations in the [main README](../README.md).

Run the three Node.js checks in the project README with synthetic identities and in-memory SQLite before deployment. They do not perform a live OAuth login or deliver real email.
