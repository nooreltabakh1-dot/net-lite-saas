# Dual activity sections — rollout and rollback safeguards

## Scope and production boundary

This document applies to PR #481 only. No production migration is authorized by this document. Apply the migration sequence only after an approved release window, a verified restorable backup, and a preflight comparison against the production schema.

## Forward rollout order

1. Confirm the production migration history matches the repository baseline; do not repair or rewrite migration history as part of this release.
2. Take and verify a database restore point, including storage objects needed by existing invoice proofs/images.
3. Apply the dual-section migrations in timestamp order during a controlled window.
4. Verify membership counts and that every pre-existing tenant retains its IDs, business rows, subscription, settings, assistant ciphertext, and WhatsApp session.
5. Verify account-level assistant ciphertext exists byte-for-byte and per-tenant model preferences exist for every legacy assistant settings row.
6. Verify every legacy WhatsApp session has exactly one account connection and its original tenant assignment before enabling section switching.
7. Enable the application only after the database checks pass. Do not enable the feature while only part of the migration sequence is applied.

## Rollback principles

This feature is not safely reversible by simply re-adding the old unique constraint or dropping the new tables. Use a forward-only rollback migration after disabling new section requests and switching.

### Memberships

- Migration `20261219090000` drops `tenant_memberships_user_id_key` so one user can own more than one activity.
- Never re-add `UNIQUE(user_id)` while any user has more than one membership. The rollback preflight must prove `GROUP BY user_id HAVING count(*) > 1` returns no rows.
- If any multi-section account exists, retain the multi-membership schema. Do not delete WE tenants or memberships to force the old constraint to pass.

### Active-section context and WE requests

- Keep `tenant_user_context`, `tenant_section_requests`, and their review history until every account has safely returned to a single-section application state.
- A rollback of application code must not silently reset a user's selected activity or delete request decisions.
- Any WE tenant with business data must remain intact. Removing its membership or tenant is a separate data migration and is not part of a code rollback.

### Assistant credentials and preferences

- `account_assistant_settings.encrypted_api_key` contains the shared ciphertext. Never decrypt, rewrite, or delete it during rollback.
- `tenant_assistant_preferences` contains section-specific model choices. Keep it until all sections are retired through an explicitly reviewed data migration.
- The legacy `assistant_settings` table remains in place; do not drop it as part of this release.

### WhatsApp connections

- The legacy `tenant_whatsapp_sessions` rows remain untouched by the backfill.
- New connections and shared assignments are stored in `account_whatsapp_connections` and `tenant_whatsapp_connection_assignments`.
- Do not drop these tables while any assignment points to a connection created after rollout.
- A shared provider session assigned to multiple sections cannot be represented safely by the legacy one-session-per-tenant model with its unique provider-session constraint. If any shared assignment exists, rollback to the old WhatsApp data model is blocked until an explicit, provider-safe migration plan is approved. Never duplicate provider session IDs to simulate two connections.

## Mandatory rollback preflight

Before preparing any down/forward-reversal SQL, record and review:

- users with more than one membership;
- WE tenants and their business-row counts;
- active-section selections;
- pending and reviewed section requests;
- assistant ciphertext rows and per-tenant preferences;
- WhatsApp connections with assignment counts greater than one;
- connections with no legacy tenant-session equivalent;
- subscriptions and renewal requests grouped by tenant.

If any of these checks finds live multi-section data, prefer rolling forward with a targeted fix rather than reverting the schema. No production rollback, data deletion, or migration execution is permitted without explicit approval.
