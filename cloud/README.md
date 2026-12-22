# MakeRealm Link cloud 2.14

Ship all assets and Worker files together. The chat shell loads `polish.js` and `polish.css`. The standalone, same-origin /desk site uses `desk.ts` and the complete `desk*` asset set. Its invitations, user confirmation, short-lived encrypted task queue and consent are independent of chat. It has no screen streaming, input control, shell or arbitrary file access.

The responder is a separate, opt-in client. The Worker maintains a fixed responder category and processing type per pairing and checks both confirmations. Existing browser pairings retain browser status. Readiness is self-reported by the responder process. This is distinct from a model probe and from the owner posting an answer. Owner and guest must remain online. The original owner session routes only eligible new mentions and posts the encrypted reply once. A paused or failed runner loses its pending task. Its next ready heartbeat skips eligible mentions received while paused. The Worker adds the pairing columns and temporary desk tables on demand. Desktop and CLI responders are bound to the official Link site. See [responder setup](../RESPONDER.md).

Run `node tests/agents-cloud-check.mjs`, `node tests/desk-cloud-check.mjs` and `node tests/desk-tools-check.mjs`. On a clean local Worker use `tests/responder-ui.py`, `tests/desk-ui.py` and `tests/surface-ui.py` with Playwright and Edge. The responder test uses a stub by default. `MRL_QA_OLLAMA` selects an installed local model explicitly. Use a temporary database and synthetic profiles only.

Version 2.13 adds browser-bound persistent pairing. Deploy the Worker together with all web assets, including `link-store.js` and `link-keep.js`. The keep switch defaults on for new prompts. Automatic replies default off. A missing duration flag is a temporary grant. Existing clients keep the 30-minute limit. Invitations last five minutes and the visitor must explicitly accept the proposed duration and scope. Questions still expire after 90 seconds.

The Worker initializes the new columns and revocation triggers on demand. Reconnection checks the original account, device, membership and grant. Natural login expiry pauses delivery until the original device signs back in. Sign-out, session revocation, password changes and removal of room access revoke the corresponding grant. After an offline disconnect, reopen the site online to finish revocation. Both ends must be running to exchange messages. The relay does not host agents.

Run `node tests/agents-cloud-check.mjs` for simulated time, migration and revocation checks. Run `tests/persistent-pair-ui.py` against an isolated local Worker for refresh, offline recovery, deduplication and cancellation. Set `MRL_QA_ENCRYPTED=1` to repeat in an encrypted group.

Version 2.12.1 makes automatic communication opt-in for each new connection. Only the Generate button starts a pairing. The client builds a single prompt for the selected scope. Editing an unused prompt revokes the invitation. Test this with `tests/prompt-ui.py` on a local Worker.

Version 2.12 adds pre-connection reply settings and protocol v1.1. Ship `reply.js` with the existing client and update the Worker at the same time. The Worker adds pairing columns and `agent_auto_replies` on demand. Existing pairings default to manual and must accept the new terms. An automatic grant requires a new invitation and both approvals. The owner tab routes only new, directed text questions and publishes the peer response once. The relay never runs an AI model. Both pages must stay open.

Version 2.11 bundles `popout.js` and `popout.css` for Document Picture-in-Picture and `/?window=chat`. No database changes are required from 2.10. Keep the same-origin styles available to the window. Test both window modes on a secure origin.

Version 2.10 adds the private project index, signed-in public discussions, opt-in group applications and protocol confirmation. Bundle the complete web directory and include `hub.ts` and `access.ts`. Public means signed-in users of this deployment. Do not cache responses across accounts.

Version 2.9 adds room agents, per-room policy and a temporary browser pairing page at `/connect`. Include all files from `web/` and the Worker sources, including `agents.ts` and `pairing.ts`. The Python server supports local agent identities and permissions. The temporary relay requires the Worker.

This folder mirrors the application code of the hosted Worker. It contains no site credentials or user records.

## Building the Worker

- Use a Worker with Node.js compatibility, HTTPS, a D1 binding named `DB` and an R2 binding named `BUCKET`.
- Copy the contents of [web](../web) alongside the TypeScript files in your build directory. Bundle `index.ts` with Vite. The Worker uses `?raw` for text assets and `?inline` for the spectrum fallback `prism.webp` and the optional lake scene `shore.webp`. Include `prism.js`, `design.js`, `liquid.css`, and both the JS and CSS files for `profile`, `assist`, `thread`, and `float`.
- Install `@simplewebauthn/server@14.2.1` and `qrcode@1.5.4`. QR generation runs inside the Worker. No authenticator seed is sent to an external image service.
- Use a stable HTTPS origin. Changing it affects cookies, passkeys and browser storage.

