# Isolated Supabase test baseline

These files reproduce the **schema and security configuration only** from `net-lite-main` in the separate free test project `net-lite-isolated-test`.

## Apply order on a fresh isolated test project

1. `current_schema_snapshot.sql`
2. `function_execute_acl.sql`
3. `storage_bucket_config_and_rls.sql`
4. `table_privileges.sql`
5. `pg_cron_extension.sql`

The SQL is intentionally stored outside `supabase/migrations/` so it is not part of the production migration chain.

## What is not copied

- No customer, merchant, invoice, subscription, notification, or auth-user rows.
- No objects or file contents from Supabase Storage.
- No production cron jobs/schedules, edge-function secrets, API keys, or external integration credentials.
- Project-level Auth settings (including leaked-password protection) are not database schema and must be reviewed separately.

Never apply these files to production. They are for isolated test databases only.