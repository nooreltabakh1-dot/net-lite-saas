-- A number belongs to the sections assigned to it. When those sections belong
-- to one merchant account the bot answers with all of them at once, because the
-- customer wrote to one number and does not know sections exist. Sections from
-- different merchants are still refused: answering with both would mix two
-- businesses' data.

-- Sessions the platform runs for its own notifications sit on the same number
-- as the merchant's session and receive a copy of every message. Naming them
-- here keeps them out of the unknown-session path and stops every delivery
-- being processed twice.
create table if not exists public.whatsapp_ignored_sessions (
  session_id text primary key,
  reason text not null default 'platform_session',
  created_at timestamptz not null default now()
);

alter table public.whatsapp_ignored_sessions enable row level security;
revoke all on public.whatsapp_ignored_sessions from anon, authenticated;

-- The platform's own notification session on the Net Lite number.
insert into public.whatsapp_ignored_sessions (session_id, reason)
values ('sess_f3bf194bcfdb9e415fd7fde8ab9eb82c3996996f583d77df387fdd3059018bd6', 'platform_session')
on conflict (session_id) do nothing;
