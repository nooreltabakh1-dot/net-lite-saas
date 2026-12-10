create or replace function public.prepare_platform_subscription_request()
returns trigger language plpgsql security invoker set search_path = public, auth as $$
declare
  v_sub public.platform_subscriptions%rowtype;
  v_days numeric;
  v_total_days numeric;
begin
  if new.tenant_id <> public.current_tenant_id() or new.requested_by <> auth.uid() then
    raise exception 'غير مسموح بإنشاء طلب اشتراك لهذا النشاط';
  end if;
  if new.status <> 'pending' then raise exception 'حالة الطلب الأولية يجب أن تكون قيد المراجعة'; end if;
  if new.payment_method_id is not null and not exists (
    select 1 from public.platform_payment_methods m where m.id = new.payment_method_id and m.is_active
  ) then raise exception 'طريقة الدفع غير متاحة'; end if;

  select * into v_sub from public.platform_subscriptions where tenant_id = new.tenant_id;
  if new.request_type = 'subscribe' then
    if found and v_sub.status = 'active' and v_sub.ends_at > now() then
      raise exception 'لديك اشتراك نشط؛ استخدم طلب زيادة السعة أو التجديد';
    end if;
    new.amount := new.requested_customer_limit;
  elsif new.request_type = 'renew' then
    if not found then raise exception 'لا يوجد اشتراك سابق لتجديده'; end if;
    if v_sub.status = 'active' and v_sub.ends_at > now() and new.requested_customer_limit <> v_sub.customer_limit then
      raise exception 'أثناء الاشتراك النشط استخدم طلب زيادة السعة، ولا يمكن تخفيض الحد قبل انتهاء الدورة';
    end if;
    new.amount := new.requested_customer_limit;
  elsif new.request_type = 'upgrade' then
    if not found or v_sub.status <> 'active' or v_sub.ends_at <= now() then
      raise exception 'لا يمكن زيادة السعة بعد انتهاء الاشتراك؛ قدم طلب تجديد';
    end if;
    if new.requested_customer_limit <= v_sub.customer_limit then
      raise exception 'عدد العملاء الجديد يجب أن يكون أكبر من الحد الحالي';
    end if;
    v_days := greatest(0, extract(epoch from (v_sub.ends_at - now())) / 86400.0);
    v_total_days := greatest(1, extract(epoch from (v_sub.ends_at - v_sub.starts_at)) / 86400.0);
    new.amount := round(((new.requested_customer_limit - v_sub.customer_limit) * v_days / v_total_days)::numeric, 2);
  end if;
  new.updated_at := now();
  return new;
end $$;

revoke execute on function public.prepare_platform_subscription_request() from public, anon, authenticated;
