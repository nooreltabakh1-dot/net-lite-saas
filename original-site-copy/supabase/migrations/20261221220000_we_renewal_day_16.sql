-- WE lines renew on the 1st and the 16th; Etisalat lines keep the 1st and the 15th.
--
-- renewal_day stays a single column. The brand rule cannot be enforced by a CHECK constraint,
-- because it depends on the tenant, so it is enforced by a BEFORE trigger on subscriptions that
-- reads the tenant's slug: a WE tenant (slug starting with "we-", the same signal the section
-- theming uses) accepts 1 or 16, every other tenant accepts 1 or 15. The global CHECK is widened
-- to 1, 15 and 16 so that day 16 can be stored at all; the trigger is what decides who may use it.
-- Nothing in the app can bypass the trigger, and a tenant_id change on an existing row re-checks it.
--
-- Every derived date keeps its existing pattern, only the anchor day moves:
--   invoice issue day  = renewal day - 3   (15 -> 12th, 16 -> 13th, 1 -> 28th of the previous month)
--   payment deadline   = renewal day - 1 at 16:00 Cairo (15 -> 14th, 16 -> 15th, 1 -> month end)
--   cycle boundary     = the 16th onward is the day-16 cycle for WE, the 15th onward for Etisalat.

create or replace function public.nl_tenant_renewal_days(p_tenant_id uuid)
returns integer[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1 from public.tenants t
      where t.id = p_tenant_id and left(coalesce(t.slug, ''), 3) = 'we-'
    ) then array[1, 16]
    else array[1, 15]
  end;
$$;

comment on function public.nl_tenant_renewal_days(uuid) is
  'Renewal days of the tenant''s brand: [1,16] for a WE tenant (slug "we-..."), [1,15] for Etisalat.';

revoke all on function public.nl_tenant_renewal_days(uuid) from public, anon;
grant execute on function public.nl_tenant_renewal_days(uuid) to authenticated, service_role;

create or replace function public.subscriptions_guard_renewal_day()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer[] := public.nl_tenant_renewal_days(NEW.tenant_id);
begin
  if NEW.renewal_day is null or not (NEW.renewal_day = any (v_days)) then
    raise exception 'موعد التجديد لهذا النشاط يجب أن يكون يوم %', array_to_string(v_days, ' أو ')
      using errcode = '23514';
  end if;
  return NEW;
end;
$$;

drop trigger if exists subscriptions_guard_renewal_day_trg on public.subscriptions;
create trigger subscriptions_guard_renewal_day_trg
before insert or update of renewal_day, tenant_id on public.subscriptions
for each row execute function public.subscriptions_guard_renewal_day();

alter table public.subscriptions drop constraint if exists subscriptions_renewal_day_check;
alter table public.subscriptions
  add constraint subscriptions_renewal_day_check check (renewal_day = any (array[1, 15, 16]));

CREATE OR REPLACE FUNCTION public.payment_deadline(p_issue date, p_renewal_day integer)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
SELECT ((CASE WHEN p_renewal_day IN (15, 16) THEN date_trunc('month', p_issue)::date + (p_renewal_day - 2) ELSE (date_trunc('month', p_issue) + interval '1 month - 1 day')::date END)::timestamp + interval '16 hours') AT TIME ZONE 'Africa/Cairo';
$function$;


CREATE OR REPLACE FUNCTION public.nl_invoice_deadline(p_payment_deadline_at timestamp with time zone, p_billing_period date, p_renewal_day integer, p_due_date date)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
 SELECT CASE
 WHEN p_payment_deadline_at IS NOT NULL THEN p_payment_deadline_at
 WHEN p_billing_period IS NOT NULL THEN
   -- The deadline is the day before the renewal date, so it is the day before the billing period.
   public.nl_cairo_deadline(p_billing_period - 1)
 WHEN p_renewal_day IS NOT NULL THEN
 public.nl_cairo_deadline(
 CASE
 WHEN p_renewal_day IN (15, 16) THEN
 (date_trunc('month', p_due_date)::date + (p_renewal_day - 2))
 ELSE
 (date_trunc('month', p_due_date)::date + interval '1 month' - interval '1 day')::date
 END
 )
 ELSE
 public.nl_cairo_deadline(p_due_date)
 END;
$function$;

CREATE OR REPLACE FUNCTION public.invoice_issue_date(p_period date)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when extract(day from p_period)::int in (15, 16) then p_period - 3
    else ((date_trunc('month', p_period) - interval '1 month')::date + 27)
  end
$function$;


CREATE OR REPLACE FUNCTION public.invoice_set_payment_deadline()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE v_day integer; v_issue date;
BEGIN
IF TG_OP = 'INSERT' OR NEW.billing_period IS DISTINCT FROM OLD.billing_period OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id OR NEW.due_date IS DISTINCT FROM OLD.due_date THEN
IF NEW.subscription_id IS NOT NULL THEN SELECT renewal_day INTO v_day FROM public.subscriptions WHERE id = NEW.subscription_id AND customer_id = NEW.customer_id; IF NOT FOUND THEN RAISE EXCEPTION 'الخط غير تابع لهذا العميل'; END IF; END IF;
IF NEW.billing_period IS NOT NULL THEN
IF NOT (extract(day from NEW.billing_period)::int = ANY (public.nl_tenant_renewal_days(NEW.tenant_id))) OR (v_day IS NOT NULL AND v_day <> extract(day from NEW.billing_period)) THEN RAISE EXCEPTION 'دورة التجديد لا تطابق مجموعة الخط'; END IF;
v_day := extract(day from NEW.billing_period); v_issue := public.invoice_issue_date(NEW.billing_period);
ELSE v_issue := NEW.due_date; END IF;
NEW.payment_deadline_at := CASE WHEN v_day IS NOT NULL THEN public.payment_deadline(v_issue,v_day) ELSE (NEW.due_date::timestamp + interval '16 hours') AT TIME ZONE 'Africa/Cairo' END;
END IF;
RETURN NEW;
END; $function$;


CREATE OR REPLACE FUNCTION public.generate_invoices(p_period date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  n integer;
  tenant uuid := public.current_tenant_id();
BEGIN
  IF NOT public.is_tenant_admin() OR tenant IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;
  IF NOT (extract(day from p_period)::int = ANY (public.nl_tenant_renewal_days(tenant))) THEN
    RAISE EXCEPTION 'موعد التجديد لهذا النشاط يجب أن يكون يوم %', array_to_string(public.nl_tenant_renewal_days(tenant), ' أو ');
  END IF;
  INSERT INTO public.invoices(tenant_id, customer_id, subscription_id, amount, billing_period, invoice_date, due_date)
  SELECT tenant, s.customer_id, s.id, s.price, p_period, public.cairo_today(), public.invoice_issue_date(p_period)
  FROM public.subscriptions s
  JOIN public.customers c ON c.id = s.customer_id AND c.tenant_id = tenant
  WHERE s.tenant_id = tenant
    AND s.status = 'active'
    AND c.status IN ('active','reserved')
    AND c.auto_invoice
    AND s.renewal_day = extract(day from p_period)
    AND (s.activation_date IS NULL OR s.activation_date <= p_period)
    AND NOT EXISTS (
      SELECT 1 FROM public.invoice_skips k
      WHERE k.tenant_id = tenant AND k.subscription_id = s.id AND k.billing_period = p_period
    )
  ON CONFLICT (subscription_id, billing_period) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;


CREATE OR REPLACE FUNCTION public.create_customer_with_subscription(p_name text, p_whatsapp_number text, p_renewal_number text, p_notes text, p_status text, p_is_vip boolean, p_package_id uuid, p_activation_number text, p_family_number text, p_renewal_day smallint)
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
  IF p_status = 'active' AND nullif(btrim(p_family_number), '') IS NULL THEN
    RAISE EXCEPTION 'رقم المجموعة العائلية / Emerald مطلوب قبل حفظ العميل';
  END IF;
  IF p_renewal_day IS NULL OR NOT (p_renewal_day = ANY (public.nl_tenant_renewal_days(v_tenant))) THEN
    RAISE EXCEPTION 'حدد موعد التجديد يوم %', array_to_string(public.nl_tenant_renewal_days(v_tenant), ' أو ');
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
    btrim(p_activation_number), coalesce(btrim(p_family_number), ''),
    CASE WHEN p_status = 'active' THEN public.cairo_today() ELSE NULL END
  );

  RETURN v_customer_id;
