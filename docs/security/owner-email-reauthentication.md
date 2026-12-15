# Owner email reauthentication — implementation gate

Status: investigation only; no authentication behavior is changed by this document.

## Goal

Allow the single platform-owner account to complete a second verification step using a six-digit code delivered through the existing Supabase Auth email transport, while preserving merchant sign-in and every owner authorization boundary.

## Verified current behavior

- The login route currently sends owner accounts through Supabase TOTP enrollment/challenge.
- `public.is_owner()` currently requires all of: the self-only owner role, JWT `aal = aal2`, a TOTP entry in JWT `amr`, and a verified TOTP factor in `auth.mfa_factors`.
- `public.current_tenant_id()`, `public.platform_owner_tenant_id()`, `public.list_linked_accounts()`, owner route guards, and four sensitive Edge Functions also rely on the current TOTP/AAL2 proof.
- Supabase documents `auth.reauthenticate()` as sending a reauthentication OTP to the signed-in user's email or phone. The email template can render `{{ .Token }}`; the existing Custom SMTP transport can therefore deliver the code without adding a second mail provider.
- Supabase's Custom Access Token Hook runs when a new JWT is issued and can add custom claims. It does not, by itself, prove that an email reauthentication OTP was completed.
- Email reauthentication is not documented as a native MFA factor that raises the JWT assurance level to `aal2`. We must not forge `aal2` or add `totp` to `amr`.

## Critical proof requirement — unresolved

Before implementing any authorization change, a server-side component must be able to distinguish:
1. a password-authenticated owner session that has only requested an email code;
2. the same session after Supabase has successfully verified the reauthentication nonce; and
3. a different session, a replayed verification, or a session whose proof has expired/revoked.

A browser-controlled flag, local storage value, arbitrary RPC call, or client-supplied timestamp is not proof. A Custom Access Token Hook can only mint a claim after it can independently read a trustworthy proof record. We have not yet verified that the Supabase reauthentication flow exposes a server-verifiable post-verification signal suitable for creating that record.

## Safe implementation sequence

1. Keep TOTP as the active owner factor.
2. In a non-production Supabase project, exercise the exact SDK flow:
   - password sign-in;
   - `auth.reauthenticate()`;
   - `verifyOtp({ email, token, type: "reauthentication" })`;
   - inspect the returned session/JWT and server-side auth state before and after verification.
3. Confirm whether the verified reauthentication can be attested by Supabase server state, not merely inferred from the browser response. If it cannot, stop and choose a different server-verifiable design.
4. Only after that proof exists, design a private, session-bound, expiring and revocable verification record and a Custom Access Token Hook. Never use `user_metadata` for authorization.
5. Update the central owner authorization function and all dependent SQL/Edge Function checks together. Keep the existing TOTP branch working during migration.
6. Add tests for expiry, replay, cross-session use, revoked sessions, non-owner users, brute-force limits, hook failure, token refresh, and all owner-only RPC/Edge Function operations.
7. Deploy only after review and explicit approval. Do not alter production Auth Hook settings, SMTP templates, migrations, or Edge Functions during this investigation.

## Explicit non-goals

- Do not remove TOTP enrollment/factors or its recovery path yet.
- Do not weaken `aal2`, fabricate JWT claims, or let a client assert that email verification succeeded.
- Do not change merchant login, SMTP settings, password-reset emails, queues/consumers, Worker configuration, or production data.
- Do not merge or deploy this branch without the owner's separate approval.

## Current result

A dedicated branch was created from the current `main` commit for this investigation. No application code, migration, Edge Function, Supabase setting, or production data has been changed. This document records the gate that must be passed before implementation can safely proceed.
