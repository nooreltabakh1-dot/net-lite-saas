# Isolated onboarding preview

This environment is intentionally separate from the production Worker and Supabase project.

## Fixed isolation

- Worker name: `net-lite-test`.
- Supabase project: `guqlbwldhxqgaduispav`.
- Wrangler config: `wrangler.test.toml`.
- The test Worker has no Cron triggers and no Queue producer/consumer bindings.
- The test build uses Cloudflare's documented Turnstile test sitekey. Never use the test key in production.

## Required secrets before deploying the test Worker

Set these as **GitHub Actions secrets** (never commit their values):

- `TEST_CLOUDFLARE_API_TOKEN`: token scoped only to Workers Scripts edit and Workers Secrets edit for the intended Cloudflare account.
- `TEST_CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID.
- `TEST_SUPABASE_SERVICE_ROLE_KEY`: service-role key copied from the isolated Supabase project only.

The test Worker requires `SUPABASE_SERVICE_ROLE_KEY` at runtime because existing server functions use the server-side admin client. Do not use the production service-role key.

## Required secrets in the isolated Supabase project's Edge Function settings

Configure these only in project `guqlbwldhxqgaduispav`:

- `TURNSTILE_SECRET_KEY`: Cloudflare's published test secret key `1x0000000000000000000000000000000AA`.
- `TENANT_APPLICATION_ALLOWED_ORIGINS`: the exact HTTPS origin of the deployed test Worker, with no trailing slash.
- `TURNSTILE_ALLOWED_HOSTNAMES`: the exact hostname of that test Worker.

The public test sitekey is paired with the test secret above. Do not set these test credentials in the production Supabase project.

## Deployment order

1. Build and unit-test this branch.
2. Add the test-only GitHub secrets above.
3. Deploy `wrangler.test.toml` as Worker `net-lite-test`, then set its `SUPABASE_SERVICE_ROLE_KEY` secret from the isolated project.
4. Record the exact generated `*.workers.dev` hostname.
5. Set the two hostname/origin values in the isolated Supabase Edge Function secrets.
6. Redeploy only `submit-tenant-application` to the isolated Supabase project.
7. Run onboarding checks against the isolated project and a verified owner MFA session.

No production resources should be changed as part of these steps.