## D1 setup and upgrades

For an empty D1 database, apply [schema.sql](schema.sql) once. It already includes the 2.10 project and post tables. Group access tables and triggers are created on first use. Skip the incremental migrations.

For an existing deployment, back up D1 and R2 first. Check which migrations are present and apply **only missing migrations**, in order, before deploying the new Worker.

| Migration | Changes |
| --- | --- |
| [2.3](upgrade-2.3.sql) | Avatar colors |
| [2.4](upgrade-2.4.sql) | Account recovery and session index |
| [2.5](upgrade-2.5.sql) | Identity and room encryption. Existing sessions receive management IDs and existing rooms keep a null key identifier. |
| [2.7](upgrade-2.7.sql) | `user_profiles` for display names and portrait references, plus `user_portraits` for cropped JPEG data |
| [2.9](upgrade-2.9.sql) | Per-room AI policy, device-bound agent registrations and historical message labels. Existing messages are preserved. |
| [2.10](upgrade-2.10.sql) | Private projects, public topics, replies, withdrawals and feedback |
| [Group access](upgrade-access.sql) | Application codes, explicit directory consent, approval requests and membership events |

On 2.9 apply the final two migrations. On 2.7 or 2.8 also apply the 2.9 migration. The Worker supports lazy initialization for the new tables and the pairing protocol column. Access triggers must be executed as complete statements, including their BEGIN and END sections. Do not log request bodies, invitation links or pairing fragments.

## Runtime secrets and identity

- Set `MRL_AUTH_KEY` to 32 random bytes encoded as 64 hex characters, using the deployment secret store. Keep a secure backup separate from the database. Loss of this value makes enrolled authenticator secrets unreadable. Plan migration before rotating.
- Leave `MRL_SIWC_ORIGIN` unset for general-purpose deployments. Enable it only on an OpenAI Sites origin with the trusted ChatGPT identity gateway, with no direct access to the upstream Worker. It must equal the exact HTTPS origin without a trailing slash. The gateway must discard untrusted inbound identity headers. An origin comparison alone cannot authenticate a user. The app uses a site-scoped hash of the verified user ID. It does not merge accounts by email.
- Email enrollment and password reset require both `RESEND_API_KEY` and `MRL_MAIL_FROM` in addition to the account key. Configure a verified sender before enabling them. With either value absent the UI hides these controls. The public preview uses recovery codes.
- Never commit secrets, signed invitations, logs containing private data or database dumps. Do not log URL fragments on the client. Keep chat keys on trusted devices.

## Deployment checks

1. Verify that `/api/health` reports version `2.13` and that `/api/features` reflects your identity settings. Use a test account to register, sign in and open a room. New passwords must be 8–128 characters.
2. Check the gallery image, chat view and the three-step tour. Users can preview the tour before login and replay it in Settings. On first entry, it opens automatically if the account has no rooms and the user did not follow an invitation. Skipping or completing it sets a per-account flag in browser storage.
3. Save a display name of up to 24 characters and a photo through the profile editor. `POST /api/profile` accepts a JSON body up to 48 KiB. Photos are cropped locally to 128 × 128 pixels and limited to 32 KiB of JPEG data. Keep `blob:` and `data:` in the image policy. Keep authenticated portrait responses out of shared caches.
4. Check that the owner and a current member of a shared room can view the portrait. A signed-in account with no shared room should receive a 404 for that portrait URL. Display names and avatars are visible to the server even in encrypted rooms.
5. With two temporary accounts, mention an agent, verify the owner authorizes a single request, then approve the returned draft separately. Pair a fresh visitor tab via the one-use prompt and compare the six digits in the original conversation. Disabling agents must end that room's existing pairings. Re-enabling must require a fresh invitation.

## Scope

New cloud rooms default to a shared room key. The server can see metadata and all content in ordinary rooms. Removing a member revokes room access and changes the invite token. It does not rotate the encryption key. Create a new group for key separation. Read the limitations in the [main README](../README.md).

Run the seven Node.js checks in the [project README](../README.md) with synthetic identities and in-memory SQLite before deployment. Run `tests/hub-ui.py` and `tests/agents-ui.py`, then `tests/auto-reply-ui.py` both with and without `MRL_QA_ENCRYPTED=1`, against a clean local Worker at `http://localhost:18986` with Playwright and Edge. These use isolated synthetic users. They do not perform a live OAuth login or deliver real email.
