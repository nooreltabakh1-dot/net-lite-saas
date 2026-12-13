-- Store a bounded preview and safe message metadata only after webhook authentication.
alter table public.omdaa_webhook_diagnostics
  add column if not exists message_preview text,
  add column if not exists message_type text,
  add column if not exists sender_masked text,
  add column if not exists provider_message_id text;

comment on column public.omdaa_webhook_diagnostics.message_preview is
  'Up to 280 characters of verified webhook message text for private test-account diagnostics; never populated for unverified requests.';
comment on column public.omdaa_webhook_diagnostics.sender_masked is
  'Masked sender identifier showing at most the final four digits; never stores the full sender number.';
