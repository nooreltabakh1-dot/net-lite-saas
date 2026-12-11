-- Scope backup matching and writes to the platform owner's active tenant.
DO $migration$
DECLARE v text := pg_get_functiondef('public.import_backup_internal(jsonb)'::regprocedure); old text;
BEGIN
  old := $old$declare
  r jsonb; legacy text; new_id uuid; existing uuid; v_parent text;
  pkg_map jsonb := '{}'; cust_map jsonb := '{}'; sub_map jsonb := '{}';$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'import declaration pattern not found'; END IF;
  v := replace(v,old,$new$declare
  r jsonb; legacy text; new_id uuid; existing uuid; v_parent text; tenant uuid := public.current_tenant_id();
  pkg_map jsonb := '{}'; cust_map jsonb := '{}'; sub_map jsonb := '{}';$new$);
  old := $old$begin
  -- Packages$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'import begin pattern not found'; END IF;
  v := replace(v,old,$new$begin
  IF tenant IS NULL OR NOT public.is_owner() THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  -- Packages$new$);
  old := $old$from public.packages
      where (legacy is not null and (legacy_id = legacy or id::text = legacy)) limit 1;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'package legacy lookup not found'; END IF;
  v := replace(v,old,$new$from public.packages
      where tenant_id = tenant AND (legacy is not null and (legacy_id = legacy or id::text = legacy)) limit 1;$new$);
  old := $old$from public.packages
        where name = coalesce(r->>'name','') and size_gb = coalesce(nl_num(r->>'size_gb'),0)
          and price = coalesce(nl_num(r->>'price'),0) and legacy_id is null limit 1;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'package duplicate lookup not found'; END IF;
  v := replace(v,old,$new$from public.packages
        where tenant_id = tenant AND name = coalesce(r->>'name','') and size_gb = coalesce(nl_num(r->>'size_gb'),0)
          and price = coalesce(nl_num(r->>'price'),0) and legacy_id is null limit 1;$new$);
  old := $old$select id into existing from public.family_groups where group_number = v_num;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'group lookup not found'; END IF;
  v := replace(v,old,$new$select id into existing from public.family_groups where tenant_id = tenant AND group_number = v_num;$new$);
  old := $old$where id = existing and (legacy_id is null or legacy_id is not distinct from nullif(r->>'id',''));$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'group update scope not found'; END IF;
  v := replace(v,old,$new$where id = existing and tenant_id = tenant and (legacy_id is null or legacy_id is not distinct from nullif(r->>'id',''));$new$);
  old := $old$from public.customers
      where legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'customer legacy lookup not found'; END IF;
  v := replace(v,old,$new$from public.customers
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;$new$);
  old := $old$from public.customers
        where legacy_id is null and lower(trim(name)) = lower(trim(coalesce(r->>'name','')))
          and whatsapp_number = r->>'whatsapp_number' limit 1;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'customer duplicate lookup not found'; END IF;
  v := replace(v,old,$new$from public.customers
        where tenant_id = tenant AND legacy_id is null and lower(trim(name)) = lower(trim(coalesce(r->>'name','')))
          and whatsapp_number = r->>'whatsapp_number' limit 1;$new$);
  old := $old$update public.customers set legacy_id = legacy where id = existing;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'customer legacy update not found'; END IF;
  v := replace(v,old,$new$update public.customers set legacy_id = legacy where id = existing AND tenant_id = tenant;$new$);
  old := $old$from public.customers where id::text = r->>'customer_id' or legacy_id = r->>'customer_id' limit 1;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'customer id lookup not found'; END IF;
  v := replace(v,old,$new$from public.customers where tenant_id = tenant AND (id::text = r->>'customer_id' or legacy_id = r->>'customer_id') limit 1;$new$);
  old := $old$from public.subscriptions
      where legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'subscription legacy lookup not found'; END IF;
  v := replace(v,old,$new$from public.subscriptions
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;$new$);
  old := $old$(select id from public.packages where id::text = r->>'package_id')$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'subscription package lookup not found'; END IF;
  v := replace(v,old,$new$(select id from public.packages where id::text = r->>'package_id' AND tenant_id = tenant)$new$);
  old := $old$where c.legacy_id is not null and coalesce(cust_family->>c.legacy_id,'') <> ''
    and not exists (select 1 from public.subscriptions s where s.customer_id = c.id)$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'customer family note scope not found'; END IF;
  v := replace(v,old,$new$where c.tenant_id = tenant AND c.legacy_id is not null and coalesce(cust_family->>c.legacy_id,'') <> ''
    and not exists (select 1 from public.subscriptions s where s.customer_id = c.id AND s.tenant_id = tenant)$new$);
  old := $old$from public.invoices
      where legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'invoice legacy lookup not found'; END IF;
  v := replace(v,old,$new$from public.invoices
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;$new$);
  old := $old$from public.subscriptions where id::text = r->>'subscription_id' or legacy_id = r->>'subscription_id' limit 1;$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'invoice subscription lookup not found'; END IF;
  v := replace(v,old,$new$from public.subscriptions where tenant_id = tenant AND (id::text = r->>'subscription_id' or legacy_id = r->>'subscription_id') limit 1;$new$);
  old := $old$from public.invoices where subscription_id = v_sub and billing_period = v_period)$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'invoice cycle duplicate lookup not found'; END IF;
  v := replace(v,old,$new$from public.invoices where tenant_id = tenant AND subscription_id = v_sub and billing_period = v_period)$new$);
  old := $old$exists (select 1 from public.invoices where invoice_number = v_num)$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'invoice number lookup not found'; END IF;
  v := replace(v,old,$new$exists (select 1 from public.invoices where tenant_id = tenant AND invoice_number = v_num)$new$);
  old := $old$(select renewal_day from public.subscriptions where id = v_sub)$old$;
  IF position(old in v)=0 THEN RAISE EXCEPTION 'subscription renewal lookup not found'; END IF;
  v := replace(v,old,$new$(select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant)$new$);
  EXECUTE v;
END
$migration$;