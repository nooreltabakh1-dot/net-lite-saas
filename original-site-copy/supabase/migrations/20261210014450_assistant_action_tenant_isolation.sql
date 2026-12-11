-- Ensure privileged assistant execution cannot cross tenant boundaries.
DO $migration$
DECLARE
  v text := pg_get_functiondef('public.assistant_execute_action(uuid,boolean)'::regprocedure);
  old text;
BEGIN
  old := $old$DECLARE a public.assistant_actions; p jsonb; r jsonb; target uuid; affected integer; c public.customers; s public.subscriptions; i public.invoices; pkg public.packages;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant declaration pattern not found'; END IF;
  v := replace(v, old, $new$DECLARE a public.assistant_actions; p jsonb; r jsonb; target uuid; affected integer; tenant uuid := public.current_tenant_id(); c public.customers; s public.subscriptions; i public.invoices; pkg public.packages;$new$);

  old := $old$IF NOT public.is_tenant_admin() THEN RAISE EXCEPTION 'غير مسموح'; END IF;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant authorization pattern not found'; END IF;
  v := replace(v, old, $new$IF NOT public.is_tenant_admin() OR tenant IS NULL THEN RAISE EXCEPTION 'غير مسموح'; END IF;$new$);

  old := $old$INSERT INTO public.customers(name,whatsapp_number,renewal_number,notes,status,is_vip,auto_invoice,activated_at) VALUES(p->>'name',coalesce(p->>'whatsapp_number',''),coalesce(p->>'renewal_number',''),coalesce(p->>'notes',''),coalesce(p->>'status','reserved'),false,true,CASE WHEN p->>'status'='active' THEN now() ELSE NULL END) RETURNING id INTO target;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant create customer pattern not found'; END IF;
  v := replace(v, old, $new$INSERT INTO public.customers(tenant_id,name,whatsapp_number,renewal_number,notes,status,is_vip,auto_invoice,activated_at) VALUES(tenant,p->>'name',coalesce(p->>'whatsapp_number',''),coalesce(p->>'renewal_number',''),coalesce(p->>'notes',''),coalesce(p->>'status','reserved'),false,true,CASE WHEN p->>'status'='active' THEN now() ELSE NULL END) RETURNING id INTO target;$new$);

  old := $old$SELECT * INTO pkg FROM public.packages WHERE id=(p->>'package_id')::uuid AND is_active;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant package lookup pattern not found'; END IF;
  v := replace(v, old, $new$SELECT * INTO pkg FROM public.packages WHERE id=(p->>'package_id')::uuid AND tenant_id=tenant AND is_active;$new$);

  old := $old$INSERT INTO public.subscriptions(customer_id,package_id,package_type,package_name,size_gb,price,renewal_day,line_number,activation_number) VALUES(target,pkg.id,pkg.type,pkg.name,pkg.size_gb,pkg.price,(p->>'renewal_day')::smallint,coalesce(p->>'line_number',''),coalesce(p->>'activation_number',''));$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant create subscription pattern not found'; END IF;
  v := replace(v, old, $new$INSERT INTO public.subscriptions(tenant_id,customer_id,package_id,package_type,package_name,size_gb,price,renewal_day,line_number,activation_number) VALUES(tenant,target,pkg.id,pkg.type,pkg.name,pkg.size_gb,pkg.price,(p->>'renewal_day')::smallint,coalesce(p->>'line_number',''),coalesce(p->>'activation_number',''));$new$);

  old := $old$SELECT * INTO c FROM public.customers WHERE id=target FOR UPDATE;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant customer target lookup not found'; END IF;
  v := replace(v, old, $new$SELECT * INTO c FROM public.customers WHERE id=target AND tenant_id=tenant FOR UPDATE;$new$);

  old := $old$SELECT * INTO s FROM public.subscriptions WHERE id=target FOR UPDATE;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant subscription target lookup not found'; END IF;
  v := replace(v, old, $new$SELECT * INTO s FROM public.subscriptions WHERE id=target AND tenant_id=tenant FOR UPDATE;$new$);

  old := $old$INSERT INTO public.invoices(invoice_number,customer_id,subscription_id,amount,due_date,billing_period,payment_notes) VALUES('',(p->>'customer_id')::uuid,nullif(p->>'subscription_id','')::uuid,(p->>'amount')::numeric,(p->>'due_date')::date,nullif(p->>'billing_period','')::date,coalesce(p->>'payment_notes','')) RETURNING id INTO target;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant create invoice pattern not found'; END IF;
  v := replace(v, old, $new$IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id=(p->>'customer_id')::uuid AND tenant_id=tenant) THEN RAISE EXCEPTION 'العميل غير موجود في هذا النشاط'; END IF;
IF nullif(p->>'subscription_id','') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.subscriptions WHERE id=(p->>'subscription_id')::uuid AND tenant_id=tenant) THEN RAISE EXCEPTION 'الاشتراك غير موجود في هذا النشاط'; END IF;
INSERT INTO public.invoices(tenant_id,invoice_number,customer_id,subscription_id,amount,due_date,billing_period,payment_notes) VALUES(tenant,'',(p->>'customer_id')::uuid,nullif(p->>'subscription_id','')::uuid,(p->>'amount')::numeric,(p->>'due_date')::date,nullif(p->>'billing_period','')::date,coalesce(p->>'payment_notes','')) RETURNING id INTO target;$new$);

  old := $old$SELECT * INTO i FROM public.invoices WHERE id=target FOR UPDATE;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant invoice target lookup not found'; END IF;
  v := replace(v, old, $new$SELECT * INTO i FROM public.invoices WHERE id=target AND tenant_id=tenant FOR UPDATE;$new$);

  old := $old$SELECT * INTO pkg FROM public.packages WHERE id=target FOR UPDATE;$old$;
  IF position(old in v) = 0 THEN RAISE EXCEPTION 'assistant update package lookup not found'; END IF;
  v := replace(v, old, $new$SELECT * INTO pkg FROM public.packages WHERE id=target AND tenant_id=tenant FOR UPDATE;$new$);

  EXECUTE v;
END
$migration$;