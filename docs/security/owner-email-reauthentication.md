# Owner email reauthentication — implementation gate

Status: investigation only; no authentication behavior is changed in the Net Lite application.

## Goal

Evaluate whether the single platform-owner account can use a six-digit code delivered through the existing Supabase Auth email transport, without weakening merchant sign-in or any owner authorization boundary.

## Verified current behavior

- The login route currently sends owner accounts through Supabase TOTP enrollment/challenge.
- `public.is_owner()` currently requires all of: the self-only owner role, JWT `aal = aal2`, a TOTP entry in JWT `amr`, and a verified TOTP factor in `auth.mfa_factors`.
- `public.current_tenant_id()`, `public.platform_owner_tenant_id()`, `public.list_linked_accounts()`, owner route guards, and sensitive Edge Functions also rely on the current TOTP/AAL2 proof.
- Supabase documents `auth.reauthenticate()` as sending a reauthentication nonce to the signed-in user's email or phone number. The email template can render `{{ .Token }}`.
- Supabase's Custom Access Token Hook can add custom claims when issuing JWTs, but it does not independently establish that a reauthentication nonce was verified.
- Email reauthentication is not documented as a native MFA factor that raises the JWT assurance level to `aal2`. We must not forge `aal2` or add `totp` to `amr`.

## Important API correction

- The reauthentication nonce is documented for use with `auth.updateUser({ password, nonce })` when changing a password.
- The SDK's `verifyOtp()` email types do not define a generic `reauthentication` type. Therefore, the nonce cannot be treated as a standalone OTP verification API for owner login.
- Verifying the nonce through a password change is not equivalent to establishing a reusable, session-bound MFA proof. It does not provide evidence that an email code can replace TOTP/AAL2 for platform authorization.
- The test page deployed below only checks whether Supabase Auth accepts a reauthentication-email request and whether the email arrives. It deliberately does not change the test user's password or claim to verify the nonce.

## Isolated test-project check

- Supabase project `net-lite-isolated-test` (`guqlbwldhxqgaduispav`) is separate from production and is healthy.
- The isolated project initially had zero Auth users and no deployed Edge Functions.
- The available connected Supabase tools do not expose Auth Admin user creation or Auth email-template/SMTP configuration inspection.
- A dedicated public test page is now deployed as Edge Function `email-reauth-mail-check` in the isolated project only:
  - URL: `https://guqlbwldhxqgaduispav.supabase.co/functions/v1/email-reauth-mail-check`
  - It uses only the isolated project's publishable key and browser Auth SDK calls.
  - It supports creating a disposable test account, signing in, and requesting `auth.reauthenticate()`.
  - It does not contain a service-role key, does not alter passwords, and does not call production.
  - The function is active and has `verify_jwt=false` because it serves a static test page; Auth operations themselves still require the test user's credentials/session.
- The isolated project's Custom SMTP and Auth email template still need to be configured in that project's Dashboard before a real delivery test can be completed. Production SMTP/templates remain untouched.

## Critical proof requirement — unresolved

Before implementing any authorization change, a server-side component must be able to distinguish:
1. a password-authenticated owner session that has only requested an email code;
2. the same session after a trusted server-side verification of that code; and
3. a different session, a replayed verification, or a session whose proof has expired/revoked.

A browser-controlled flag, local storage value, arbitrary RPC call, or client-supplied timestamp is not proof. A Custom Access Token Hook can only mint a claim after it can independently read a trustworthy proof record.

The documented reauthentication nonce flow does not currently provide a generic verification endpoint or reusable MFA proof. A server-mediated endpoint based on that nonce is therefore not an established design. Do not build it unless a separate, supported server-verifiable proof mechanism is demonstrated first.

## Safe implementation sequence

1. Keep TOTP as the active owner factor.
2. Configure only the isolated test project's email transport/template and use the deployed test page to confirm email delivery.
3. Treat successful delivery as a mail-transport test only, not proof that email can replace TOTP.
4. Identify a supported server-verifiable second-factor mechanism that can bind proof to the exact Auth session, prevent replay, expire and revoke safely, and be consumed by SQL/RLS and Edge Functions.
5. Only after that proof exists, design a private, session-bound, expiring and revocable verification record and any Custom Access Token Hook. Never use `user_metadata` for authorization.
6. Update the central owner authorization function and all dependent SQL/Edge Function checks together. Keep the existing TOTP branch working during migration.
7. Add tests for expiry, replay, cross-session use, revoked sessions, non-owner users, brute-force limits, hook failure, token refresh, and all owner-only RPC/Edge Function operations.
8. Deploy only after review and explicit approval. Do not alter production Auth Hook settings, SMTP templates, migrations, or Edge Functions during this investigation.

## Explicit non-goals

- Do not remove TOTP enrollment/factors or its recovery path yet.
- Do not weaken `aal2`, fabricate JWT claims, or let a client assert that email verification succeeded.
- Do not change merchant login, production SMTP settings, password-reset emails, queues/consumers, Worker configuration, or production data.
- Do not merge or deploy this branch without the owner's separate approval.

