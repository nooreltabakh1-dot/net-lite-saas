-- Restore a platform backup file over the live data, in one transaction.
--
-- Everything here is service-role only: the Worker checks that the caller is the
-- platform owner (with aal2) before it calls in, exactly like the export path.
-- The function re-checks the actor against user_roles as a second lock.
--
-- Order of work, all inside a single transaction:
--   1. validate the file (format, schema version, every table present, row counts)
--   2. take an advisory lock so two restores can never overlap
--   3. write a safety copy of the current data into platform_restore_snapshots
--   4. clear the tables the file covers (dependent credential tables go with them)
--   5. load parent rows before child rows, with the FK constraints left switched on
--   6. verify counts per table, counts per tenant, and that nothing is orphaned
--   7. any error at any step raises, so the whole transaction rolls back untouched

create table if not exists public.platform_restore_snapshots (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid,
  kind text not null default 'pre_restore',
  size_bytes bigint not null,
  total_rows bigint not null,
  payload jsonb not null
);

create index if not exists platform_restore_snapshots_created_at_idx
  on public.platform_restore_snapshots (created_at desc);

alter table public.platform_restore_snapshots enable row level security;

drop policy if exists platform_restore_snapshots_owner_read on public.platform_restore_snapshots;
create policy platform_restore_snapshots_owner_read on public.platform_restore_snapshots
  for select to authenticated using (public.is_owner());

create table if not exists public.platform_restore_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null,
  actor uuid,
  source_exported_at timestamptz,
  source_rows bigint,
  restored_rows bigint,
  size_bytes bigint,
  snapshot_id uuid,
  error text,
  detail jsonb
);

create index if not exists platform_restore_runs_started_at_idx
  on public.platform_restore_runs (started_at desc);

alter table public.platform_restore_runs enable row level security;

drop policy if exists platform_restore_runs_owner_read on public.platform_restore_runs;
create policy platform_restore_runs_owner_read on public.platform_restore_runs
  for select to authenticated using (public.is_owner());

-- One list, used by the reader, the validator and the applier.
create or replace function public.platform_restore_tables()
returns text[]
language sql
immutable
as $function$
  select array['subscriptions', 'invoices', 'customers', 'tenant_assistant_threads', 'package_history', 'tenant_applications', 'tenant_settings', 'user_notifications', 'platform_subscription_requests', 'tenant_section_requests', 'platform_whatsapp_sends', 'tenant_account_deletion_jobs', 'assistant_recipients', 'packages', 'platform_audit_log', 'tenants', 'family_groups', 'whatsapp_incoming_messages', 'user_notification_event_keys', 'tenant_memberships', 'merchant_issue_reports', 'tenant_application_onboarding', 'invoice_skips', 'platform_revenue_entries', 'platform_feature_rollouts', 'platform_announcements', 'assistant_actions', 'platform_tenant_presence', 'notification_preferences', 'tenant_account_deletion_storage_items', 'user_roles', 'platform_plans', 'platform_subscriptions', 'merchant_price_links', 'platform_assistant_settings', 'platform_maintenance_settings', 'tenant_assistant_preferences', 'platform_payment_methods', 'platform_settings', 'platform_billing_settings', 'account_access_support_messages', 'platform_whatsapp_templates', 'account_assistant_settings', 'assistant_settings', 'allowed_emails', 'platform_card_payments', 'app_settings', 'invoice_image_cleanup_queue', 'platform_maintenance_exemptions', 'platform_release_settings', 'platform_assistant_logs', 'tenant_backup_state', 'tenant_access_epoch']::text[];
$function$;

