# Isolated onboarding preview

This environment is intentionally separate from the production Worker and Supabase project.

## Fixed isolation

- Worker name: `net-lite-test`.
- Supabase project: `guqlbwldhxqgaduispav`.
- Wrangler config: `wrangler.test.toml`.
- The test Worker has no Cron triggers and no Queue producer/consumer bindings.
- The test build uses Cloudflare's documented Turnstile test sitekey. Never use the test key in production.
- The current GitHub Actions workflow is build/test only; it does not deploy a Worker or modify Supabase.
- The isolated database revokes direct `anon`/`authenticated` INSERT access to `tenant_applications`; submissions must pass through the rate-limited Edge Function. The one-off SQL used for this test is kept under `original-site-copy/supabase/tests/isolated/`, outside the normal production migrations directory.
- In non-production Supabase projects, the submission function fails closed when preview origins/hostnames are not explicitly configured.

## Current build workflow

The isolated build uses public test configuration values directly in the workflow. It does not require Cloudflare credentials or a Supabase service-role key because it does not deploy or run the Worker.

## Prerequisites for a separately approved test deployment

If a test-only deployment workflow is added later, configure these as GitHub Actions secrets (never commit their values):

- `TEST_CLOUDFLARE_API_TOKEN`: token scoped only to Workers Scripts edit and Workers Secrets edit for the intended Cloudflare account.
- `TEST_CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID.
- `TEST_SUPABASE_SERVICE_ROLE_KEY`: service-role key copied from the isolated Supabase project only.

The deployed test Worker needs `SUPABASE_SERVICE_ROLE_KEY` as a runtime secret because existing server functions use the server-side admin client. A deployment workflow must transfer it to the test Worker using Wrangler secrets; storing it only as a GitHub Actions secret does not configure the Worker runtime. Never use the production service-role key.

## Required settings in the isolated Supabase project's Edge Function environment

Configure these only in project `guqlbwldhxqgaduispav`, after the test Worker hostname is known:

- `TENANT_APPLICATION_INVITE_REDIRECT_URL`: `https://<exact-test-worker-host>.workers.dev/reset-password?flow=invite`. The approval function requires its origin and hostname to match the exact entries in `TENANT_APPLICATION_ALLOWED_ORIGINS` and `TURNSTILE_ALLOWED_HOSTNAMES`, respectively; it also validates HTTPS, the reset-password path, and the invite flow. It fails closed if any setting is missing or mismatched. Production retains its existing `https://net.lite1.workers.dev/reset-password?flow=invite` default.


- `TURNSTILE_SECRET_KEY`: Cloudflare's published test secret key `1x0000000000000000000000000000000AA`.
- `TENANT_APPLICATION_ALLOWED_ORIGINS`: the exact HTTPS origin of the deployed test Worker, with no trailing slash.
- `TURNSTILE_ALLOWED_HOSTNAMES`: the exact hostname of that test Worker.

The public test sitekey is paired with the test secret above. Do not set these test credentials in the production Supabase project.

## Test deployment sequence (not performed)

1. Approve and configure a separate deployment workflow restricted to `test/isolated-onboarding-preview` and `wrangler.test.toml`.
2. Deploy only Worker `net-lite-test`, then set its runtime `SUPABASE_SERVICE_ROLE_KEY` from the isolated project.
3. Record the exact generated `*.workers.dev` hostname.
4. Set the two hostname/origin values in the isolated Supabase Edge Function secrets.
5. Redeploy only `submit-tenant-application` to the isolated Supabase project.
6. Run onboarding checks against the isolated project and a verified owner MFA session.

No production resources should be changed as part of these steps.
