# Net Lite: deploy the copied application on the existing Worker

This application is being prepared to replace the test app on the existing
Cloudflare Worker named `net-lite-saas`. The source repository
`platform-to-platform-path` is read-only and is not changed by this setup.

## Architecture

- The root `wrangler.toml` continues to name the existing `net-lite-saas` Worker.
- The TanStack Start app builds from this workspace into
  `original-site-copy/.output`.
- Supabase project: `net-lite-main` (`jinagoojhznhrnsxexvb`), region
  `eu-central-1`.
- The existing D1 binding and database ID are retained in the root Wrangler
  configuration for now; the copied app uses Supabase for application data.
- No customer, invoice, account, or backup records were copied into the new
  Supabase project.

## Supabase configuration

The Supabase URL and publishable key are public client configuration and are
set in the Vite build configuration and root Wrangler vars. Never put a service
role key in a `VITE_*` variable or commit it to Git.

In the Cloudflare dashboard, add the following as Worker secrets for the
existing `net-lite-saas` Worker:

- `SUPABASE_SERVICE_ROLE_KEY` — required for server-only assistant/admin
  operations that explicitly use the service-role client.

Optional assistant secrets:

- `GOOGLE_API_KEY`
- `ASSISTANT_KEY_ENCRYPTION_SECRET`

Do not paste secret values into chat or GitHub. The service-role key must remain
server-side only.

## Build and deployment

The root package uses npm workspaces and its `deploy` script runs the app build
before `wrangler deploy`. The existing Cloudflare build/deploy command should
remain `npm run deploy`.

Before switching live traffic, verify that the build produces:

- `original-site-copy/.output/server/index.mjs`
- `original-site-copy/.output/public`

Then run a preview and smoke-test login, customer/package screens, invoice
operations, storage uploads, and assistant features. The Worker configuration
has not been deployed from this branch yet. Do not switch a live domain until
those checks pass.

## Important

The original private repository is not modified. All integration edits are
confined to the `same-worker-integration` branch in `net-lite-saas`.


### Required secret for per-account AI keys

Add `ASSISTANT_KEY_ENCRYPTION_SECRET` as a **Worker secret** for the `net-lite-saas` Worker in Cloudflare (Settings → Variables and Secrets). Generate a random secret of at least 32 bytes and store it as a Secret, not a plain variable. Do not commit it to GitHub or paste it into chat. The application encrypts each tenant owner's Gemini key at rest with this server-only secret. Without it, saving a personal Gemini key is intentionally blocked. The shared `GOOGLE_API_KEY` fallback is not used for tenant assistant requests; each tenant must save its own key.