-- Parent rows first, so the FK constraints can stay switched on during the load.
create or replace function public.platform_restore_order()
returns text[]
language sql
immutable
as $function$
  select array['account_access_support_messages', 'account_assistant_settings', 'allowed_emails', 'app_settings', 'assistant_actions', 'assistant_recipients', 'assistant_settings', 'packages', 'platform_announcements', 'platform_assistant_logs', 'platform_assistant_settings', 'platform_audit_log', 'platform_billing_settings', 'platform_card_payments', 'platform_feature_rollouts', 'platform_maintenance_exemptions', 'platform_maintenance_settings', 'platform_payment_methods', 'platform_plans', 'platform_release_settings', 'platform_revenue_entries', 'platform_settings', 'platform_whatsapp_templates', 'tenants', 'customers', 'family_groups', 'invoice_image_cleanup_queue', 'invoice_skips', 'merchant_issue_reports', 'merchant_price_links', 'notification_preferences', 'package_history', 'platform_subscription_requests', 'platform_subscriptions', 'platform_tenant_presence', 'platform_whatsapp_sends', 'subscriptions', 'tenant_access_epoch', 'tenant_account_deletion_jobs', 'tenant_account_deletion_storage_items', 'tenant_application_onboarding', 'tenant_applications', 'tenant_assistant_preferences', 'tenant_assistant_threads', 'tenant_backup_state', 'tenant_memberships', 'tenant_section_requests', 'tenant_settings', 'user_notification_event_keys', 'user_notifications', 'user_roles', 'whatsapp_incoming_messages', 'invoices']::text[];
$function$;

