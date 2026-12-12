-- Require complete line details whenever a merchant creates a customer or booking.
-- Customer + subscription are inserted atomically so the app cannot leave a partial customer behind.

CREATE OR REPLACE FUNCTION public.create_customer_with_subscription(
  p_name text,
  p_whatsapp_number text,
  p_renewal_number text,
  p_notes text,
  p_status text,
  p_is_vip boolean,
  p_package_id uuid,
  p_activation_number text,
  p_family_number text,
  p_renewal_day smallint
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_id();
  v_customer_id uuid;
  v_package public.packages;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_tenant_admin() OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'غير مسموح';
  END IF;

  IF nullif(btrim(p_name), '') IS NULL THEN
    RAISE EXCEPTION 'اسم العميل مطلوب';
  END IF;
  IF coalesce(p_status, '') NOT IN ('active', 'reserved') THEN
    RAISE EXCEPTION 'حالة العميل غير صالحة';
  END IF;
  IF p_package_id IS NULL THEN
    RAISE EXCEPTION 'اختر الباقة قبل حفظ العميل';
  END IF;
  IF nullif(btrim(p_activation_number), '') IS NULL THEN
    RAISE EXCEPTION 'رقم التفعيل مطلوب قبل حفظ العميل';
  END IF;
  IF nullif(btrim(p_family_number), '') IS NULL THEN
    RAISE EXCEPTION 'رقم المجموعة العائلية / Emerald مطلوب قبل حفظ العميل';
  END IF;
  IF p_renewal_day IS NULL OR p_renewal_day NOT IN (1, 15) THEN
    RAISE EXCEPTION 'حدد موعد التجديد يوم 1 أو 15';
  END IF;

  SELECT *
  INTO v_package
  FROM public.packages
  WHERE id = p_package_id
    AND tenant_id = v_tenant
    AND is_active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الباقة غير موجودة أو غير نشطة';
  END IF;

  INSERT INTO public.customers(
    tenant_id, name, whatsapp_number, renewal_number, notes,
    status, is_vip, auto_invoice, activated_at
  )
  VALUES (
    v_tenant, btrim(p_name), coalesce(btrim(p_whatsapp_number), ''),
    coalesce(btrim(p_renewal_number), ''), coalesce(btrim(p_notes), ''),
    p_status, coalesce(p_is_vip, false), true,
    CASE WHEN p_status = 'active' THEN now() ELSE NULL END
  )
  RETURNING id INTO v_customer_id;

  INSERT INTO public.subscriptions(
    tenant_id, customer_id, package_id, renewal_day,
    activation_number, family_number, activation_date
  )
  VALUES (
    v_tenant, v_customer_id, v_package.id, p_renewal_day,
    btrim(p_activation_number), btrim(p_family_number),
    CASE WHEN p_status = 'active' THEN public.cairo_today() ELSE NULL END
  );

  RETURN v_customer_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_customer_with_subscription(text, text, text, text, text, boolean, uuid, text, text, smallint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_customer_with_subscription(text, text, text, text, text, boolean, uuid, text, text, smallint) TO authenticated;

-- The assistant RPC is privileged, so enforce the same required fields again
-- at execution time rather than relying only on the AI request schema.
DO $migration$
DECLARE
  v text := pg_get_functiondef('public.assistant_execute_action(uuid,boolean)'::regprocedure);
  old text;
BEGIN
  old := $old$ELSIF a.kind='create_customer' THEN
INSERT INTO public.customers(tenant_id,name,whatsapp_number,renewal_number,notes,status,is_vip,auto_invoice,activated_at) VALUES(tenant,p->>'name',coalesce(p->>'whatsapp_number',''),coalesce(p->>'renewal_number',''),coalesce(p->>'notes',''),coalesce(p->>'status','reserved'),false,true,CASE WHEN p->>'status'='active' THEN now() ELSE NULL END) RETURNING id INTO target;$old$;

  IF position(old in v) = 0 THEN
    RAISE EXCEPTION 'assistant create-customer insert pattern not found';
  END IF;

  v := replace(v, old, $new$ELSIF a.kind='create_customer' THEN
IF nullif(btrim(p->>'name'), '') IS NULL THEN RAISE EXCEPTION 'اسم العميل مطلوب'; END IF;
IF nullif(btrim(p->>'package_id'), '') IS NULL THEN RAISE EXCEPTION 'اختر الباقة قبل إضافة العميل'; END IF;
IF nullif(btrim(p->>'activation_number'), '') IS NULL THEN RAISE EXCEPTION 'رقم التفعيل مطلوب قبل إضافة العميل'; END IF;
IF nullif(btrim(p->>'family_number'), '') IS NULL THEN RAISE EXCEPTION 'رقم المجموعة العائلية / Emerald مطلوب قبل إضافة العميل'; END IF;
IF coalesce(p->>'renewal_day', '') NOT IN ('1', '15') THEN RAISE EXCEPTION 'حدد موعد التجديد يوم 1 أو 15'; END IF;
INSERT INTO public.customers(tenant_id,name,whatsapp_number,renewal_number,notes,status,is_vip,auto_invoice,activated_at) VALUES(tenant,p->>'name',coalesce(p->>'whatsapp_number',''),coalesce(p->>'renewal_number',''),coalesce(p->>'notes',''),coalesce(p->>'status','reserved'),false,true,CASE WHEN p->>'status'='active' THEN now() ELSE NULL END) RETURNING id INTO target;$new$);

  old := $old$INSERT INTO public.subscriptions(tenant_id,customer_id,package_id,package_type,package_name,size_gb,price,renewal_day,line_number,activation_number) VALUES(tenant,target,pkg.id,pkg.type,pkg.name,pkg.size_gb,pkg.price,(p->>'renewal_day')::smallint,coalesce(p->>'line_number',''),coalesce(p->>'activation_number',''));$old$;

  IF position(old in v) = 0 THEN
    RAISE EXCEPTION 'assistant create-subscription insert pattern not found';
  END IF;

  v := replace(v, old, $new$INSERT INTO public.subscriptions(tenant_id,customer_id,package_id,package_type,package_name,size_gb,price,renewal_day,activation_number,family_number,activation_date) VALUES(tenant,target,pkg.id,pkg.type,pkg.name,pkg.size_gb,pkg.price,(p->>'renewal_day')::smallint,btrim(p->>'activation_number'),btrim(p->>'family_number'),CASE WHEN p->>'status'='active' THEN public.cairo_today() ELSE NULL END);$new$);

  EXECUTE v;
END
$migration$;
