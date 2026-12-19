# Dual activity sections (Etisalat + WE) — implementation plan

## Status
- Branch: `feature/dual-tenant-sections`
- This is a design checkpoint only. No production database, Worker, queue, consumer, secret, merge, or deployment has been changed.
- Do not apply any proposed database migration to `net-lite-main` until the isolated test project is provisioned and the migration has been exercised against a representative schema.

## Verified current constraints
1. `tenant_memberships.user_id` has a UNIQUE constraint, so one user can currently belong to only one tenant.
2. `current_tenant_id()` chooses the first active membership with `LIMIT 1`; it has no explicit selected-section context.
3. Existing business tables and RLS policies use `current_tenant_id()`. A section switch must therefore update the authoritative server-side tenant context, not only change the logo or route state.
4. `tenant_assistant_threads` is already keyed and retained by `(tenant_id, owner_id, thread_id)`; its RLS policies also compare `tenant_id` to `current_tenant_id()`.
5. `assistant_settings` has `owner_id` as its primary key and also contains `tenant_id` and `encrypted_api_key`. The account-level key can be normalized into an account-owned record while keeping model/preferences scoped to each tenant. Migration must preserve the encrypted value byte-for-byte and verify exactly one source row per account before removing any duplicate storage.
6. WhatsApp sending currently reads one `tenant_whatsapp_sessions` row per tenant. The current product code contains outbound session management; the Omdaa inbound webhook receiver and AI auto-reply were retired in migration `20261213210000_remove_omdaa_webhook_and_ai_reply.sql`. They must stay retired.
7. `shell.tsx` currently renders `LinkedAccountSwitcher` in desktop and mobile headers. That existing linked-login feature must remain available in a different location when the current control is repurposed for section switching.

## Proposed design

### Membership and active section
- Replace the one-membership-per-user uniqueness rule with uniqueness on `(tenant_id, user_id)`.
- Add an explicit active-tenant selection record keyed by authenticated user.
- Add a server-side RPC that validates active membership before changing selection.
- Update `current_tenant_id()` to use the validated selection and fall back to the user's original/oldest active tenant when no selection exists.
- Do not accept an arbitrary tenant ID from browser state as authorization. Every read/write continues to be protected by membership checks and tenant-scoped RLS.
- Review every security-definer function that calls `current_tenant_id()`, especially account deletion, subscription guards, backups, assistant storage, and billing.

### WE request and owner approval
- Add a tenant-section request table with a constrained state machine: pending, approved, rejected.
- Enforce one pending WE request per account.
- Merchant request RPC creates only a pending request; it must not create a tenant or membership.
- Owner-only approve/reject RPCs record reviewer and timestamps. Approval creates the empty WE tenant, membership, and default tenant settings in one transaction.
- Keep the original Etisalat tenant and all its rows unchanged.
- The owner UI must list pending requests and display the decision history.

### AI
- Keep the encrypted API key at account level and expose only configured/not-configured state to the browser.
- Keep model preferences, thread history, customer context, actions, and recipients tenant-scoped.
- Preserve the existing two-thread and 24-hour retention rules.
- Add isolation tests proving WE prompts cannot load Etisalat customers or conversation history.

### WhatsApp
- Introduce account-owned connection records plus tenant-to-connection assignments.
- Allow either one shared connection assigned to both sections or distinct connections per section.
- Preserve outbound-only behavior. Do not restore webhooks, inbound processing, message logs, or automatic AI replies.
- Ensure disconnecting a shared connection warns/handles both assignments consistently; it must not silently break the other section.
- Keep provider credentials server-side.
- Until assignment semantics are implemented and tested, do not allow the same provider session to be copied into two tenant rows.

### UI
- Repurpose the existing switch control as a compact section dropdown, showing only the other approved section and a plus action when WE has not been requested/approved.
- Keep linked-account switching available in its existing feature flow, relocated to an appropriate account/settings location.
- Update brand/logo based on the selected tenant.
- Invalidate tenant-scoped query caches on a successful section switch to prevent stale data from the previous section being shown.

## Required validation before merge
- Migration applies cleanly to a disposable database initialized from the checked-in baseline.
- Existing Etisalat rows, IDs, counts, settings, subscriptions, invoices, backup/restore behavior, and access remain unchanged.
- RLS tests: no cross-tenant reads, writes, foreign keys, assistant context, or customer references.
- Request tests: merchant cannot self-approve; duplicate pending request blocked; owner approval creates exactly one empty WE tenant; rejection creates none.
- Selection tests: unauthorized tenant selection rejected; invalid/stale selection falls back safely.
- AI tests: same account key works for both sections, but threads/actions/context remain isolated.
- WhatsApp tests: shared vs separate assignment and disconnect behavior; no inbound webhook or auto-reply code reintroduced.
- UI tests: mobile/desktop switcher, logo, linked-account feature preserved, and cache invalidation.
- Run typecheck, lint, unit tests, and production build. Report every failure; only non-security, non-data-integrity checks may be considered for an explicitly approved bypass.