-- Reads a backup file and says what is inside it, without touching anything.
create or replace function public.platform_restore_validate(p_payload jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_tables constant text[] := public.platform_restore_tables();
  v_meta jsonb := p_payload -> 'meta';
  v_name text;
  v_expected bigint;
  v_summary jsonb;
  v_missing text[] := array[]::text[];
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'الملف غير صالح: مش ملف نسخة';
  end if;
  if v_meta is null or jsonb_typeof(v_meta) <> 'object' then
    raise exception 'الملف ناقص: مفيش بيانات النسخة (meta)';
  end if;
  if coalesce(v_meta ->> 'format', '') <> 'net-lite-platform-backup' then
    raise exception 'الملف مش نسخة من نت لايت';
  end if;
  if coalesce(v_meta ->> 'schema_version', '') <> '1' then
    raise exception 'إصدار النسخة غير مدعوم: %', coalesce(v_meta ->> 'schema_version', 'مش مذكور');
  end if;
  if jsonb_typeof(p_payload -> 'tables') is distinct from 'object' then
    raise exception 'الملف ناقص: مفيش جداول';
  end if;

  foreach v_name in array v_tables loop
    if jsonb_typeof(p_payload -> 'tables' -> v_name) is distinct from 'array' then
      v_missing := v_missing || v_name;
      continue;
    end if;
    v_expected := coalesce((v_meta -> 'tables' ->> v_name)::bigint, -1);
    if v_expected < 0 then
      raise exception 'الملف ناقص: عدد صفوف % مش مذكور', v_name;
    end if;
    if v_expected <> jsonb_array_length(p_payload -> 'tables' -> v_name) then
      raise exception 'عدد صفوف % في الملف (%) مش مطابق للعدد المكتوب فيه (%)',
        v_name, jsonb_array_length(p_payload -> 'tables' -> v_name), v_expected;
    end if;
  end loop;

  if array_length(v_missing, 1) is not null then
    raise exception 'الملف ناقص جداول: %', array_to_string(v_missing, '، ');
  end if;

  v_summary := jsonb_build_object(
    'ok', true,
    'exported_at', v_meta ->> 'exported_at',
    'schema_version', v_meta ->> 'schema_version',
    'total_rows', coalesce((v_meta ->> 'total_rows')::bigint, 0),
    'tables', jsonb_array_length(v_tables),
    'tenants', jsonb_array_length(p_payload -> 'tables' -> 'tenants'),
    'customers', jsonb_array_length(p_payload -> 'tables' -> 'customers'),
    'lines', jsonb_array_length(p_payload -> 'tables' -> 'subscriptions'),
    'invoices', jsonb_array_length(p_payload -> 'tables' -> 'invoices'),
    'packages', jsonb_array_length(p_payload -> 'tables' -> 'packages'),
    'family_groups', jsonb_array_length(p_payload -> 'tables' -> 'family_groups'),
    'accounts', jsonb_array_length(coalesce(p_payload -> 'merchant_accounts', '[]'::jsonb))
  );
  return v_summary;
end;
$function$;

create or replace function public.platform_restore_apply(p_payload jsonb, p_confirm text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
set statement_timeout = '300s'
as $function$
declare
  v_tables constant text[] := public.platform_restore_tables();
  v_order constant text[] := public.platform_restore_order();
  v_meta jsonb;
  v_name text;
  v_rows jsonb;
  v_cols text;
  v_expected bigint;
  v_actual bigint;
  v_total bigint := 0;
  v_counts jsonb := '{}'::jsonb;
  v_snapshot jsonb;
  v_snapshot_id uuid;
  v_run_id uuid;
  v_bad bigint;
  v_cleared text[];
  v_tenants jsonb;
  v_seq bigint;
begin
  if coalesce(btrim(p_confirm), '') <> 'استرجاع' then
    raise exception 'اكتب كلمة «استرجاع» للتأكيد';
  end if;

  if not exists (select 1 from public.user_roles ur where ur.user_id = p_actor and ur.role = 'owner') then
    raise exception 'غير مصرح';
  end if;

  -- Two restores must never overlap.
  if not pg_try_advisory_xact_lock(hashtext('net_lite_platform_restore')) then
    raise exception 'في عملية رفع شغالة دلوقتي. استنى لما تخلص وبعدها جرّب تاني.';
  end if;

  -- Same checks the preview did, repeated on the server.
  perform public.platform_restore_validate(p_payload);
  v_meta := p_payload -> 'meta';

  insert into public.platform_restore_runs (status, actor, source_exported_at, source_rows, size_bytes)
  values ('running', p_actor, nullif(v_meta ->> 'exported_at', '')::timestamptz,
          coalesce((v_meta ->> 'total_rows')::bigint, 0), length(p_payload::text))
  returning id into v_run_id;

  -- Safety copy of the current state, kept with the restore it belongs to.
  v_snapshot := public.platform_backup_dump();
  insert into public.platform_restore_snapshots (created_by, size_bytes, total_rows, payload)
  values (p_actor, length(v_snapshot::text), coalesce((v_snapshot -> 'meta' ->> 'total_rows')::bigint, 0), v_snapshot)
  returning id into v_snapshot_id;

  delete from public.platform_restore_snapshots
  where id not in (
    select id from public.platform_restore_snapshots order by created_at desc limit 3
  );

  -- Tables that hang off the ones being replaced are cleared with them; say which.
  select array_agg(distinct c.relname order by c.relname) into v_cleared
  from pg_constraint con
  join pg_class c on c.oid = con.conrelid
  join pg_namespace n on n.oid = c.relnamespace
  where con.contype = 'f'
    and n.nspname = 'public'
    and c.relname <> all (v_tables)
    and con.confrelid in (select to_regclass('public.' || quote_ident(t)) from unnest(v_tables) t);

  foreach v_name in array coalesce(v_cleared, array[]::text[]) loop
    execute format('alter table public.%I disable trigger user', v_name);
  end loop;
  foreach v_name in array v_tables loop
    execute format('alter table public.%I disable trigger user', v_name);
  end loop;

  execute 'truncate ' || (select string_agg(format('public.%I', t), ', ') from unnest(v_tables) t) || ' cascade';

  foreach v_name in array v_order loop
    v_rows := p_payload -> 'tables' -> v_name;
    if v_rows is null or jsonb_array_length(v_rows) = 0 then
      v_counts := v_counts || jsonb_build_object(v_name, 0);
      continue;
    end if;

    -- Columns the backup deliberately leaves out, but the schema requires.
    if v_name = 'merchant_price_links' then
      select jsonb_agg(r || jsonb_build_object('token', 'restored-' || coalesce(r ->> 'user_id', gen_random_uuid()::text)))
        into v_rows from jsonb_array_elements(v_rows) r;
    elsif v_name = 'tenant_applications' then
      select jsonb_agg(
               case when nullif(r ->> 'push_registration_token_expires_at', '') is not null
                    then r || jsonb_build_object(
                           'push_registration_token_hash',
                           md5(coalesce(r ->> 'id', 'x')) || md5(coalesce(r ->> 'id', 'y')))
                    else r end)
        into v_rows from jsonb_array_elements(v_rows) r;
    end if;

    select string_agg(format('%I', c), ', ') into v_cols
    from (select distinct jsonb_object_keys(r) as c from jsonb_array_elements(v_rows) r) s;

    execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)',
                   v_name, v_cols, v_cols, v_name)
      using v_rows;

    v_total := v_total + jsonb_array_length(v_rows);
    v_counts := v_counts || jsonb_build_object(v_name, jsonb_array_length(v_rows));
  end loop;

  foreach v_name in array v_tables loop
    execute format('alter table public.%I enable trigger user', v_name);
  end loop;
  foreach v_name in array coalesce(v_cleared, array[]::text[]) loop
    execute format('alter table public.%I enable trigger user', v_name);
  end loop;

  -- Row counts per table against the file.
  foreach v_name in array v_tables loop
    v_expected := coalesce((v_meta -> 'tables' ->> v_name)::bigint, 0);
    execute format('select count(*) from public.%I', v_name) into v_actual;
    if v_actual <> v_expected then
      raise exception 'التحقق فشل في %: فيه % صف بدل %. رجعت كل حاجة زي ما كانت.', v_name, v_actual, v_expected;
    end if;
  end loop;

  -- Counts per tenant, both directions.
  select count(*) into v_bad from (
    (select coalesce(r ->> 'tenant_id', '') tid, count(*) n from jsonb_array_elements(p_payload -> 'tables' -> 'customers') r group by 1
     except
     select coalesce(tenant_id::text, ''), count(*) from public.customers group by 1)
    union all
    (select coalesce(tenant_id::text, ''), count(*) from public.customers group by 1
     except
     select coalesce(r ->> 'tenant_id', '') tid, count(*) n from jsonb_array_elements(p_payload -> 'tables' -> 'customers') r group by 1)
  ) x;
  if v_bad > 0 then
    raise exception 'التحقق فشل: أعداد العملاء لكل نشاط مختلفة. رجعت كل حاجة زي ما كانت.';
  end if;

  select count(*) into v_bad from (
    (select coalesce(r ->> 'tenant_id', '') tid, count(*) n from jsonb_array_elements(p_payload -> 'tables' -> 'subscriptions') r group by 1
     except
     select coalesce(tenant_id::text, ''), count(*) from public.subscriptions group by 1)
    union all
    (select coalesce(tenant_id::text, ''), count(*) from public.subscriptions group by 1
     except
     select coalesce(r ->> 'tenant_id', '') tid, count(*) n from jsonb_array_elements(p_payload -> 'tables' -> 'subscriptions') r group by 1)
  ) x;
  if v_bad > 0 then
    raise exception 'التحقق فشل: أعداد الخطوط لكل نشاط مختلفة. رجعت كل حاجة زي ما كانت.';
  end if;

  select count(*) into v_bad from (
    (select coalesce(r ->> 'tenant_id', '') tid, count(*) n from jsonb_array_elements(p_payload -> 'tables' -> 'invoices') r group by 1
     except
     select coalesce(tenant_id::text, ''), count(*) from public.invoices group by 1)
    union all
    (select coalesce(tenant_id::text, ''), count(*) from public.invoices group by 1
     except
     select coalesce(r ->> 'tenant_id', '') tid, count(*) n from jsonb_array_elements(p_payload -> 'tables' -> 'invoices') r group by 1)
  ) x;
  if v_bad > 0 then
    raise exception 'التحقق فشل: أعداد الفواتير لكل نشاط مختلفة. رجعت كل حاجة زي ما كانت.';
  end if;

  -- Nothing may be left pointing at a row that is not there.
  select count(*) into v_bad from public.customers c
   where c.tenant_id is not null and not exists (select 1 from public.tenants t where t.id = c.tenant_id);
  if v_bad > 0 then
    raise exception 'التحقق فشل: % عميل من غير نشاط. رجعت كل حاجة زي ما كانت.', v_bad;
  end if;

  select count(*) into v_bad from public.subscriptions s
   where not exists (select 1 from public.customers c where c.id = s.customer_id);
  if v_bad > 0 then
    raise exception 'التحقق فشل: % خط من غير عميل. رجعت كل حاجة زي ما كانت.', v_bad;
  end if;

  select count(*) into v_bad from public.invoices i
   where not exists (select 1 from public.customers c where c.id = i.customer_id);
  if v_bad > 0 then
    raise exception 'التحقق فشل: % فاتورة من غير عميل. رجعت كل حاجة زي ما كانت.', v_bad;
  end if;

  select count(*) into v_bad
  from public.invoices i join public.customers c on c.id = i.customer_id
  where c.tenant_id is distinct from i.tenant_id;
  if v_bad > 0 then
    raise exception 'التحقق فشل: % فاتورة مربوطة بعميل من نشاط تاني. رجعت كل حاجة زي ما كانت.', v_bad;
  end if;

  -- New invoices must not reuse a number that came back in the file.
  if to_regclass('public.invoice_seq') is not null then
    select coalesce(max((split_part(invoice_number, '-', 3))::bigint), 1000) into v_seq
    from public.invoices
    where split_part(invoice_number, '-', 3) ~ '^[0-9]+$';
    perform setval('public.invoice_seq', greatest(v_seq, 1001), true);
  end if;

  select jsonb_agg(jsonb_build_object(
           'name', t.name,
           'customers', (select count(*) from public.customers c where c.tenant_id = t.id),
           'lines', (select count(*) from public.subscriptions s where s.tenant_id = t.id),
           'invoices', (select count(*) from public.invoices i where i.tenant_id = t.id)
         ) order by t.name)
    into v_tenants
  from public.tenants t;

  update public.platform_restore_runs
     set status = 'success', finished_at = now(), restored_rows = v_total, snapshot_id = v_snapshot_id,
         detail = jsonb_build_object('tables', v_counts, 'tenants', v_tenants, 'cleared_tables', to_jsonb(coalesce(v_cleared, array[]::text[])))
   where id = v_run_id;

  return jsonb_build_object(
    'ok', true,
    'run_id', v_run_id,
    'snapshot_id', v_snapshot_id,
    'rows', v_total,
    'tables', v_counts,
    'tenants', coalesce(v_tenants, '[]'::jsonb),
    'cleared_tables', to_jsonb(coalesce(v_cleared, array[]::text[])),
    'exported_at', v_meta ->> 'exported_at'
  );
end;
$function$;

revoke all on function public.platform_restore_validate(jsonb) from public;
revoke all on function public.platform_restore_apply(jsonb, text, uuid) from public;
revoke all on function public.platform_restore_tables() from public;
revoke all on function public.platform_restore_order() from public;
grant execute on function public.platform_restore_validate(jsonb) to service_role;
grant execute on function public.platform_restore_apply(jsonb, text, uuid) to service_role;
grant execute on function public.platform_restore_tables() to service_role;
grant execute on function public.platform_restore_order() to service_role;

grant select on public.platform_restore_snapshots to authenticated;
grant select on public.platform_restore_runs to authenticated;
grant all on public.platform_restore_snapshots to service_role;
grant all on public.platform_restore_runs to service_role;