END;
$function$;


CREATE OR REPLACE FUNCTION public.assistant_execute_action(p_id uuid, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE a public.assistant_actions; p jsonb; r jsonb; target uuid; affected integer; tenant uuid := public.current_tenant_id(); c public.customers; s public.subscriptions; i public.invoices; pkg public.packages;
BEGIN
IF NOT public.is_platform_maintenance_allowed() THEN RAISE EXCEPTION 'الموقع تحت التحديث. حاول مرة أخرى لاحقًا.' USING ERRCODE = '42501'; END IF;
IF NOT public.is_tenant_admin() OR tenant IS NULL THEN RAISE EXCEPTION 'غير مسموح'; END IF;
SELECT * INTO a FROM public.assistant_actions WHERE id=p_id AND owner_id=auth.uid() AND tenant_id=public.current_tenant_id() FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'العملية غير موجودة'; END IF;
IF a.state <> 'pending' THEN RETURN jsonb_build_object('state',a.state,'result',a.result,'error',a.error); END IF;
IF NOT p_approve THEN UPDATE public.assistant_actions SET state='cancelled' WHERE id=p_id; RETURN jsonb_build_object('state','cancelled'); END IF;
IF a.expires_at < now() THEN RAISE EXCEPTION 'انتهت صلاحية التأكيد، جهز العملية مجددًا'; END IF;
p=a.payload; target=nullif(p->>'id','')::uuid;
BEGIN
IF a.kind='send_whatsapp' THEN UPDATE public.assistant_actions SET state='confirmed' WHERE id=p_id; RETURN jsonb_build_object('state','confirmed');
ELSIF a.kind='create_customer' THEN
IF nullif(btrim(p->>'name'), '') IS NULL THEN RAISE EXCEPTION 'اسم العميل مطلوب'; END IF;
IF nullif(btrim(p->>'package_id'), '') IS NULL THEN RAISE EXCEPTION 'اختر الباقة قبل إضافة العميل'; END IF;
IF nullif(btrim(p->>'activation_number'), '') IS NULL THEN RAISE EXCEPTION 'رقم التفعيل مطلوب قبل إضافة العميل'; END IF;
IF nullif(btrim(p->>'family_number'), '') IS NULL THEN RAISE EXCEPTION 'رقم المجموعة العائلية / Emerald مطلوب قبل إضافة العميل'; END IF;
IF coalesce(p->>'renewal_day', '') NOT IN ('1', '15', '16') THEN RAISE EXCEPTION 'حدد موعد التجديد يوم 1 أو 15 أو 16'; END IF;
INSERT INTO public.customers(tenant_id,name,whatsapp_number,renewal_number,notes,status,is_vip,auto_invoice,activated_at) VALUES(tenant,p->>'name',coalesce(p->>'whatsapp_number',''),coalesce(p->>'renewal_number',''),coalesce(p->>'notes',''),coalesce(p->>'status','reserved'),false,true,CASE WHEN p->>'status'='active' THEN now() ELSE NULL END) RETURNING id INTO target;
IF p ? 'package_id' THEN SELECT * INTO pkg FROM public.packages WHERE id=(p->>'package_id')::uuid AND tenant_id=tenant AND is_active; IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير موجودة أو غير نشطة'; END IF;
INSERT INTO public.subscriptions(tenant_id,customer_id,package_id,package_type,package_name,size_gb,price,renewal_day,activation_number,family_number,activation_date) VALUES(tenant,target,pkg.id,pkg.type,pkg.name,pkg.size_gb,pkg.price,(p->>'renewal_day')::smallint,btrim(p->>'activation_number'),btrim(p->>'family_number'),CASE WHEN p->>'status'='active' THEN public.cairo_today() ELSE NULL END); END IF;
r=jsonb_build_object('customer_id',target);
ELSIF a.kind IN ('update_customer','archive_customer','restore_customer','delete_customer') THEN
SELECT * INTO c FROM public.customers WHERE id=target AND tenant_id=tenant FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'العميل غير موجود'; END IF;
IF c.updated_at <> (p->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'تغيرت بيانات العميل بعد تجهيز الطلب، راجعها مجددًا'; END IF;
IF a.kind='delete_customer' THEN DELETE FROM public.customers WHERE id=target;
ELSIF a.kind='archive_customer' THEN UPDATE public.customers SET previous_status=c.status,status='archived',archived_at=now() WHERE id=target;
ELSIF a.kind='restore_customer' THEN UPDATE public.customers SET status=CASE WHEN c.previous_status='reserved' THEN 'reserved' ELSE 'active' END,previous_status=NULL,archived_at=NULL WHERE id=target;
ELSE UPDATE public.customers SET name=coalesce(p->>'name',name),whatsapp_number=coalesce(p->>'whatsapp_number',whatsapp_number),renewal_number=coalesce(p->>'renewal_number',renewal_number),notes=coalesce(p->>'notes',notes) WHERE id=target; END IF;
r=jsonb_build_object('customer_id',target);
ELSIF a.kind='change_package' THEN
SELECT * INTO s FROM public.subscriptions WHERE id=target AND tenant_id=tenant FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'الاشتراك غير موجود'; END IF;
IF s.updated_at <> (p->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'تغير الاشتراك، راجع العملية مجددًا'; END IF;
SELECT * INTO pkg FROM public.packages WHERE id=(p->>'package_id')::uuid AND tenant_id=tenant AND is_active;
IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير موجودة'; END IF;
UPDATE public.subscriptions SET package_id=pkg.id,price=pkg.price WHERE id=target;
r=jsonb_build_object('subscription_id',target,'package_id',pkg.id,'price',pkg.price);
ELSIF a.kind='create_invoice' THEN
IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id=(p->>'customer_id')::uuid AND tenant_id=tenant) THEN RAISE EXCEPTION 'العميل غير موجود في هذا النشاط'; END IF;
IF nullif(p->>'subscription_id','') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.subscriptions WHERE id=(p->>'subscription_id')::uuid AND tenant_id=tenant) THEN RAISE EXCEPTION 'الاشتراك غير موجود في هذا النشاط'; END IF;
INSERT INTO public.invoices(tenant_id,invoice_number,customer_id,subscription_id,amount,due_date,billing_period,payment_notes) VALUES(tenant,'',(p->>'customer_id')::uuid,nullif(p->>'subscription_id','')::uuid,(p->>'amount')::numeric,(p->>'due_date')::date,nullif(p->>'billing_period','')::date,coalesce(p->>'payment_notes','')) RETURNING id INTO target;
r=jsonb_build_object('invoice_id',target);
ELSIF a.kind IN ('mark_paid','mark_unpaid','delete_invoice') THEN
SELECT * INTO i FROM public.invoices WHERE id=target AND tenant_id=tenant FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;
IF i.updated_at <> (p->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'تغيرت الفاتورة، راجع العملية مجددًا'; END IF;
IF a.kind='delete_invoice' THEN DELETE FROM public.invoices WHERE id=target;
ELSIF a.kind='mark_paid' THEN UPDATE public.invoices SET status='paid',paid_at=now(),payment_notes=coalesce(p->>'payment_notes',payment_notes),transfer_from=coalesce(p->>'transfer_from',transfer_from) WHERE id=target;
ELSE UPDATE public.invoices SET status='pending',paid_at=NULL WHERE id=target; END IF;
r=jsonb_build_object('invoice_id',target);
ELSIF a.kind='update_package' THEN
SELECT * INTO pkg FROM public.packages WHERE id=target AND tenant_id=tenant FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير موجودة'; END IF;
IF pkg.updated_at <> (p->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'تغيرت الباقة، راجع العملية مجددًا'; END IF;
UPDATE public.packages SET price=coalesce((p->>'price')::numeric,price),size_gb=coalesce((p->>'size_gb')::numeric,size_gb),name=coalesce(p->>'name',name) WHERE id=target;
r=jsonb_build_object('package_id',target);
ELSIF a.kind='generate_invoices' THEN affected=public.generate_invoices((p->>'billing_period')::date); r=jsonb_build_object('created',affected);
ELSE RAISE EXCEPTION 'عملية غير مسموح بها'; END IF;
UPDATE public.assistant_actions SET state='completed',result=r,error=NULL WHERE id=p_id;
RETURN jsonb_build_object('state','completed','result',r);
EXCEPTION WHEN OTHERS THEN
UPDATE public.assistant_actions SET state='failed',error=SQLERRM WHERE id=p_id;
RETURN jsonb_build_object('state','failed','error',SQLERRM);
END;
END $function$;


CREATE OR REPLACE FUNCTION public.import_backup_internal(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r jsonb; legacy text; new_id uuid; existing uuid; v_parent text; tenant uuid := public.platform_owner_tenant_id();
  pkg_map jsonb := '{}'; cust_map jsonb := '{}'; sub_map jsonb := '{}';
  cust_family jsonb := '{}'; cust_activation jsonb := '{}'; cust_label jsonb := '{}'; c_cust_merged int := 0;
  c_pkg_new int := 0; c_pkg_skip int := 0;
  c_cust_new int := 0; c_cust_skip int := 0;
  c_sub_new int := 0; c_sub_skip int := 0;
  c_inv_new int := 0; c_inv_skip int := 0;
  c_grp_new int := 0; c_grp_skip int := 0;
  v_type text; v_status text; v_day int; v_fam text; v_sub uuid; v_period date; v_num text; v_due date;
begin
  IF tenant IS NULL OR NOT public.is_owner() THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  -- Packages
  for r in select * from jsonb_array_elements(coalesce(payload->'packages', '[]'::jsonb)) loop
    legacy := nullif(r->>'id', '');
    select id into existing from public.packages
      where tenant_id = tenant AND (legacy is not null and (legacy_id = legacy or id::text = legacy)) limit 1;
    if existing is null then
      select id into existing from public.packages
        where tenant_id = tenant AND name = coalesce(r->>'name','') and size_gb = coalesce(nl_num(r->>'size_gb'),0)
          and price = coalesce(nl_num(r->>'price'),0) and legacy_id is null limit 1;
    end if;
    if existing is not null then
      c_pkg_skip := c_pkg_skip + 1;
    else
      v_type := case when lower(coalesce(r->>'type','')) in ('hawaei','air') then 'air' else 'mobile' end;
      insert into public.packages(tenant_id, code, name, type, size_gb, price, is_active, notes, legacy_id, created_at)
      values (tenant, coalesce(r->>'package_code', r->>'code', ''), coalesce(nullif(r->>'name',''), 'باقة'), v_type,
        coalesce(nl_num(r->>'size_gb'),0), coalesce(nl_num(r->>'price'),0),
        coalesce(r->>'status','active') <> 'inactive' and coalesce((r->>'is_active')::boolean, true),
        coalesce(r->>'notes',''), legacy, coalesce(nl_ts(r->>'created_date'), nl_ts(r->>'created_at'), now()))
      returning id into existing;
      c_pkg_new := c_pkg_new + 1;
    end if;
    if legacy is not null then pkg_map := pkg_map || jsonb_build_object(legacy, existing); end if;
    existing := null;
  end loop;

  -- Groups
  for r in select * from jsonb_array_elements(coalesce(payload->'family_lines', payload->'family_groups', '[]'::jsonb)) loop
    v_num := trim(coalesce(r->>'family_number', r->>'group_number', ''));
    continue when v_num = '';
    select id into existing from public.family_groups where tenant_id = tenant AND group_number = v_num;
    if existing is not null then
      update public.family_groups set
        name = case when name = '' then coalesce(r->>'name','') else name end,
        expiry_date = coalesce(expiry_date, nl_date(r->>'expiry_date')),
        legacy_id = coalesce(legacy_id, nullif(r->>'id',''))
      where id = existing and tenant_id = tenant and (legacy_id is null or legacy_id is not distinct from nullif(r->>'id',''));
      c_grp_skip := c_grp_skip + 1;
    else
      insert into public.family_groups(tenant_id, group_number, name, kind, expiry_date, notes, legacy_id)
      values (tenant, v_num, coalesce(r->>'name',''), case when r->>'kind' = 'emerald' then 'emerald' else 'family' end,
        nl_date(r->>'expiry_date'), coalesce(r->>'notes',''), nullif(r->>'id',''));
      c_grp_new := c_grp_new + 1;
    end if;
    existing := null;
  end loop;

  -- Customers (parents first, VIP child records afterwards)
  for r in select e from jsonb_array_elements(coalesce(payload->'customers', '[]'::jsonb)) e
           order by coalesce(e->>'vip_parent_id','') <> '' loop
    legacy := nullif(r->>'id', '');
    v_parent := null;
    if coalesce(r->>'vip_parent_id','') <> '' then
      v_parent := coalesce(cust_map->>(r->>'vip_parent_id'),
        (select id::text from public.customers where tenant_id = tenant AND (id::text = r->>'vip_parent_id' or legacy_id = r->>'vip_parent_id') limit 1));
    end if;
    -- VIP child records become extra lines under their parent customer
    if v_parent is not null and legacy is not null then
      cust_map := cust_map || jsonb_build_object(legacy, v_parent);
      cust_label := cust_label || jsonb_build_object(legacy, coalesce(r->>'name',''));
      cust_family := cust_family || jsonb_build_object(legacy, coalesce(nullif(r->>'family_number',''), nullif(r->>'emerald_number',''), ''));
      cust_activation := cust_activation || jsonb_build_object(legacy, coalesce(r->>'activation_number',''));
      c_cust_merged := c_cust_merged + 1;
      continue;
    end if;
    select id into existing from public.customers
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;
    if existing is null and coalesce(r->>'whatsapp_number','') <> '' then
      select id into existing from public.customers
        where tenant_id = tenant AND legacy_id is null and lower(trim(name)) = lower(trim(coalesce(r->>'name','')))
          and whatsapp_number = r->>'whatsapp_number' limit 1;
      if existing is not null and legacy is not null then
        update public.customers set legacy_id = legacy where id = existing AND tenant_id = tenant;
      end if;
    end if;
    if existing is not null then
      c_cust_skip := c_cust_skip + 1;
    else
      v_status := case when r->>'status' in ('active','reserved','archived') then r->>'status' else 'active' end;
      insert into public.customers(tenant_id, name, whatsapp_number, renewal_number, notes, status, is_vip, auto_invoice,
        archived_at, legacy_id, created_at)
      values (tenant, coalesce(nullif(trim(r->>'name'),''), 'بدون اسم'), coalesce(r->>'whatsapp_number',''),
        coalesce(r->>'renewal_number',''), coalesce(r->>'notes',''), v_status,
        coalesce((r->>'is_vip')::boolean, false),
        coalesce((r->>'auto_invoice_enabled')::boolean, (r->>'auto_invoice')::boolean, true),
        case when v_status = 'archived' then now() end,
        legacy, coalesce(nl_ts(r->>'created_date'), nl_ts(r->>'created_at'), now()))
      returning id into existing;
      c_cust_new := c_cust_new + 1;
    end if;
    if legacy is not null then
      cust_map := cust_map || jsonb_build_object(legacy, existing);
      cust_family := cust_family || jsonb_build_object(legacy, coalesce(nullif(r->>'family_number',''), nullif(r->>'emerald_number',''), ''));
      cust_activation := cust_activation || jsonb_build_object(legacy, coalesce(r->>'activation_number',''));
    end if;
    existing := null;
  end loop;

  -- Subscriptions
  for r in select * from jsonb_array_elements(coalesce(payload->'subscriptions', '[]'::jsonb)) loop
    legacy := nullif(r->>'id', '');
    if (cust_map->>(r->>'customer_id')) is null then
      select id into new_id from public.customers where tenant_id = tenant AND (id::text = r->>'customer_id' or legacy_id = r->>'customer_id') limit 1;
    else
      new_id := (cust_map->>(r->>'customer_id'))::uuid;
    end if;
    if new_id is null then c_sub_skip := c_sub_skip + 1; continue; end if;
    select id into existing from public.subscriptions
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;
    if existing is not null then
      c_sub_skip := c_sub_skip + 1;
    else
      v_type := case when lower(coalesce(r->>'package_type','')) in ('hawaei','air') then 'air' else 'mobile' end;
      v_day := case when nl_num(r->>'renewal_day') = ANY (public.nl_tenant_renewal_days(tenant)) then nl_num(r->>'renewal_day') else 1 end;
      v_fam := coalesce(nullif(trim(r->>'family_number'),''), nullif(cust_family->>(r->>'customer_id'),''), '');
      insert into public.subscriptions(tenant_id, customer_id, package_id, package_type, package_name, size_gb, price, label,
        activation_number, line_number, imei, family_number, activation_date, renewal_day, status, notes, legacy_id, created_at)
      values (tenant, new_id,
        coalesce((pkg_map->>(r->>'package_id'))::uuid, (select id from public.packages where id::text = r->>'package_id' AND tenant_id = tenant)),
        v_type, coalesce(r->>'package_name',''),
        coalesce(nl_num(r->>'size_gb'), nl_num(r->>'package_size'), 0),
        coalesce(nl_num(r->>'price'), 0), coalesce(nullif(r->>'label',''), cust_label->>(r->>'customer_id'), ''),
        coalesce(nullif(r->>'activation_number',''), nullif(cust_activation->>(r->>'customer_id'),''), ''),
        coalesce(r->>'line_number', r->>'mobile_number', ''), coalesce(r->>'imei',''), v_fam,
        coalesce(nl_date(r->>'activation_date'), nl_date(r->>'start_date')), v_day,
        case when r->>'status' = 'archived' then 'archived' else 'active' end,
        coalesce(r->>'notes',''), legacy, coalesce(nl_ts(r->>'created_date'), nl_ts(r->>'created_at'), now()))
      returning id into existing;
      c_sub_new := c_sub_new + 1;
    end if;
    if legacy is not null then sub_map := sub_map || jsonb_build_object(legacy, existing); end if;
    existing := null; new_id := null;
  end loop;

  -- Customers with a family number but no lines: keep it in notes so nothing is lost
  update public.customers c set notes = trim(both from c.notes || ' رقم العيلة: ' || (cust_family->>c.legacy_id))
  where c.tenant_id = tenant AND c.legacy_id is not null and coalesce(cust_family->>c.legacy_id,'') <> ''
    and not exists (select 1 from public.subscriptions s where s.customer_id = c.id AND s.tenant_id = tenant)
    and position((cust_family->>c.legacy_id) in c.notes) = 0;

  -- Invoices
  for r in select * from jsonb_array_elements(coalesce(payload->'invoices', '[]'::jsonb)) loop
    legacy := nullif(r->>'id', '');
    select id into existing from public.invoices
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;
    if existing is not null then c_inv_skip := c_inv_skip + 1; existing := null; continue; end if;
    if (cust_map->>(r->>'customer_id')) is not null then
      new_id := (cust_map->>(r->>'customer_id'))::uuid;
    else
      select id into new_id from public.customers where tenant_id = tenant AND (id::text = r->>'customer_id' or legacy_id = r->>'customer_id') limit 1;
    end if;
    if new_id is null then c_inv_skip := c_inv_skip + 1; continue; end if;
    v_sub := (sub_map->>(r->>'subscription_id'))::uuid;
    if v_sub is null and coalesce(r->>'subscription_id','') <> '' then
      select id into v_sub from public.subscriptions where tenant_id = tenant AND (id::text = r->>'subscription_id' or legacy_id = r->>'subscription_id') limit 1;
    end if;
    v_due := coalesce(nl_date(r->>'due_date'), nl_date(r->>'invoice_date'), public.cairo_today());
    v_period := coalesce(nl_date(r->>'billing_period'),
      case when v_sub is not null then nl_nearest_cycle(v_due, (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant)) end);
    if v_period is not null and v_sub is not null
       and extract(day from v_period) <> (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant) then
      v_period := nl_nearest_cycle(v_period, (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant));
    end if;
    if v_period is not null and (v_sub is null or not (extract(day from v_period)::int = ANY (public.nl_tenant_renewal_days(tenant)))) then
      v_period := null;
    end if;
    if v_sub is not null and v_period is not null and exists (select 1 from public.invoices where tenant_id = tenant AND subscription_id = v_sub and billing_period = v_period) then
      v_period := null;
    end if;
    v_num := nullif(r->>'invoice_number','');
    if v_num is not null and exists (select 1 from public.invoices where tenant_id = tenant AND invoice_number = v_num) then
      v_num := v_num || '-' || substr(md5(coalesce(legacy, random()::text)), 1, 4);
    end if;
    insert into public.invoices(tenant_id, invoice_number, customer_id, subscription_id, amount, billing_period, invoice_date, due_date,
      status, paid_at, payment_notes, transfer_from, image_url, payment_request_sent_at, reminder_sent_at, legacy_id, created_at)
    values (tenant, coalesce(v_num, ''), new_id, v_sub, coalesce(nl_num(r->>'amount'), 0), v_period,
      coalesce(nl_date(r->>'invoice_date'), v_due), v_due,
      case when coalesce(r->>'payment_status', r->>'status') = 'paid' then 'paid' else 'pending' end,
      case when coalesce(r->>'payment_status', r->>'status') = 'paid'
        then coalesce(nl_ts(r->>'payment_confirmed_at'), nl_ts(r->>'paid_at'), nl_ts(r->>'updated_date'), now()) end,
      coalesce(r->>'payment_notes',''), coalesce(r->>'transfer_from_number', r->>'transfer_from', ''),
      nullif(coalesce(r->>'invoice_image_url', r->>'image_url'), ''),
      nl_ts(r->>'payment_request_sent_at'), nl_ts(r->>'reminder_sent_at'), legacy,
      coalesce(nl_ts(r->>'created_date'), nl_ts(r->>'created_at'), now()));
    c_inv_new := c_inv_new + 1;
    new_id := null; v_sub := null;
  end loop;

  return jsonb_build_object(
    'packages', jsonb_build_object('added', c_pkg_new, 'skipped', c_pkg_skip),
    'groups', jsonb_build_object('added', c_grp_new, 'skipped', c_grp_skip),
    'customers', jsonb_build_object('added', c_cust_new, 'skipped', c_cust_skip, 'merged_vip_lines', c_cust_merged),
    'subscriptions', jsonb_build_object('added', c_sub_new, 'skipped', c_sub_skip),
    'invoices', jsonb_build_object('added', c_inv_new, 'skipped', c_inv_skip)
  );
end;
$function$;


CREATE OR REPLACE FUNCTION public.import_backup_merchant_internal(payload jsonb, tenant_override uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r jsonb; legacy text; new_id uuid; existing uuid; v_parent text; tenant uuid := tenant_override;
  pkg_map jsonb := '{}'; cust_map jsonb := '{}'; sub_map jsonb := '{}';
  cust_family jsonb := '{}'; cust_activation jsonb := '{}'; cust_label jsonb := '{}'; c_cust_merged int := 0;
  c_pkg_new int := 0; c_pkg_skip int := 0;
  c_cust_new int := 0; c_cust_skip int := 0;
  c_sub_new int := 0; c_sub_skip int := 0;
  c_inv_new int := 0; c_inv_skip int := 0;
  c_grp_new int := 0; c_grp_skip int := 0;
  v_type text; v_status text; v_day int; v_fam text; v_sub uuid; v_period date; v_num text; v_due date;
begin
  IF tenant IS NULL OR tenant IS DISTINCT FROM public.current_tenant_id() OR public.is_owner() THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  -- Packages
  for r in select * from jsonb_array_elements(coalesce(payload->'packages', '[]'::jsonb)) loop
    legacy := nullif(r->>'id', '');
    select id into existing from public.packages
      where tenant_id = tenant AND (legacy is not null and (legacy_id = legacy or id::text = legacy)) limit 1;
    if existing is null then
      select id into existing from public.packages
        where tenant_id = tenant AND name = coalesce(r->>'name','') and size_gb = coalesce(nl_num(r->>'size_gb'),0)
          and price = coalesce(nl_num(r->>'price'),0) and legacy_id is null limit 1;
    end if;
    if existing is not null then
      c_pkg_skip := c_pkg_skip + 1;
    else
      v_type := case when lower(coalesce(r->>'type','')) in ('hawaei','air') then 'air' else 'mobile' end;
      insert into public.packages(tenant_id, code, name, type, size_gb, price, is_active, notes, legacy_id, created_at)
      values (tenant, coalesce(r->>'package_code', r->>'code', ''), coalesce(nullif(r->>'name',''), 'باقة'), v_type,
        coalesce(nl_num(r->>'size_gb'),0), coalesce(nl_num(r->>'price'),0),
        coalesce(r->>'status','active') <> 'inactive' and coalesce((r->>'is_active')::boolean, true),
        coalesce(r->>'notes',''), legacy, coalesce(nl_ts(r->>'created_date'), nl_ts(r->>'created_at'), now()))
      returning id into existing;
      c_pkg_new := c_pkg_new + 1;
    end if;
    if legacy is not null then pkg_map := pkg_map || jsonb_build_object(legacy, existing); end if;
    existing := null;
  end loop;

  -- Groups
  for r in select * from jsonb_array_elements(coalesce(payload->'family_lines', payload->'family_groups', '[]'::jsonb)) loop
    v_num := trim(coalesce(r->>'family_number', r->>'group_number', ''));
    continue when v_num = '';
    select id into existing from public.family_groups where tenant_id = tenant AND group_number = v_num;
    if existing is not null then
      update public.family_groups set
        name = case when name = '' then coalesce(r->>'name','') else name end,
        expiry_date = coalesce(expiry_date, nl_date(r->>'expiry_date')),
        legacy_id = coalesce(legacy_id, nullif(r->>'id',''))
      where id = existing and tenant_id = tenant and (legacy_id is null or legacy_id is not distinct from nullif(r->>'id',''));
      c_grp_skip := c_grp_skip + 1;
    else
      insert into public.family_groups(tenant_id, group_number, name, kind, expiry_date, notes, legacy_id)
      values (tenant, v_num, coalesce(r->>'name',''), case when r->>'kind' = 'emerald' then 'emerald' else 'family' end,
        nl_date(r->>'expiry_date'), coalesce(r->>'notes',''), nullif(r->>'id',''));
      c_grp_new := c_grp_new + 1;
    end if;
    existing := null;
  end loop;

  -- Customers (parents first, VIP child records afterwards)
  for r in select e from jsonb_array_elements(coalesce(payload->'customers', '[]'::jsonb)) e
           order by coalesce(e->>'vip_parent_id','') <> '' loop
    legacy := nullif(r->>'id', '');
    v_parent := null;
    if coalesce(r->>'vip_parent_id','') <> '' then
      v_parent := coalesce(cust_map->>(r->>'vip_parent_id'),
        (select id::text from public.customers where tenant_id = tenant AND (id::text = r->>'vip_parent_id' or legacy_id = r->>'vip_parent_id') limit 1));
    end if;
    -- VIP child records become extra lines under their parent customer
    if v_parent is not null and legacy is not null then
      cust_map := cust_map || jsonb_build_object(legacy, v_parent);
      cust_label := cust_label || jsonb_build_object(legacy, coalesce(r->>'name',''));
      cust_family := cust_family || jsonb_build_object(legacy, coalesce(nullif(r->>'family_number',''), nullif(r->>'emerald_number',''), ''));
      cust_activation := cust_activation || jsonb_build_object(legacy, coalesce(r->>'activation_number',''));
      c_cust_merged := c_cust_merged + 1;
      continue;
    end if;
    select id into existing from public.customers
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;
    if existing is null and coalesce(r->>'whatsapp_number','') <> '' then
      select id into existing from public.customers
        where tenant_id = tenant AND legacy_id is null and lower(trim(name)) = lower(trim(coalesce(r->>'name','')))
          and whatsapp_number = r->>'whatsapp_number' limit 1;
      if existing is not null and legacy is not null then
        update public.customers set legacy_id = legacy where id = existing AND tenant_id = tenant;
      end if;
    end if;
    if existing is not null then
      c_cust_skip := c_cust_skip + 1;
    else
      v_status := case when r->>'status' in ('active','reserved','archived') then r->>'status' else 'active' end;
      insert into public.customers(tenant_id, name, whatsapp_number, renewal_number, notes, status, is_vip, auto_invoice,
        archived_at, legacy_id, created_at)
      values (tenant, coalesce(nullif(trim(r->>'name'),''), 'بدون اسم'), coalesce(r->>'whatsapp_number',''),
        coalesce(r->>'renewal_number',''), coalesce(r->>'notes',''), v_status,
        coalesce((r->>'is_vip')::boolean, false),
        coalesce((r->>'auto_invoice_enabled')::boolean, (r->>'auto_invoice')::boolean, true),
        case when v_status = 'archived' then now() end,
        legacy, coalesce(nl_ts(r->>'created_date'), nl_ts(r->>'created_at'), now()))
      returning id into existing;
      c_cust_new := c_cust_new + 1;
    end if;
    if legacy is not null then
      cust_map := cust_map || jsonb_build_object(legacy, existing);
      cust_family := cust_family || jsonb_build_object(legacy, coalesce(nullif(r->>'family_number',''), nullif(r->>'emerald_number',''), ''));
      cust_activation := cust_activation || jsonb_build_object(legacy, coalesce(r->>'activation_number',''));
    end if;
    existing := null;
  end loop;

  -- Subscriptions
  for r in select * from jsonb_array_elements(coalesce(payload->'subscriptions', '[]'::jsonb)) loop
    legacy := nullif(r->>'id', '');
    if (cust_map->>(r->>'customer_id')) is null then
      select id into new_id from public.customers where tenant_id = tenant AND (id::text = r->>'customer_id' or legacy_id = r->>'customer_id') limit 1;
    else
      new_id := (cust_map->>(r->>'customer_id'))::uuid;
    end if;
    if new_id is null then c_sub_skip := c_sub_skip + 1; continue; end if;
    select id into existing from public.subscriptions
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;
    if existing is not null then
      c_sub_skip := c_sub_skip + 1;
    else
      v_type := case when lower(coalesce(r->>'package_type','')) in ('hawaei','air') then 'air' else 'mobile' end;
      v_day := case when nl_num(r->>'renewal_day') = ANY (public.nl_tenant_renewal_days(tenant)) then nl_num(r->>'renewal_day') else 1 end;
      v_fam := coalesce(nullif(trim(r->>'family_number'),''), nullif(cust_family->>(r->>'customer_id'),''), '');
      insert into public.subscriptions(tenant_id, customer_id, package_id, package_type, package_name, size_gb, price, label,
        activation_number, line_number, imei, family_number, activation_date, renewal_day, status, notes, legacy_id, created_at)
      values (tenant, new_id,
        coalesce((pkg_map->>(r->>'package_id'))::uuid, (select id from public.packages where id::text = r->>'package_id' AND tenant_id = tenant)),
        v_type, coalesce(r->>'package_name',''),
        coalesce(nl_num(r->>'size_gb'), nl_num(r->>'package_size'), 0),
        coalesce(nl_num(r->>'price'), 0), coalesce(nullif(r->>'label',''), cust_label->>(r->>'customer_id'), ''),
        coalesce(nullif(r->>'activation_number',''), nullif(cust_activation->>(r->>'customer_id'),''), ''),
        coalesce(r->>'line_number', r->>'mobile_number', ''), coalesce(r->>'imei',''), v_fam,
        coalesce(nl_date(r->>'activation_date'), nl_date(r->>'start_date')), v_day,
        case when r->>'status' = 'archived' then 'archived' else 'active' end,
        coalesce(r->>'notes',''), legacy, coalesce(nl_ts(r->>'created_date'), nl_ts(r->>'created_at'), now()))
      returning id into existing;
      c_sub_new := c_sub_new + 1;
    end if;
    if legacy is not null then sub_map := sub_map || jsonb_build_object(legacy, existing); end if;
    existing := null; new_id := null;
  end loop;

  -- Customers with a family number but no lines: keep it in notes so nothing is lost
  update public.customers c set notes = trim(both from c.notes || ' رقم العيلة: ' || (cust_family->>c.legacy_id))
  where c.tenant_id = tenant AND c.legacy_id is not null and coalesce(cust_family->>c.legacy_id,'') <> ''
    and not exists (select 1 from public.subscriptions s where s.customer_id = c.id AND s.tenant_id = tenant)
    and position((cust_family->>c.legacy_id) in c.notes) = 0;

  -- Invoices
  for r in select * from jsonb_array_elements(coalesce(payload->'invoices', '[]'::jsonb)) loop
    legacy := nullif(r->>'id', '');
    select id into existing from public.invoices
      where tenant_id = tenant AND legacy is not null and (legacy_id = legacy or id::text = legacy) limit 1;
    if existing is not null then c_inv_skip := c_inv_skip + 1; existing := null; continue; end if;
    if (cust_map->>(r->>'customer_id')) is not null then
      new_id := (cust_map->>(r->>'customer_id'))::uuid;
    else
      select id into new_id from public.customers where tenant_id = tenant AND (id::text = r->>'customer_id' or legacy_id = r->>'customer_id') limit 1;
    end if;
    if new_id is null then c_inv_skip := c_inv_skip + 1; continue; end if;
    v_sub := (sub_map->>(r->>'subscription_id'))::uuid;
    if v_sub is null and coalesce(r->>'subscription_id','') <> '' then
      select id into v_sub from public.subscriptions where tenant_id = tenant AND (id::text = r->>'subscription_id' or legacy_id = r->>'subscription_id') limit 1;
    end if;
    v_due := coalesce(nl_date(r->>'due_date'), nl_date(r->>'invoice_date'), public.cairo_today());
    v_period := coalesce(nl_date(r->>'billing_period'),
      case when v_sub is not null then nl_nearest_cycle(v_due, (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant)) end);
    if v_period is not null and v_sub is not null
       and extract(day from v_period) <> (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant) then
      v_period := nl_nearest_cycle(v_period, (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant));
    end if;
    if v_period is not null and (v_sub is null or not (extract(day from v_period)::int = ANY (public.nl_tenant_renewal_days(tenant)))) then
      v_period := null;
    end if;
    if v_sub is not null and v_period is not null and exists (select 1 from public.invoices where tenant_id = tenant AND subscription_id = v_sub and billing_period = v_period) then
      v_period := null;
    end if;
    v_num := nullif(r->>'invoice_number','');
    if v_num is not null and exists (select 1 from public.invoices where tenant_id = tenant AND invoice_number = v_num) then
      v_num := v_num || '-' || substr(md5(coalesce(legacy, random()::text)), 1, 4);
    end if;
    insert into public.invoices(tenant_id, invoice_number, customer_id, subscription_id, amount, billing_period, invoice_date, due_date,
      status, paid_at, payment_notes, transfer_from, image_url, payment_request_sent_at, reminder_sent_at, legacy_id, created_at)
    values (tenant, coalesce(v_num, ''), new_id, v_sub, coalesce(nl_num(r->>'amount'), 0), v_period,
      coalesce(nl_date(r->>'invoice_date'), v_due), v_due,
      case when coalesce(r->>'payment_status', r->>'status') = 'paid' then 'paid' else 'pending' end,
      case when coalesce(r->>'payment_status', r->>'status') = 'paid'
        then coalesce(nl_ts(r->>'payment_confirmed_at'), nl_ts(r->>'paid_at'), nl_ts(r->>'updated_date'), now()) end,
      coalesce(r->>'payment_notes',''), coalesce(r->>'transfer_from_number', r->>'transfer_from', ''),
      nullif(coalesce(r->>'invoice_image_url', r->>'image_url'), ''),
      nl_ts(r->>'payment_request_sent_at'), nl_ts(r->>'reminder_sent_at'), legacy,
      coalesce(nl_ts(r->>'created_date'), nl_ts(r->>'created_at'), now()));
    c_inv_new := c_inv_new + 1;
    new_id := null; v_sub := null;
  end loop;


  -- Restore only the explicitly supported merchant settings. Credentials,
  -- WhatsApp session state, notification subscriptions and owner data are excluded.
  IF jsonb_typeof(payload->'settings') = 'object' THEN
    UPDATE public.tenant_settings
    SET business_name = CASE WHEN payload->'settings' ? 'business_name' THEN coalesce(nullif(payload#>>'{settings,business_name}',''), business_name) ELSE business_name END,
        business_phone = CASE WHEN payload->'settings' ? 'business_phone' THEN coalesce(payload#>>'{settings,business_phone}', business_phone) ELSE business_phone END,
        payment_numbers = CASE WHEN payload->'settings' ? 'payment_numbers' THEN coalesce(payload#>>'{settings,payment_numbers}', payment_numbers) ELSE payment_numbers END,
        payment_template = CASE WHEN payload->'settings' ? 'payment_template' THEN coalesce(payload#>>'{settings,payment_template}', payment_template) ELSE payment_template END,
        booking_template = CASE WHEN payload->'settings' ? 'booking_template' THEN coalesce(payload#>>'{settings,booking_template}', booking_template) ELSE booking_template END,
        paid_template = CASE WHEN payload->'settings' ? 'paid_template' THEN coalesce(payload#>>'{settings,paid_template}', paid_template) ELSE paid_template END,
        invoice_footer = CASE WHEN payload->'settings' ? 'invoice_footer' THEN coalesce(payload#>>'{settings,invoice_footer}', invoice_footer) ELSE invoice_footer END,
        auto_generate_invoices = CASE WHEN payload->'settings' ? 'auto_generate_invoices' THEN (payload#>>'{settings,auto_generate_invoices}')::boolean ELSE auto_generate_invoices END,
        whatsapp_direct = CASE WHEN payload->'settings' ? 'whatsapp_direct' THEN (payload#>>'{settings,whatsapp_direct}')::boolean ELSE whatsapp_direct END,
        whatsapp_auto_booking = CASE WHEN payload->'settings' ? 'whatsapp_auto_booking' THEN (payload#>>'{settings,whatsapp_auto_booking}')::boolean ELSE whatsapp_auto_booking END,
        whatsapp_auto_paid = CASE WHEN payload->'settings' ? 'whatsapp_auto_paid' THEN (payload#>>'{settings,whatsapp_auto_paid}')::boolean ELSE whatsapp_auto_paid END,
        whatsapp_test_number = CASE WHEN payload->'settings' ? 'whatsapp_test_number' THEN coalesce(payload#>>'{settings,whatsapp_test_number}', whatsapp_test_number) ELSE whatsapp_test_number END,
        updated_at = now()
    WHERE tenant_id = tenant;
  END IF;
  return jsonb_build_object(
    'packages', jsonb_build_object('added', c_pkg_new, 'skipped', c_pkg_skip),
    'groups', jsonb_build_object('added', c_grp_new, 'skipped', c_grp_skip),
    'customers', jsonb_build_object('added', c_cust_new, 'skipped', c_cust_skip, 'merged_vip_lines', c_cust_merged),
    'subscriptions', jsonb_build_object('added', c_sub_new, 'skipped', c_sub_skip),
    'invoices', jsonb_build_object('added', c_inv_new, 'skipped', c_inv_skip)
  );
end;
$function$;


CREATE OR REPLACE FUNCTION public.customer_directory_counts(p_tenant_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
 v_customer_counts jsonb;
 v_subscription_counts jsonb;
 v_second integer;
BEGIN
 IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
 RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
 END IF;

 -- The second renewal day of the section: 16 for WE, 15 for Etisalat. renewal_15 keeps its name.
 v_second := (public.nl_tenant_renewal_days(p_tenant_id))[2];

 -- Customer-level metrics are calculated from one tenant-scoped customer pass.
 SELECT jsonb_build_object(
 'active', count(*) FILTER (WHERE c.status = 'active'),
 'vip', count(*) FILTER (WHERE c.status = 'active' AND c.is_vip)
 )
 INTO v_customer_counts
 FROM public.customers c
 WHERE c.tenant_id = p_tenant_id;

 -- MATERIALIZED ensures the active subscriptions and their customer statuses
 -- are read/joined once; both aggregates below consume this in-memory result.
 WITH active_subscription_rows AS MATERIALIZED (
 SELECT s.customer_id, s.renewal_day, s.package_id, c.status AS customer_status
 FROM public.subscriptions s
 JOIN public.customers c
 ON c.tenant_id = s.tenant_id
 AND c.id = s.customer_id
 WHERE s.tenant_id = p_tenant_id
 AND s.status = 'active'
 ),
 subscription_totals AS (
 SELECT
 count(DISTINCT customer_id) FILTER (
 WHERE customer_status = 'active' AND renewal_day = 1
 ) AS renewal_1,
 count(DISTINCT customer_id) FILTER (
 WHERE customer_status = 'active' AND renewal_day = v_second
 ) AS renewal_15,
 count(*) FILTER (
 WHERE customer_status <> 'archived' AND renewal_day = 1
 ) AS renewal_subscriptions_1,
 count(*) FILTER (
 WHERE customer_status <> 'archived' AND renewal_day = v_second
 ) AS renewal_subscriptions_15
 FROM active_subscription_rows
 ),
 package_counts AS (
 SELECT package_id, count(*) AS subscriber_count
 FROM active_subscription_rows
 WHERE customer_status IN ('active', 'reserved')
 AND package_id IS NOT NULL
 GROUP BY package_id
 ),
 package_totals AS (
 SELECT coalesce(
 jsonb_object_agg(package_id::text, subscriber_count),
 '{}'::jsonb
 ) AS package_subscribers
 FROM package_counts
 )
 SELECT jsonb_build_object(
 'renewal_1', st.renewal_1,
 'renewal_15', st.renewal_15,
 'renewal_subscriptions_1', st.renewal_subscriptions_1,
 'renewal_subscriptions_15', st.renewal_subscriptions_15,
 'package_subscribers', pt.package_subscribers
 )
 INTO v_subscription_counts
 FROM subscription_totals st
 CROSS JOIN package_totals pt;

 RETURN v_customer_counts || v_subscription_counts;
END;
$function$;


CREATE OR REPLACE FUNCTION public.booking_customers_page(p_tenant_id uuid, p_renewal_day integer, p_page_size integer DEFAULT 40, p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_customer_id uuid DEFAULT NULL::uuid, p_search_text text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
 v_q text := public.nl_normalize_query(p_search_text);
 v_digits text := regexp_replace(public.nl_normalize_query(p_search_text), '[^0-9]', '', 'g');
 v_rows jsonb; v_has_more boolean; v_reserved_count bigint; v_day1_count bigint; v_day15_count bigint;
BEGIN
 IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
 RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
 END IF;
 IF p_page_size < 1 OR p_page_size > 100 THEN RAISE EXCEPTION 'Invalid page size'; END IF;
 IF p_renewal_day IS NOT NULL AND NOT (p_renewal_day = ANY (public.nl_tenant_renewal_days(p_tenant_id))) THEN RAISE EXCEPTION 'Invalid renewal day'; END IF;

 SELECT count(*),
 count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=1)),
 count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=(public.nl_tenant_renewal_days(p_tenant_id))[2]))
 INTO v_reserved_count,v_day1_count,v_day15_count
 FROM public.customers c WHERE c.tenant_id=p_tenant_id AND c.status='reserved';

 WITH matched AS (
 SELECT c.* FROM public.customers c
 WHERE c.tenant_id=p_tenant_id AND c.status='reserved'
 AND (p_renewal_day IS NULL OR EXISTS (
 SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=p_renewal_day
 ))
 AND (v_q='' OR strpos(public.nl_normalize_query(c.name),v_q)>0
 OR strpos(public.nl_normalize_query(c.notes),v_q)>0
 OR EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id
 AND (strpos(public.nl_normalize_query(s.label),v_q)>0 OR strpos(public.nl_normalize_query(s.package_name),v_q)>0))
 OR (length(v_digits)>=3 AND (
 strpos(regexp_replace(coalesce(c.whatsapp_number,''),'[^0-9]','','g'),v_digits)>0
 OR strpos(regexp_replace(coalesce(c.renewal_number,''),'[^0-9]','','g'),v_digits)>0
 OR EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND (
 strpos(regexp_replace(coalesce(s.activation_number,''),'[^0-9]','','g'),v_digits)>0
 OR strpos(regexp_replace(coalesce(s.line_number,''),'[^0-9]','','g'),v_digits)>0
 OR strpos(regexp_replace(coalesce(s.family_number,''),'[^0-9]','','g'),v_digits)>0
 OR strpos(regexp_replace(coalesce(s.imei,''),'[^0-9]','','g'),v_digits)>0
 ))
 ))
 )
 ),
 candidates AS (
 SELECT * FROM matched c
 WHERE p_cursor_created_at IS NULL OR p_cursor_customer_id IS NULL
 OR (c.created_at,c.id)<(p_cursor_created_at,p_cursor_customer_id)
 ORDER BY c.created_at DESC,c.id DESC LIMIT p_page_size+1
 ),
 page AS (SELECT * FROM candidates ORDER BY created_at DESC,id DESC LIMIT p_page_size)
 SELECT coalesce(jsonb_agg(jsonb_build_object(
 'id',p.id,'name',p.name,'notes',p.notes,'whatsapp_number',p.whatsapp_number,
 'renewal_number',p.renewal_number,'status',p.status,'is_vip',p.is_vip,'created_at',p.created_at,
 'subscriptions',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'id',s.id,'status',s.status,'renewal_day',s.renewal_day,'package_name',s.package_name,
 'package_type',s.package_type,'size_gb',s.size_gb,'price',s.price,
 'activation_number',s.activation_number,'line_number',s.line_number,'family_number',s.family_number,
 'label',s.label,'imei',s.imei
 ) ORDER BY s.created_at DESC,s.id DESC) FROM public.subscriptions s
 WHERE s.tenant_id=p.tenant_id AND s.customer_id=p.id),'[]'::jsonb)
 ) ORDER BY p.created_at DESC,p.id DESC),'[]'::jsonb),
 (SELECT count(*)>p_page_size FROM candidates)
 INTO v_rows,v_has_more FROM page p;

 RETURN jsonb_build_object('rows',v_rows,'has_more',v_has_more,
 'reserved_count',v_reserved_count,'day1_count',v_day1_count,'day15_count',v_day15_count);
END;
$function$;


CREATE OR REPLACE FUNCTION public.groups_page(p_tab text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 24, p_offset integer DEFAULT 0)
 RETURNS TABLE(group_id uuid, group_number text, name text, my_etisalat_number text, expiry_date date, active_count integer, member_count integer, members jsonb, has_more boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with days as (
  select public.nl_tenant_renewal_days(public.current_tenant_id()) as d
),
scoped as (
  select g.id as group_id, g.group_number, g.name, g.my_etisalat_number, g.expiry_date
  from public.family_groups g
  where g.tenant_id = public.current_tenant_id()
),
members as (
  select
    trim(s.family_number) as group_number,
    jsonb_agg(jsonb_build_object(
      'customer_id', c.id,
      'customer_name', c.name,
      'customer_status', c.status,
      'whatsapp_number', c.whatsapp_number,
      'status', s.status,
      'renewal_day', s.renewal_day,
      'package_type', s.package_type,
      'size_gb', s.size_gb,
      'activation_number', s.activation_number,
      'line_number', s.line_number
    ) order by c.name) as items
  from public.subscriptions s
  join public.customers c on c.id = s.customer_id and c.tenant_id = s.tenant_id
  where s.tenant_id = public.current_tenant_id() and coalesce(trim(s.family_number), '') <> ''
  group by 1
),
joined as (
  select s.group_id, s.group_number, s.name, s.my_etisalat_number, s.expiry_date,
         coalesce(m.items, '[]'::jsonb) as members
  from scoped s
  left join members m on m.group_number = s.group_number
),
filtered as (
  select j.* from joined j
  where (
      coalesce(p_tab, 'all') = 'all'
      or (p_tab = 'd1' and exists (select 1 from jsonb_array_elements(j.members) e where e->>'status' = 'active' and (e->>'renewal_day')::int = 1))
      or (p_tab = 'd15' and exists (select 1 from jsonb_array_elements(j.members) e where e->>'status' = 'active' and (e->>'renewal_day')::int = (select d[2] from days)))
    )
    and (
      coalesce(public.nl_normalize_query(p_search), '') = ''
      or public.nl_normalize_query(j.group_number) like '%' || public.nl_normalize_query(p_search) || '%'
      or public.nl_normalize_query(j.name) like '%' || public.nl_normalize_query(p_search) || '%'
      or exists (
        select 1 from jsonb_array_elements(j.members) e
        where public.nl_normalize_query(coalesce(e->>'customer_name', '')) like '%' || public.nl_normalize_query(p_search) || '%'
           or public.nl_normalize_query(coalesce(e->>'activation_number', '')) like '%' || public.nl_normalize_query(p_search) || '%'
           or public.nl_normalize_query(coalesce(e->>'whatsapp_number', '')) like '%' || public.nl_normalize_query(p_search) || '%'
      )
    )
),
counted as (
  select f.*,
    (select count(*) from jsonb_array_elements(f.members) e where e->>'status' = 'active' and coalesce(e->>'customer_status', '') <> 'archived')::int as active_count,
    (select count(*) from jsonb_array_elements(f.members))::int as member_count
  from filtered f
)
select c.group_id, c.group_number, c.name, c.my_etisalat_number, c.expiry_date,
       c.active_count, c.member_count, c.members,
       (count(*) over ()) > (greatest(p_offset, 0) + greatest(p_limit, 1)) as has_more
from counted c
order by c.name nulls last, c.group_number
offset greatest(p_offset, 0)
limit greatest(p_limit, 1);
$function$;


CREATE OR REPLACE FUNCTION public.customer_payment_summary()
 RETURNS TABLE(customer_id uuid, has_any_invoice boolean, pending_deadlines timestamp with time zone[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select
 c.id as customer_id,
 coalesce(payment.has_any_invoice, false) as has_any_invoice,
 coalesce(payment.pending_deadlines, array[]::timestamptz[]) as pending_deadlines
 from public.customers as c
 left join lateral (
 select
 count(i.id) > 0 as has_any_invoice,
 array_agg(
 coalesce(
 i.payment_deadline_at,
 case
 when i.billing_period is not null then
 (
 i.billing_period - 1
 + time '16:00'
 ) at time zone 'Africa/Cairo'
 when s.renewal_day is not null then
 (
 case
 when s.renewal_day in (15, 16)
 then date_trunc('month', i.due_date)::date + (s.renewal_day - 2)
 else (date_trunc('month', i.due_date) + interval '1 month - 1 day')::date
 end
 + time '16:00'
 ) at time zone 'Africa/Cairo'
 else (i.due_date + time '16:00') at time zone 'Africa/Cairo'
 end
 )
 order by i.due_date, i.id
 ) filter (where i.status = 'pending') as pending_deadlines
 from public.invoices as i
 left join public.subscriptions as s
 on s.id = i.subscription_id
 and s.tenant_id = i.tenant_id
 where i.customer_id = c.id
 and i.tenant_id = c.tenant_id
 ) as payment on true
 where c.tenant_id = (select public.current_tenant_id());
$function$;


CREATE OR REPLACE FUNCTION public.assistant_match_customers(p_tenant_id uuid, p_status text, p_search text, p_audience text, p_date date, p_customer_ids uuid[] DEFAULT NULL::uuid[], p_ids_only boolean DEFAULT false, p_limit integer DEFAULT NULL::integer)
 RETURNS TABLE(customer jsonb, total_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
 WITH params AS (
 SELECT
 translate(lower(btrim(coalesce(p_search, ''))), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') AS q,
 regexp_replace(
 translate(lower(btrim(coalesce(p_search, ''))), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى'),
 '[^0-9]', '', 'g'
 ) AS digits,
 coalesce(p_date, (now() AT TIME ZONE 'Africa/Cairo')::date) AS target_date
 ),
 matched AS (
 SELECT c.*
 FROM public.customers c
 CROSS JOIN params p
 WHERE p_tenant_id = public.current_tenant_id()
 AND c.tenant_id = p_tenant_id
 AND (p_customer_ids IS NULL OR c.id = ANY(p_customer_ids))
 AND (p_status IS NULL OR p_status = 'all' OR c.status = p_status)
 AND (
 p.q = ''
 OR translate(lower(coalesce(c.name, '')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || p.q || '%'
 OR (
 length(p.digits) >= 3 AND (
 regexp_replace(translate(coalesce(c.whatsapp_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
 OR regexp_replace(translate(coalesce(c.renewal_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
 OR EXISTS (
 SELECT 1 FROM public.subscriptions sx
 WHERE sx.tenant_id = p_tenant_id AND sx.customer_id = c.id
 AND (
 regexp_replace(translate(coalesce(sx.activation_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
 OR regexp_replace(translate(coalesce(sx.line_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
 OR regexp_replace(translate(coalesce(sx.family_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
 OR regexp_replace(translate(coalesce(sx.imei, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
 )
 )
 )
 )
 )
 AND (
 coalesce(p_audience, 'all') = 'all'
 OR (
 p_audience = 'renewals'
 AND c.status = 'active'
 AND EXISTS (
 SELECT 1 FROM public.subscriptions sr
 WHERE sr.tenant_id = p_tenant_id AND sr.customer_id = c.id
 AND sr.status = 'active'
 AND sr.renewal_day = extract(day FROM p.target_date)::integer
 AND (sr.activation_date IS NULL OR sr.activation_date <= p.target_date)
 )
 )
 OR (
 p_audience IN ('unpaid', 'overdue')
 AND c.status <> 'archived'
 AND EXISTS (
 SELECT 1
 FROM public.invoices i
 LEFT JOIN public.subscriptions si
 ON si.id = i.subscription_id AND si.tenant_id = p_tenant_id
 CROSS JOIN params ip
 WHERE i.tenant_id = p_tenant_id
 AND i.customer_id = c.id
 AND i.status = 'pending'
 AND (
 p_audience = 'unpaid'
 OR now() > coalesce(
 i.payment_deadline_at,
 (
 CASE
 WHEN i.billing_period IS NOT NULL THEN
 CASE
 WHEN extract(day FROM i.billing_period)::integer IN (15, 16)
 THEN (i.billing_period - 1)
 ELSE (
 (date_trunc('month', i.billing_period)::date - interval '1 day')::date
 )
 END
 WHEN si.renewal_day IS NOT NULL THEN
 CASE
 WHEN si.renewal_day IN (15, 16)
 THEN (date_trunc('month', i.due_date)::date + (si.renewal_day - 2))
 ELSE (date_trunc('month', i.due_date)::date + interval '1 month - 1 day')::date
 END
 ELSE i.due_date
 END
 + time '16:00'
 ) AT TIME ZONE 'Africa/Cairo'
 )
 )
 )
 )
 )
 ),
 counted AS (
 SELECT m.*, count(*) OVER () AS full_count
 FROM matched m
 ORDER BY m.id
 )
 SELECT
 CASE WHEN p_ids_only THEN jsonb_build_object('id', x.id)
 ELSE to_jsonb(x) || jsonb_build_object(
 'subscriptions',
 coalesce((
 SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at DESC, s.id DESC)
 FROM public.subscriptions s
 WHERE s.tenant_id = p_tenant_id AND s.customer_id = x.id
 ), '[]'::jsonb)
 ) END AS customer,
 x.full_count AS total_count
 FROM counted x
 ORDER BY x.id
 LIMIT p_limit;
$function$;


CREATE OR REPLACE FUNCTION public.issue_scheduled_renewal_invoices()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
 t date := public.cairo_today();
 p date;
 tenant_id uuid;
 total integer := 0;
BEGIN
 -- Issue days are three days before the renewal day: the 12th for a day-15 cycle,
 -- the 13th for a day-16 cycle, and the 28th for a day-1 cycle.
 p := CASE
   WHEN extract(day FROM t) = 12 THEN date_trunc('month', t)::date + 14
   WHEN extract(day FROM t) = 13 THEN date_trunc('month', t)::date + 15
   WHEN extract(day FROM t) = 28 THEN (date_trunc('month', t) + interval '1 month')::date
   ELSE NULL
 END;
 IF p IS NULL THEN RETURN 0; END IF;

 FOREACH tenant_id IN ARRAY public.tenants_due_scheduled_invoices(p)
 LOOP
   total := total + public.issue_scheduled_renewal_invoices_for_tenant(tenant_id, p);
 END LOOP;

 RETURN total;
END;
$function$;
