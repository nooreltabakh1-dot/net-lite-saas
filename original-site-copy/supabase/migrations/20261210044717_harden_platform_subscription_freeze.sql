alter table public.platform_subscription_requests
  add column if not exists merchant_note text not null default '';

alter table public.platform_subscription_requests
  drop constraint if exists platform_subscription_requests_proof_path_tenant_check;
alter table public.platform_subscription_requests
  add constraint platform_subscription_requests_proof_path_tenant_check
  check (proof_path is null or proof_path like tenant_id::text || '/%');

create unique index if not exists platform_subscription_requests_one_pending_per_tenant
  on public.platform_subscription_requests(tenant_id)
  where status = 'pending';

do $$
declare t text;
begin
  foreach t in array array[
    'customers','subscriptions','invoices','invoice_skips','packages','family_groups',
    'package_history','tenant_settings','whatsapp_messages','assistant_actions',
    'assistant_recipients','assistant_settings','tenant_assistant_threads','tenant_memberships'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trg_platform_subscription_write_guard on public.%I', t);
      execute format('create trigger trg_platform_subscription_write_guard before insert or update or delete on public.%I for each row execute function public.guard_tenant_writes_for_platform_subscription()', t);
    end if;
  end loop;
end $$;

do $$
begin
  if not exists (select 1 from cron.job where jobname = 'expire-platform-subscriptions') then
    perform cron.schedule(
      'expire-platform-subscriptions',
      '*/15 * * * *',
      $job$update public.platform_subscriptions set status = 'expired', updated_at = now() where status = 'active' and ends_at <= now();$job$
    );
  end if;
end $$;
