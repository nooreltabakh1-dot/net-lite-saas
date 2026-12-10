alter table public.platform_subscription_requests
  alter column payment_method_id set not null,
  alter column proof_path set not null;

alter table public.platform_subscription_requests
  drop constraint if exists platform_subscription_requests_transfer_source_check;
alter table public.platform_subscription_requests
  add constraint platform_subscription_requests_transfer_source_check
  check (is_bank_transfer or length(btrim(transfer_from)) > 0);
