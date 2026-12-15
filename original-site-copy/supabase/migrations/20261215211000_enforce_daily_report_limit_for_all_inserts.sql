create or replace function public.enforce_merchant_issue_report_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.tenant_id::text, 0));

  if exists (
    select 1
    from public.merchant_issue_reports r
    where r.tenant_id = new.tenant_id
      and r.created_at > now() - interval '24 hours'
  ) then
    raise exception 'يمكنك إرسال بلاغ واحد فقط خلال 24 ساعة. حاول مرة أخرى لاحقًا.';
  end if;

  return new;
end;
$function$;

drop trigger if exists merchant_issue_reports_daily_limit on public.merchant_issue_reports;
create trigger merchant_issue_reports_daily_limit
before insert on public.merchant_issue_reports
for each row execute function public.enforce_merchant_issue_report_daily_limit();

revoke all on function public.enforce_merchant_issue_report_daily_limit() from public, anon, authenticated;
