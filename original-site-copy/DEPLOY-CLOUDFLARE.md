# Deploy the copied application to its own Cloudflare Worker

This application is intentionally deployed separately from the repository's root
`net-lite-saas` Worker. Keep the root `wrangler.toml`, D1 database, and existing
Worker unchanged.

## Architecture

- Frontend and server rendering: this TanStack Start application on a dedicated Worker named `net-lite-site`.
- Authentication and application data: the existing Supabase project.
- The root Cloudflare Worker and its D1 database are not used by this application.

The nested `wrangler.toml` is deliberate: it prevents Nitro from inheriting the
root Worker's name and D1 binding.

## Build-time public variables

Set these in the build environment before running `npm run build`:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

The publishable key is intended for browser use. Never put a Supabase service-role
or secret key in a `VITE_*` variable.

## Runtime Worker secrets

Configure these as Cloudflare Worker secrets for `net-lite-site`, never commit
them to Git:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

Optional assistant features also read:

- `GOOGLE_API_KEY`
- `ASSISTANT_KEY_ENCRYPTION_SECRET`

Do not paste secret values into chat, source files, or GitHub.

## Build and verify before deployment

From this directory:

1. Install dependencies with `npm install`.
2. Provide the two build-time public Supabase variables.
3. Run `npm run build`.
4. Confirm the build produced `.output/server/index.mjs` and the generated
   `.output/server/wrangler.json` names the Worker `net-lite-site`.
5. Preview with Wrangler using the generated configuration.
6. Only after the preview works and runtime secrets are configured, deploy the
   dedicated Worker. Do not change the root Worker or its D1 database.

The current repository copy has not yet been built or deployed in this environment.
A successful deployment must be verified separately before switching any live
domain or replacing the existing test application.
