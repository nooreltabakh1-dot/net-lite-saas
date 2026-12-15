# Owner email reauthentication — implementation gate

Status: investigation only; no authentication behavior is changed by this document.

## Goal

Allow the single platform-owner account to complete a second verification step using a six-digit code delivered through the existing Supabase Auth email transport, while preserving merchant sign-in and every owner authorization boundary.

## Verified current behavior

- The login route currently sends owner accounts through Supabase TOTP enrollment/challenge.
- `public.is_owner()` currently requires all of: the self-only owner role, JWT `aal = aal2`, a TOTP entry in JWT `amr`, and a verified TOTP factor in `auth.mfa_factors`.
- `public.current_tenant_id()`, `public.platform_owner_tenant_id()`, `public.list_linked_accounts()`, owner route guards, and four sensitive Edge Functions also rely on the current TOTP/AAL2 proof.
- Supabase documents `auth.reauthenticate()` as sending a reauthentication OTP to the signed-in user's email or phone. The email template can render `{{ .Token }}`; the existing Custom SMTP transport can therefore deliver the code without adding a second mail provider.
- Supabase's Custom Access Token Hook can add custom claims when issuing JWTs, but it does not independently establish that a reauthentication OTP was verified.
- Email reauthentication is not documented as a native MFA factor that raises the JWT assurance level to `aal2`. We must not forge `aal2` or add `totp` to `amr`.

## Isolated test-project check

- Supabase organization contains a separate project named `net-lite-isolated-test`, distinct from production `net-lite-main`.
- The isolated project is healthy, but its `auth.users` table currently contains zero users.
- It has no deployed Edge Functions and its migration history is only a partial test snapshot plus selected migrations; it is not a complete clone of production Auth configuration.
- The available connected Supabase tools expose database and Edge Function management, but do not expose an Auth Admin user-creation/login operation or an Auth email-template/configuration inspection operation.
- Therefore the end-to-end sequence (password sign-in → `reauthenticate()` → email OTP verification → inspect resulting JWT and server state) could not be executed in this environment. No credentials were requested or created, and no production endpoint was called.

## Critical proof requirement — unresolved

Before implementing any authorization change, a server-side component must be able to distinguish:
1. a password-authenticated owner session that has only requested an email code;
2. the same session after Supabase has successfully verified the reauthentication nonce; and
3. a different session, a replayed verification, or a session whose proof has expired/revoked.

A browser-controlled flag, local storage value, arbitrary RPC call, or client-supplied timestamp is not proof. A Custom Access Token Hook can only mint a claim after it can independently read a trustworthy proof record. The available test environment does not currently provide evidence of such a signal.

A possible architecture to investigate next is a server-mediated verification endpoint: the endpoint authenticates the current owner session, submits the reauthentication OTP to Supabase Auth itself (rather than trusting a browser success flag), and only after Auth returns success writes a short-lived, single-use, session-bound proof record. This remains a hypothesis, not a verified implementation. It must be proven against a disposable test account and tested for session binding, replay, expiry, and revocation before any RLS or Edge Function policy is changed.

## Safe implementation sequence

1. Keep TOTP as the active owner factor.
2. Obtain a disposable test account in the isolated project and verify that its Auth email configuration can send the reauthentication template without changing production SMTP/templates.
3. Exercise the exact SDK/Auth API flow and inspect the returned session/JWT and server-side state before and after verification.
4. Test whether server-mediated verification can reliably bind a successful OTP to the exact caller session. If it cannot, stop and select a different server-verifiable design.
5. Only after that proof exists, design a private, session-bound, expiring and revocable verification record and a Custom Access Token Hook. Never use `user_metadata` for authorization.
6. Update the central owner authorization function and all dependent SQL/Edge Function checks together. Keep the existing TOTP branch working during migration.
7. Add tests for expiry, replay, cross-session use, revoked sessions, non-owner users, brute-force limits, hook failure, token refresh, and all owner-only RPC/Edge Function operations.
8. Deploy only after review and explicit approval. Do not alter production Auth Hook settings, SMTP templates, migrations, or Edge Functions during this investigation.

## Explicit non-goals

- Do not remove TOTP enrollment/factors or its recovery path yet.
- Do not weaken `aal2`, fabricate JWT claims, or let a client assert that email verification succeeded.
- Do not change merchant login, SMTP settings, password-reset emails, queues/consumers, Worker configuration, or production data.
- Do not merge or deploy this branch without the owner's separate approval.

## Current result

A dedicated branch and Draft PR were created for this investigation. This update records that the existing isolated project is not yet provisioned for end-to-end Auth testing. No application code, migration, Edge Function, Supabase setting, SMTP setting, or production data has been changed.
