create table if not exists public.merchant_issue_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  submitted_by uuid not null references auth.users(id) on delete restrict,
  issue_description text not null check (char_length(trim(issue_description)) between 5 and 5000),
  issue_location text not null check (char_length(trim(issue_location)) between 2 and 500),
  status text not null default 'open' check (status in ('open','in_progress','resolved')),
  created_at timestamptz not null default now()
);
create index if not exists merchant_issue_reports_created_at_idx
  on public.merchant_issue_reports (created_at desc);
create index if not exists merchant_issue_reports_tenant_id_idx
  on public.merchant_issue_reports (tenant_id);
alter table public.merchant_issue_reports enable row level security;
drop policy if exists "Merchants submit reports for own tenant" on public.merchant_issue_reports;
create policy "Merchants submit reports for own tenant"
  on public.merchant_issue_reports for insert to authenticated
  with check (
    tenant_id = (select public.current_tenant_id())
    and submitted_by = (select auth.uid())
    and not (select public.is_owner())
  );
drop policy if exists "Platform owner reads all issue reports" on public.merchant_issue_reports;
create policy "Platform owner reads all issue reports"
  on public.merchant_issue_reports for select to authenticated
  using ((select public.is_owner()));
grant insert, select on public.merchant_issue_reports to authenticated;
grant all on public.merchant_issue_reports to service_role;