## Current result

A dedicated branch and Draft PR track this investigation. A test-only email request page is deployed in the isolated Supabase project, but end-to-end email delivery has not yet been confirmed because isolated SMTP/Auth email settings have not been configured. No application code, SQL migration, production Edge Function, production Auth setting, production SMTP setting, production data, or Worker configuration has been changed.


## Production mail-delivery observation — 2026-12-15

- The production Auth log contains a successful HTTP 200 response for a password-recovery request for the platform-owner account (POST /recover).
- The owner subsequently confirmed that no email arrived in the inbox. Therefore HTTP 200 is only evidence that the Auth endpoint accepted the request; it is not evidence of SMTP delivery.
- Production SMTP settings were visually confirmed enabled in the Dashboard, with Gmail sender identity and smtp.gmail.com. The owner confirmed the remaining SMTP values are correct. No settings were edited.
- No password-reset link was opened and no password was changed during this check.
- Do not use repeated recovery requests as a mail test; this can trigger Auth rate limits and still does not test a purpose-built owner OTP.
- Next diagnostic step is to inspect Supabase Auth email delivery/error logs and Gmail delivery/spam/quarantine evidence for the specific request ID before attempting any new send.

## Implementation decision after production review

The requested UX (password, then a six-digit email code) is clear, but it is not safe to implement by replacing the TOTP UI alone. The current database and server-side authorization explicitly validate AAL2 plus a verified TOTP factor. Supabase's documented email reauthentication nonce flow is not a generic independent OTP verifier, and the production recovery request returning HTTP 200 did not result in a delivered email according to the owner.

No production application code or authorization policy is changed by this update. A complete implementation needs both:
- a reliable email delivery path for a dedicated owner challenge (not the password-recovery template); and
- a server-verifiable, session-bound proof that every owner-only SQL/RLS and Edge Function boundary can validate, with expiry, one-time use, rate limiting, replay protection, and revocation.

Until both are demonstrated, keep TOTP enforcement active. Do not fabricate AAL2/TOTP JWT claims, relax owner checks, or deploy a UI-only workaround.


## GitHub Actions execution observation — 2026-12-15

- Commit `399af8d0a0e61b830588978ef814604460996826` triggered the PR checks for Draft PR #246.
- The `Build copied Net Lite app` run (`49593635729`) completed as failed, but its only job reported `runner_id: 0`, an empty runner name, and an empty `steps` array. The job started and completed within roughly two seconds.
- The workflow definition is active and includes the normal checkout, Node/npm setup, install, typecheck, lint, Deno checks, build, tests, Worker dry-run, and local smoke tests. None of those steps is shown as having started in this run.
- Other PR checks on the same commit also failed at job startup with no step records. This is consistent with a GitHub Actions runner/quota/availability problem, but the available run metadata does not identify the precise cause.
- Do not classify this as an application build or TypeScript failure. Do not repeatedly rerun the same jobs until repository Actions availability/billing is checked or GitHub provides a concrete runner error.
- No workflow file, application code, production setting, or deployment was changed as part of this observation.


## Follow-up review of the documented reauthentication API — 2026-12-15

Current Supabase documentation was checked again for the exact reauthentication contract:

- The JavaScript API reference describes `auth.reauthenticate()` as sending a reauthentication OTP to the signed-in user's email or phone.
- Supabase's Password Security guide documents the nonce being supplied to `auth.updateUser({ password, nonce })` to authorize a password change.
- The documented example performs a password update. The documentation does not define a standalone `verifyOtp` operation for this nonce, nor does it document an API that returns a reusable MFA/session assurance proof without a password change.
- Re-submitting the same password as the "new" password is not documented as a supported verification-only operation. Do not assume it is accepted, and do not change a production password as an experiment.

The Custom Access Token Hook documentation confirms that a hook runs before an access token is issued and receives the Auth `session_id` and `authentication_method`. This could support a future custom claim only after a trusted server-side proof record exists. It does not itself verify an email code or make a browser-supplied success flag trustworthy. Any such design would still need a session-bound record checked by the hook and by the owner authorization boundary, with explicit expiry and revocation semantics.

The documented Send Email Hook example uses a separate email provider (the example uses Resend and requires its API key). It is an Auth email customization mechanism, not a generic API for sending arbitrary application OTPs through the SMTP credentials stored privately inside the Supabase Dashboard. Those existing SMTP credentials are not available to the repository or connected tools, and they must not be copied into client code.

### Result of this follow-up

There is still no verified, documented path to use the current reauthentication nonce as a standalone owner-login second factor while preserving the exact existing Auth session and server-side authorization guarantees. Keep the existing TOTP/AAL2 path active. Continue with a dedicated server-verifiable email challenge only after its mail transport and proof-validation mechanism are demonstrated in isolation; do not assume the current SMTP configuration can be reused from an Edge Function without separately provisioned server-side credentials.
