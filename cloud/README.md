# MakeRealm Link cloud 2.8

Version 2.8 reuses the 2.7 database schema. Include the new `reading.js`, `continuity.css` and `interaction.css` assets when updating the Worker.

This folder mirrors the application code of the hosted Worker. It contains no site credentials or user records.

## Building the Worker

- Use a Worker with Node.js compatibility, HTTPS, a D1 binding named `DB` and an R2 binding named `BUCKET`.
- Copy the contents of [web](../web) alongside the TypeScript files in your build directory. Bundle `index.ts` with Vite. The Worker uses `?raw` for text assets and `?inline` for the spectrum fallback `prism.webp` and the optional lake scene `shore.webp`. Include `prism.js`, `design.js`, `liquid.css`, and both the JS and CSS files for `profile`, `assist`, `thread`, and `float`.
- Install `@simplewebauthn/server@14.2.1` and `qrcode@1.5.4`. QR generation runs inside the Worker. No authenticator seed is sent to an external image service.
- Use a stable HTTPS origin. Changing it affects cookies, passkeys and browser storage.

## D1 setup and upgrades

For an empty D1 database, apply [schema.sql](schema.sql) once. It already includes the 2.7 tables. Skip the incremental migrations.

For an existing deployment, back up D1 and R2 first. Check which migrations are present and apply **only missing migrations**, in order, before deploying the new Worker.

| Migration | Changes |
| --- | --- |
| [2.3](upgrade-2.3.sql) | Avatar colors |
| [2.4](upgrade-2.4.sql) | Account recovery and session index |
| [2.5](upgrade-2.5.sql) | Identity and room encryption. Existing sessions receive management IDs and existing rooms keep a null key identifier. |
| [2.7](upgrade-2.7.sql) | `user_profiles` for display names and portrait references, plus `user_portraits` for cropped JPEG data |

A complete 2.5 or 2.6 deployment needs only [upgrade-2.7.sql](upgrade-2.7.sql). It uses plain `CREATE TABLE` statements. Check for both tables before retrying an interrupted migration. Existing accounts fall back to their usernames and saved avatar colors until they set a profile.

The [Python service](../docs/deploy.md) creates its own SQLite tables at startup. The D1 scripts apply only to the Worker.

## Runtime secrets and identity

- Set `MRL_AUTH_KEY` to 32 random bytes encoded as 64 hex characters, using the deployment secret store. Keep a secure backup separate from the database. Loss of this value makes enrolled authenticator secrets unreadable. Plan migration before rotating.
- Leave `MRL_SIWC_ORIGIN` unset for general-purpose deployments. Enable it only on an OpenAI Sites origin with the trusted ChatGPT identity gateway, with no direct access to the upstream Worker. It must equal the exact HTTPS origin without a trailing slash. The gateway must discard untrusted inbound identity headers. An origin comparison alone cannot authenticate a user. The app uses a site-scoped hash of the verified user ID. It does not merge accounts by email.
- Email enrollment and password reset require both `RESEND_API_KEY` and `MRL_MAIL_FROM` in addition to the account key. Configure a verified sender before enabling them. With either value absent the UI hides these controls. The public preview uses recovery codes.
- Never commit secrets, signed invitations, logs containing private data or database dumps. Do not log URL fragments on the client. Keep chat keys on trusted devices.

## Deployment checks

1. Verify that `/api/health` reports version `2.8` and that `/api/features` reflects your identity settings. Use a test account to register, sign in and open a room. New passwords must be 8–128 characters.
2. Check the gallery image, chat view and the three-step tour. Users can preview the tour before login and replay it in Settings. On first entry, it opens automatically if the account has no rooms and the user did not follow an invitation. Skipping or completing it sets a per-account flag in browser storage.
3. Save a display name of up to 24 characters and a photo through the profile editor. `POST /api/profile` accepts a JSON body up to 48 KiB. Photos are cropped locally to 128 × 128 pixels and limited to 32 KiB of JPEG data. Keep `blob:` and `data:` in the image policy. Keep authenticated portrait responses out of shared caches.
4. Check that the owner and a current member of a shared room can view the portrait. A signed-in account with no shared room should receive a 404 for that portrait URL. Display names and avatars are visible to the server even in encrypted rooms.
5. The browser offers a copy-and-paste prompt workflow. The Windows client can ask a locally signed-in Codex to draft a reply after user confirmation. ChatGPT sign-in authenticates the user only. Neither workflow posts a draft to the room until the user sends it.

## Scope

New cloud rooms default to a shared room key. The server can see metadata and all content in ordinary rooms. Removing a member revokes room access and changes the invite token. It does not rotate the encryption key. Create a new group for key separation. Read the limitations in the [main README](../README.md).

Run the three Node.js checks in the [project README](../README.md) with synthetic identities and in-memory SQLite before deployment. They do not perform a live OAuth login or deliver real email.
