-- Extend private diagnostics with safe, structured webhook contract details.
alter table public.omdaa_webhook_diagnostics
  add column if not exists primary_signature_status text,
  add column if not exists fallback_signature_status text,
  add column if not exists signature_header_used text,
  add column if not exists timestamp_status text,
  add column if not exists timestamp_source text,
  add column if not exists timestamp_age_seconds integer,
  add column if not exists payload_root_keys text[] not null default '{}',
  add column if not exists payload_data_keys text[] not null default '{}',
  add column if not exists session_id_source text,
  add column if not exists message_id_present boolean,
  add column if not exists sender_present boolean,
  add column if not exists message_text_present boolean,
  add column if not exists from_me_status text,
  add column if not exists message_shape text;
