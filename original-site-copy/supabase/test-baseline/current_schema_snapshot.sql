-- TEST-ONLY schema snapshot generated from catalog metadata in net-lite-main.

-- Schema only: no merchant/customer rows, auth users, storage objects, or secrets.

-- Do not apply to production. This file is intentionally outside supabase/migrations.

create extension if not exists pgcrypto with schema extensions;

create extension if not exists "uuid-ossp" with schema extensions;

create type public.app_role as enum ('owner');

create sequence public."invoice_seq" increment by 1 minvalue 1 maxvalue 9223372036854775807 start with 1001 cache 1 no cycle;

create table public."allowed_emails" (
  "email" text not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."app_settings" (
  "id" smallint default 1 not null,
  "business_name" text default 'Net Lite – نت لايت'::text not null,
  "business_phone" text default ''::text not null,
  "payment_numbers" text default ''::text not null,
  "payment_template" text default 'مرحبًا {الاسم} 👋
فاتورة اشتراك {الباقة} لدورة {الدورة} بقيمة {المبلغ} جنيه.
برجاء السداد على: {أرقام_الدفع}
شكرًا لثقتك في Net Lite – نت لايت'::text not null,
  "booking_template" text default 'مرحبًا {الاسم} 👋
تم تسجيل حجزك لباقة {الباقة} بسعر {المبلغ} جنيه.
موعد التجديد: {موعد_التجديد}، وتنزل الفاتورة يوم {موعد_الفاتورة}.
سنتواصل معك فور التفعيل.
Net Lite – نت لايت'::text not null,
  "invoice_footer" text default 'شكرًا لتعاملكم مع Net Lite – نت لايت'::text not null,
  "auto_generate_invoices" boolean default true not null,
  "updated_at" timestamp with time zone default now() not null,
  "whatsapp_direct" boolean default true not null,
  "whatsapp_auto_booking" boolean default false not null,
  "whatsapp_auto_paid" boolean default false not null,
  "whatsapp_test_number" text default ''::text not null,
  "paid_template" text default 'مرحبًا {الاسم} 👋
تم استلام مبلغ {المبلغ} جنيه لاشتراك {الباقة} ({الدورة}). شكرًا لك!
Net Lite – نت لايت'::text not null,
  "whatsapp_last_attempt_at" timestamp with time zone,
  "whatsapp_last_success_at" timestamp with time zone
);

create table public."assistant_actions" (
  "id" uuid default gen_random_uuid() not null,
  "owner_id" uuid not null,
  "thread_id" uuid not null,
  "kind" text not null,
  "payload" jsonb not null,
  "preview" jsonb not null,
  "state" text default 'pending'::text not null,
  "result" jsonb,
  "error" text,
  "created_at" timestamp with time zone default now() not null,
  "expires_at" timestamp with time zone default (now() + '1 day'::interval) not null,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."assistant_recipients" (
  "id" uuid default gen_random_uuid() not null,
  "action_id" uuid not null,
  "customer_id" uuid not null,
  "customer_name" text not null,
  "phone" text not null,
  "body" text not null,
  "kind" text not null,
  "invoice_ids" uuid[] default '{}'::uuid[] not null,
  "state" text default 'pending'::text not null,
  "provider_message_id" text,
  "error" text,
  "sent_at" timestamp with time zone,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."assistant_settings" (
  "owner_id" uuid not null,
  "model" text default 'gemini-2.5-flash'::text not null,
  "encrypted_api_key" text,
  "updated_at" timestamp with time zone default now() not null,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."customers" (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null,
  "whatsapp_number" text default ''::text not null,
  "renewal_number" text default ''::text not null,
  "notes" text default ''::text not null,
  "status" text default 'active'::text not null,
  "previous_status" text,
  "is_vip" boolean default false not null,
  "auto_invoice" boolean default true not null,
  "archived_at" timestamp with time zone,
  "activated_at" timestamp with time zone,
  "legacy_id" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."family_groups" (
  "id" uuid default gen_random_uuid() not null,
  "group_number" text not null,
  "name" text default ''::text not null,
  "kind" text default 'family'::text not null,
  "expiry_date" date,
  "notes" text default ''::text not null,
  "legacy_id" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."invoice_image_cleanup_queue" (
  "id" uuid default gen_random_uuid() not null,
  "tenant_id" uuid not null,
  "path" text not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."invoice_skips" (
  "subscription_id" uuid not null,
  "billing_period" date not null,
  "created_at" timestamp with time zone default now() not null,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."invoices" (
  "id" uuid default gen_random_uuid() not null,
  "invoice_number" text not null,
  "customer_id" uuid not null,
  "subscription_id" uuid,
  "amount" numeric(10,2) default 0 not null,
  "billing_period" date,
  "invoice_date" date default cairo_today() not null,
  "due_date" date default cairo_today() not null,
  "status" text default 'pending'::text not null,
  "paid_at" timestamp with time zone,
  "payment_notes" text default ''::text not null,
  "transfer_from" text default ''::text not null,
  "image_path" text,
  "image_url" text,
  "payment_request_sent_at" timestamp with time zone,
  "reminder_sent_at" timestamp with time zone,
  "legacy_id" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "payment_deadline_at" timestamp with time zone,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."merchant_issue_reports" (
  "id" uuid default gen_random_uuid() not null,
  "tenant_id" uuid not null,
  "submitted_by" uuid not null,
  "issue_description" text not null,
  "issue_location" text not null,
  "status" text default 'open'::text not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."notification_preferences" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "tenant_id" uuid,
  "category" text not null,
  "enabled" boolean default true not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."package_history" (
  "id" uuid default gen_random_uuid() not null,
  "subscription_id" uuid not null,
  "customer_id" uuid not null,
  "package_name" text default ''::text not null,
  "size_gb" numeric(10,2) default 0 not null,
  "price" numeric(10,2) default 0 not null,
  "note" text default ''::text not null,
  "created_at" timestamp with time zone default now() not null,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."packages" (
  "id" uuid default gen_random_uuid() not null,
  "code" text default ''::text not null,
  "name" text not null,
  "type" text default 'mobile'::text not null,
  "size_gb" numeric(10,2) default 0 not null,
  "price" numeric(10,2) default 0 not null,
  "is_active" boolean default true not null,
  "notes" text default ''::text not null,
  "legacy_id" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."pending_application_push_subscriptions" (
  "id" uuid default gen_random_uuid() not null,
  "application_id" uuid not null,
  "endpoint" text not null,
  "p256dh" text not null,
  "auth_secret" text not null,
  "expiration_time" bigint,
  "user_agent" text,
  "created_at" timestamp with time zone default now() not null,
  "expires_at" timestamp with time zone default (now() + '7 days'::interval) not null
);

create table public."platform_announcements" (
  "id" uuid default gen_random_uuid() not null,
  "title" text not null,
  "body" text not null,
  "created_by" uuid not null,
  "recipient_count" integer default 0 not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."platform_assistant_settings" (
  "owner_id" uuid not null,
  "model" text default 'gemini-2.5-flash'::text not null,
  "encrypted_api_key" text,
  "updated_at" timestamp with time zone default now() not null
);

create table public."platform_audit_log" (
  "id" uuid default gen_random_uuid() not null,
  "actor_user_id" uuid,
  "action" text not null,
  "entity_table" text not null,
  "entity_id" text,
  "old_status" text,
  "new_status" text,
  "created_at" timestamp with time zone default now() not null
);

create table public."platform_payment_methods" (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null,
  "method_type" text not null,
  "account_number" text default ''::text not null,
  "instructions" text default ''::text not null,
  "is_active" boolean default true not null,
  "sort_order" integer default 0 not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."platform_subscription_requests" (
  "id" uuid default gen_random_uuid() not null,
  "tenant_id" uuid not null,
  "requested_by" uuid not null,
  "request_type" text not null,
  "requested_customer_limit" integer not null,
  "amount" numeric(12,2) default 0 not null,
  "payment_method_id" uuid not null,
  "transfer_from" text default ''::text not null,
  "is_bank_transfer" boolean default false not null,
  "proof_path" text not null,
  "status" text default 'pending'::text not null,
  "admin_note" text default ''::text not null,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "merchant_note" text default ''::text not null,
  "payment_method_name_snapshot" text,
  "payment_method_type_snapshot" text,
  "payment_account_snapshot" text,
  "payment_instructions_snapshot" text
);

create table public."platform_subscriptions" (
  "id" uuid default gen_random_uuid() not null,
  "tenant_id" uuid not null,
  "customer_limit" integer default 10 not null,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "status" text default 'free'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."platform_tenant_presence" (
  "tenant_id" uuid not null,
  "last_seen_at" timestamp with time zone default now() not null
);

create table public."push_subscriptions" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "tenant_id" uuid,
  "endpoint" text not null,
  "p256dh" text not null,
  "auth_secret" text not null,
  "expiration_time" bigint,
  "user_agent" text,
  "enabled" boolean default true not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."subscriptions" (
  "id" uuid default gen_random_uuid() not null,
  "customer_id" uuid not null,
  "package_id" uuid,
  "package_type" text default 'mobile'::text not null,
  "package_name" text default ''::text not null,
  "size_gb" numeric(10,2) default 0 not null,
  "price" numeric(10,2) default 0 not null,
  "label" text default ''::text not null,
  "activation_number" text default ''::text not null,
  "line_number" text default ''::text not null,
  "imei" text default ''::text not null,
  "family_number" text default ''::text not null,
  "activation_date" date,
  "renewal_day" smallint default 1 not null,
  "status" text default 'active'::text not null,
  "notes" text default ''::text not null,
  "legacy_id" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "tenant_id" uuid default current_tenant_id() not null
);

create table public."tenant_application_onboarding" (
  "application_id" uuid not null,
  "tenant_id" uuid,
  "invited_user_id" uuid,
  "membership_id" uuid,
  "step" text default 'claimed'::text not null,
  "state" text default 'processing'::text not null,
  "last_error" text,
  "started_by" uuid,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "completed_at" timestamp with time zone
);

create table public."tenant_applications" (
  "id" uuid default gen_random_uuid() not null,
  "contact_name" text not null,
  "business_name" text not null,
  "email" text not null,
  "phone" text default ''::text not null,
  "notes" text default ''::text not null,
  "status" text default 'pending'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "reviewed_at" timestamp with time zone,
  "reviewed_by" uuid
);

create table public."tenant_assistant_threads" (
  "id" uuid default gen_random_uuid() not null,
  "tenant_id" uuid not null,
  "owner_id" uuid not null,
  "thread_id" uuid not null,
  "title" text default 'محادثة جديدة'::text not null,
  "messages" jsonb default '[]'::jsonb not null,
  "contents" jsonb default '[]'::jsonb not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."tenant_memberships" (
  "id" uuid default gen_random_uuid() not null,
  "tenant_id" uuid not null,
  "user_id" uuid not null,
  "role" text not null,
  "status" text default 'active'::text not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."tenant_settings" (
  "tenant_id" uuid not null,
  "business_name" text default 'Net Lite – نت لايت'::text not null,
  "business_phone" text default ''::text not null,
  "payment_numbers" text default ''::text not null,
  "payment_template" text default '🌐 *NET LITE*
🧾 *فاتورة التجديد*
━━━━━━━━━━━━
👤 اسم العميل: {الاسم}
📱 الرقم المشترك: {رقم_الاشتراك}
📦 الباقة: {الباقة}
💰 سعر الباقة: {المبلغ} جنيه
━━━━━━━━━━━━
💳 *طريقة الدفع*
{أرقام_الدفع}
أو محفظة إلكترونية Insta Pay
━━━━━━━━━━━━
📩 *بعد التحويل برجاء إرسال:*
🧾 صورة إيصال التحويل.
📱 رقم الهاتف الذي تم التحويل منه.
━━━━━━━━━━━━
⚠️ *تنبيه مهم*
في حالة عدم السداد قبل الموعد النهائي المحدد، سيتم إزالة رقمك من الباقة.
❤️ شكرًا لثقتكم في NET LITE'::text not null,
  "booking_template" text default '🌐 *NET LITE*
✅ *تأكيد الحجز*
━━━━━━━━━━━━
تم تسجيل حجزك بنجاح ❤️

👤 اسم العميل: {الاسم}
📱 رقم الواتساب: {رقم_الواتساب}
📞 الرقم المشترك: {رقم_الاشتراك}
📦 الباقة المحجوزة: {الباقة}
💰 سعر الباقة: {المبلغ} جنيه
📅 موعد التفعيل: {موعد_التفعيل}
💳 طريقة الدفع: الدفع بعد التفعيل.
🧾 موعد نزول الفاتورة: {موعد_الفاتورة}
━━━━━━━━━━━━
🎉 *تم تأكيد حجزك بنجاح.*
برجاء انتظار موعد التفعيل، وسيتم التواصل معك عند إتمام الاشتراك.
_شكرًا لثقتكم في NET LITE ❤️_'::text not null,
  "invoice_footer" text default 'شكرًا لتعاملكم مع Net Lite – نت لايت'::text not null,
  "auto_generate_invoices" boolean default true not null,
  "updated_at" timestamp with time zone default now() not null,
  "whatsapp_direct" boolean default true not null,
  "whatsapp_auto_booking" boolean default false not null,
  "whatsapp_auto_paid" boolean default false not null,
  "whatsapp_test_number" text default ''::text not null,
  "paid_template" text default '🌐 *NET LITE*
🧾 *فاتورة دفع*
━━━━━━━━━━━━
دي تفاصيل الدفع الخاصة بحضرتك:

👤 اسم العميل: {الاسم}
📱 رقم الواتساب: {رقم_الواتساب}
📞 رقم الاشتراك: {رقم_الاشتراك}
👨‍👩‍👧 رقم العائلة: {رقم_العائلة}
📦 الباقة: {الباقة}
💰 المبلغ المدفوع: {المبلغ} جنيه
📅 تاريخ الدفع: {تاريخ_الدفع}
━━━━━━━━━━━━
✅ *تم استلام المبلغ بنجاح*
شكرًا لاختيارك نت لايت ❤️
_ثقتكم تهمنا – NET LITE_'::text not null,
  "whatsapp_last_attempt_at" timestamp with time zone,
  "whatsapp_last_success_at" timestamp with time zone
);

create table public."tenant_whatsapp_ai_settings" (
  "tenant_id" uuid not null,
  "enabled" boolean default false not null,
  "paused_until" timestamp with time zone,
  "updated_at" timestamp with time zone default now() not null
);

create table public."tenant_whatsapp_sessions" (
  "tenant_id" uuid not null,
  "omdaa_session_id" text not null,
  "connection_status" text default 'created'::text not null,
  "connected_phone" text,
  "connected_name" text,
  "last_connected_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."tenants" (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null,
  "slug" text not null,
  "status" text default 'trial'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."user_notifications" (
  "id" uuid default gen_random_uuid() not null,
  "recipient_user_id" uuid not null,
  "tenant_id" uuid,
  "audience" text not null,
  "category" text not null,
  "title" text not null,
  "body" text not null,
  "payload" jsonb default '{}'::jsonb not null,
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  "expires_at" timestamp with time zone,
  "push_sent_at" timestamp with time zone,
  "push_claimed_at" timestamp with time zone
);

create table public."user_roles" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "role" app_role not null
);

create table public."whatsapp_incoming_messages" (
  "id" uuid default gen_random_uuid() not null,
  "tenant_id" uuid not null,
  "provider_message_id" text not null,
  "from_number" text not null,
  "body" text not null,
  "status" text default 'received'::text not null,
  "reply_body" text,
  "error" text,
  "created_at" timestamp with time zone default now() not null,
  "processed_at" timestamp with time zone
);

create table public."whatsapp_messages" (
  "id" uuid default gen_random_uuid() not null,
  "created_at" timestamp with time zone default now() not null,
  "to_number" text not null,
  "body" text not null,
  "kind" text not null,
  "customer_id" uuid,
  "invoice_ids" uuid[] default '{}'::uuid[] not null,
  "status" text not null,
  "error" text,
  "provider_message_id" text,
  "tenant_id" uuid default current_tenant_id() not null
);

CREATE OR REPLACE FUNCTION public.apply_platform_subscription_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'storage'
AS $function$
DECLARE
  v_sub public.platform_subscriptions%rowtype;
  v_start timestamptz;
  v_has_subscription boolean;
  v_active_customer_count bigint;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'لا يمكن تغيير حالة طلب تمت مراجعته بالفعل';
    END IF;

    IF NEW.status = 'approved' THEN
      IF NEW.proof_path IS NULL OR NOT EXISTS (
        SELECT 1
        FROM storage.objects o
        WHERE o.bucket_id = 'platform-subscription-proofs'
          AND o.name = NEW.proof_path
      ) THEN
        RAISE EXCEPTION 'لا يمكن اعتماد الطلب دون وجود إثبات تحويل صالح';
      END IF;

      -- Serialize with customer inserts/restorations and request creation.
      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text, 0));

      SELECT count(*)
      INTO v_active_customer_count
      FROM public.customers
      WHERE tenant_id = NEW.tenant_id
        AND status <> 'archived';

      IF NEW.requested_customer_limit < greatest(10, v_active_customer_count) THEN
        RAISE EXCEPTION 'لا يمكن اعتماد سعة أقل من عدد العملاء الحاليين غير المؤرشفين. ارفض الطلب واطلب من التاجر تقديم طلب بسعة مناسبة.';
      END IF;

      SELECT *
      INTO v_sub
      FROM public.platform_subscriptions
      WHERE tenant_id = NEW.tenant_id
      FOR UPDATE;
      v_has_subscription := FOUND;

      -- Recheck request assumptions because the subscription may have changed
      -- after the merchant submitted this request.
      IF NEW.request_type = 'subscribe'
        AND v_has_subscription
        AND v_sub.status = 'active'
        AND v_sub.ends_at > now() THEN
        RAISE EXCEPTION 'يوجد اشتراك نشط بالفعل؛ لا يمكن اعتماد اشتراك جديد قبل انتهاء الدورة الحالية.';
      ELSIF NEW.request_type = 'renew' THEN
        IF NOT v_has_subscription OR v_sub.status = 'free' THEN
          RAISE EXCEPTION 'لا يوجد اشتراك مدفوع سابق لتجديده';
        END IF;
        IF v_sub.status = 'active'
          AND v_sub.ends_at > now()
          AND NEW.requested_customer_limit <> v_sub.customer_limit THEN
          RAISE EXCEPTION 'لا يمكن تخفيض السعة أثناء الاشتراك النشط. ارفض الطلب واطلب من التاجر تقديم طلب مناسب.';
        END IF;
      END IF;

      IF NEW.request_type = 'upgrade' THEN
        IF NOT v_has_subscription
          OR v_sub.status <> 'active'
          OR v_sub.ends_at IS NULL
          OR v_sub.ends_at <= now() THEN
          RAISE EXCEPTION 'انتهى الاشتراك قبل اعتماد الزيادة';
        END IF;
        IF NEW.requested_customer_limit <= v_sub.customer_limit THEN
          RAISE EXCEPTION 'سعة الزيادة يجب أن تكون أكبر من الحد الحالي';
        END IF;

        UPDATE public.platform_subscriptions
        SET customer_limit = NEW.requested_customer_limit, updated_at = now()
        WHERE tenant_id = NEW.tenant_id;
      ELSE
        v_start := CASE
          WHEN NEW.request_type = 'renew' AND v_has_subscription AND v_sub.ends_at > now()
            THEN v_sub.ends_at
          ELSE now()
        END;

        INSERT INTO public.platform_subscriptions(
          tenant_id, customer_limit, starts_at, ends_at, status, updated_at
        )
        VALUES (
          NEW.tenant_id,
          NEW.requested_customer_limit,
          v_start,
          v_start + interval '1 month',
          'active',
          now()
        )
        ON CONFLICT (tenant_id) DO UPDATE SET
          customer_limit = EXCLUDED.customer_limit,
          starts_at = EXCLUDED.starts_at,
          ends_at = EXCLUDED.ends_at,
          status = 'active',
          updated_at = now();
      END IF;

      NEW.reviewed_at := now();
    ELSIF NEW.status = 'rejected' THEN
      NEW.reviewed_at := now();
    END IF;
  END IF;

  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_execute_action(p_id uuid, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE a public.assistant_actions; p jsonb; r jsonb; target uuid; affected integer; tenant uuid := public.current_tenant_id(); c public.customers; s public.subscriptions; i public.invoices; pkg public.packages;
BEGIN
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
INSERT INTO public.customers(tenant_id,name,whatsapp_number,renewal_number,notes,status,is_vip,auto_invoice,activated_at) VALUES(tenant,p->>'name',coalesce(p->>'whatsapp_number',''),coalesce(p->>'renewal_number',''),coalesce(p->>'notes',''),coalesce(p->>'status','reserved'),false,true,CASE WHEN p->>'status'='active' THEN now() ELSE NULL END) RETURNING id INTO target;
IF p ? 'package_id' THEN SELECT * INTO pkg FROM public.packages WHERE id=(p->>'package_id')::uuid AND tenant_id=tenant AND is_active; IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير موجودة أو غير نشطة'; END IF;
INSERT INTO public.subscriptions(tenant_id,customer_id,package_id,package_type,package_name,size_gb,price,renewal_day,line_number,activation_number) VALUES(tenant,target,pkg.id,pkg.type,pkg.name,pkg.size_gb,pkg.price,(p->>'renewal_day')::smallint,coalesce(p->>'line_number',''),coalesce(p->>'activation_number','')); END IF;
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
END $function$
;

CREATE OR REPLACE FUNCTION public.capture_platform_payment_method_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_method public.platform_payment_methods%rowtype;
BEGIN
  SELECT *
  INTO v_method
  FROM public.platform_payment_methods
  WHERE id = NEW.payment_method_id
    AND is_active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طريقة الدفع غير متاحة';
  END IF;

  NEW.payment_method_name_snapshot := v_method.name;
  NEW.payment_method_type_snapshot := v_method.method_type;
  NEW.payment_account_snapshot := v_method.account_number;
  NEW.payment_instructions_snapshot := v_method.instructions;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_tenant_account_data(p_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_tenant_id uuid;
begin
  if exists (select 1 from public.user_roles where user_id = p_user_id and role = 'owner') then
    raise exception 'Platform owner accounts cannot be deleted from merchant settings';
  end if;

  select tenant_id into v_tenant_id
  from public.tenant_memberships
  where user_id = p_user_id and role = 'owner' and status = 'active';

  if v_tenant_id is null then
    raise exception 'Only an active tenant owner can delete this account';
  end if;

  delete from public.invoice_image_cleanup_queue where tenant_id = v_tenant_id;
  delete from public.assistant_recipients where tenant_id = v_tenant_id;
  delete from public.invoice_skips where tenant_id = v_tenant_id;
  delete from public.package_history where tenant_id = v_tenant_id;
  delete from public.invoices where tenant_id = v_tenant_id;
  delete from public.whatsapp_messages where tenant_id = v_tenant_id;
  delete from public.assistant_actions where tenant_id = v_tenant_id;
  delete from public.assistant_settings where tenant_id = v_tenant_id;
  delete from public.subscriptions where tenant_id = v_tenant_id;
  delete from public.customers where tenant_id = v_tenant_id;
  delete from public.packages where tenant_id = v_tenant_id;
  delete from public.family_groups where tenant_id = v_tenant_id;
  delete from public.tenants where id = v_tenant_id;
  return v_tenant_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.enforce_one_tenant_application_per_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  normalized_email text;
  email_identity text;
  excluded_application_id uuid := NULL;
BEGIN
  normalized_email := pg_catalog.lower(pg_catalog.btrim(NEW.email));
  NEW.email := normalized_email;

  -- Enforce basic email structure at the database boundary as well as in the
  -- browser. This prevents malformed multi-@ addresses from being interpreted
  -- as Gmail aliases and blocking a legitimate mailbox.
  IF normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' THEN
    RAISE EXCEPTION 'A valid email address is required.'
      USING ERRCODE = '23514',
            CONSTRAINT = 'tenant_applications_email_check';
  END IF;

  email_identity := public.tenant_application_email_identity(normalized_email);

  IF TG_OP = 'UPDATE' THEN
    excluded_application_id := OLD.id;
    IF email_identity = public.tenant_application_email_identity(OLD.email) THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Serialize concurrent submissions for the same canonical mailbox.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(email_identity, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.tenant_applications AS existing
    WHERE public.tenant_application_email_identity(existing.email) = email_identity
      AND existing.id IS DISTINCT FROM excluded_application_id
  ) THEN
    RAISE EXCEPTION 'An onboarding request already exists for this email address.'
      USING ERRCODE = '23505',
            CONSTRAINT = 'tenant_applications_one_request_per_email';
  END IF;

  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.force_customer_auto_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  new.auto_invoice := true;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.generate_due_invoices()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  t date := public.cairo_today();
  total integer := 0;
  d1 date;
  d15 date;
  n1 date;
  tenant uuid := public.current_tenant_id();
  should_generate boolean;
BEGIN
  IF NOT public.is_tenant_admin() OR tenant IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;
  SELECT auto_generate_invoices INTO should_generate
  FROM public.tenant_settings WHERE tenant_id = tenant;
  IF NOT coalesce(should_generate, false) THEN RETURN 0; END IF;
  d1 := date_trunc('month', t)::date;
  d15 := d1 + 14;
  n1 := (d1 + interval '1 month')::date;
  total := total + public.generate_invoices(d1);
  IF t >= public.invoice_issue_date(d15) THEN total := total + public.generate_invoices(d15); END IF;
  IF t >= public.invoice_issue_date(n1) THEN total := total + public.generate_invoices(n1); END IF;
  RETURN total;
END;
$function$
;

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
  IF extract(day from p_period) NOT IN (1, 15) THEN
    RAISE EXCEPTION 'موعد التجديد يجب أن يكون يوم 1 أو 15';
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
$function$
;

CREATE OR REPLACE FUNCTION public.guard_platform_subscription_request_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF (
    to_jsonb(NEW) - ARRAY['status', 'admin_note', 'reviewed_by', 'reviewed_at', 'updated_at']
  ) IS DISTINCT FROM (
    to_jsonb(OLD) - ARRAY['status', 'admin_note', 'reviewed_by', 'reviewed_at', 'updated_at']
  ) THEN
    RAISE EXCEPTION 'لا يمكن تعديل بيانات طلب الاشتراك أو مبلغ الدفع أو إثبات التحويل بعد إرساله';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.reviewed_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'يجب تسجيل مالك المنصة الذي نفّذ قرار المراجعة';
    END IF;
  ELSE
    IF NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
      OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at THEN
      RAISE EXCEPTION 'لا يمكن تعديل بيانات المراجعة دون تغيير حالة الطلب';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_tenant_writes_for_platform_subscription()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_tenant uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_count bigint;
  v_consumes_capacity boolean := false;
BEGIN
  IF public.is_owner() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_tenant := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  IF v_tenant IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'customers' THEN
    IF TG_OP = 'INSERT' THEN
      v_consumes_capacity := NEW.status <> 'archived';
    ELSIF TG_OP = 'UPDATE' THEN
      v_consumes_capacity := OLD.status = 'archived' AND NEW.status <> 'archived';
    END IF;

    IF v_consumes_capacity THEN
      -- Use a tenant-scoped transaction lock, including for free-tier tenants
      -- that do not yet have a platform_subscriptions row.
      PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text, 0));
    END IF;
  END IF;

  SELECT *
  INTO v_sub
  FROM public.platform_subscriptions
  WHERE tenant_id = v_tenant;

  IF FOUND AND v_sub.status = 'active' AND v_sub.ends_at <= now() THEN
    UPDATE public.platform_subscriptions
    SET status = 'expired', updated_at = now()
    WHERE tenant_id = v_tenant;
    RAISE EXCEPTION 'انتهى اشتراك المنصة. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  END IF;

  IF FOUND AND v_sub.status = 'expired' THEN
    RAISE EXCEPTION 'اشتراك المنصة منتهي. يمكنك عرض بياناتك فقط، ولإجراء أي تعديل يرجى تجديد الاشتراك.';
  END IF;

  IF v_consumes_capacity THEN
    SELECT count(*)
    INTO v_count
    FROM public.customers
    WHERE tenant_id = v_tenant
      AND status <> 'archived';

    IF v_count >= COALESCE(v_sub.customer_limit, 10) THEN
      RAISE EXCEPTION 'وصلت للحد الأقصى للعملاء في خطتك. اختر اشتراكًا أكبر لإضافة عملاء جدد.';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not exists (
    select 1
    from public.tenant_applications
    where lower(trim(email)) = lower(trim(new.email))
      and status = 'inviting'
  ) then
    raise exception 'التسجيل مغلق: لا يمكن إنشاء حساب إلا بدعوة معتمدة من مالك المنصة';
  end if;

  -- Tenant membership and role are assigned by the owner-only
  -- approve-tenant-application Edge Function after the invite succeeds.
  -- Never grant the platform-level owner role from this Auth trigger.
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.import_backup(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
begin
  if not public.is_owner() then raise exception 'غير مصرح'; end if;
  return public.import_backup_internal(payload);
end;
$function$
;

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
      v_day := case when nl_num(r->>'renewal_day') = 15 then 15 else 1 end;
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
    if v_period is not null and extract(day from v_period) not in (1,15) and v_sub is not null then
      v_period := nl_nearest_cycle(v_period, (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant));
    end if;
    if v_period is not null and (v_sub is null or extract(day from v_period) not in (1,15)) then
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
$function$
;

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
IF extract(day from NEW.billing_period) NOT IN (1,15) OR (v_day IS NOT NULL AND v_day <> extract(day from NEW.billing_period)) THEN RAISE EXCEPTION 'دورة التجديد لا تطابق مجموعة الخط'; END IF;
v_day := extract(day from NEW.billing_period); v_issue := public.invoice_issue_date(NEW.billing_period);
ELSE v_issue := NEW.due_date; END IF;
NEW.payment_deadline_at := CASE WHEN v_day IS NOT NULL THEN public.payment_deadline(v_issue,v_day) ELSE (NEW.due_date::timestamp + interval '16 hours') AT TIME ZONE 'Africa/Cairo' END;
END IF;
RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.invoices_defaults()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.invoice_number is null or new.invoice_number = '' then
    new.invoice_number := 'NL-' || to_char(coalesce(new.due_date, public.cairo_today()), 'YYYYMM') || '-' || nextval('public.invoice_seq');
  end if;
  if new.status = 'paid' and new.paid_at is null then new.paid_at := now(); end if;
  if new.status = 'pending' then new.paid_at := null; end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.invoices_remember_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Retention cleanup is not a user-requested invoice cancellation, so it
  -- must not create an invoice_skips entry that blocks future generation.
  if current_setting('app.invoice_retention_cleanup', true) is distinct from 'on'
     and old.subscription_id is not null
     and old.billing_period is not null
     and exists (select 1 from public.subscriptions where id = old.subscription_id) then
    insert into public.invoice_skips(subscription_id, billing_period)
    values (old.subscription_id, old.billing_period)
    on conflict do nothing;
  end if;

  return old;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.issue_scheduled_renewal_invoices()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t date := public.cairo_today();
  p date;
  n integer;
  total integer := 0;
  tenant_row record;
BEGIN
  IF extract(day FROM t) NOT IN (12, 28) THEN RETURN 0; END IF;
  p := CASE
    WHEN extract(day FROM t) = 12 THEN date_trunc('month', t)::date + 14
    ELSE (date_trunc('month', t) + interval '1 month')::date
  END;

  FOR tenant_row IN
    SELECT ts.tenant_id
    FROM public.tenant_settings ts
    JOIN public.tenants ten ON ten.id = ts.tenant_id
    WHERE ts.auto_generate_invoices = true
      AND ten.status = 'active'
  LOOP
    INSERT INTO public.invoices(tenant_id, customer_id, subscription_id, amount, billing_period, invoice_date, due_date)
    SELECT tenant_row.tenant_id, s.customer_id, s.id, s.price, p, t, public.invoice_issue_date(p)
    FROM public.subscriptions s
    JOIN public.customers c
      ON c.id = s.customer_id
     AND c.tenant_id = tenant_row.tenant_id
    WHERE s.tenant_id = tenant_row.tenant_id
      AND s.status = 'active'
      AND c.status IN ('active', 'reserved')
      AND c.auto_invoice
      AND s.renewal_day = extract(day FROM p)
      AND (s.activation_date IS NULL OR s.activation_date <= p)
      AND NOT EXISTS (
        SELECT 1 FROM public.invoice_skips k
        WHERE k.tenant_id = tenant_row.tenant_id
          AND k.subscription_id = s.id
          AND k.billing_period = p
      )
    ON CONFLICT (subscription_id, billing_period) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
  END LOOP;
  RETURN total;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.keep_latest_two_customer_invoices()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Serialize concurrent invoice creation for the same customer.
  perform pg_advisory_xact_lock(hashtextextended(new.customer_id::text, 0));
  perform set_config('app.invoice_retention_cleanup', 'on', true);

  with ranked as (
    select id,
           row_number() over (
             order by invoice_date desc, created_at desc, id desc
           ) as row_num
    from public.invoices
    where customer_id = new.customer_id
  ),
  deleted as (
    delete from public.invoices i
    using ranked r
    where i.id = r.id
      and r.row_num > 2
    returning i.tenant_id, i.image_path
  )
  insert into public.invoice_image_cleanup_queue (tenant_id, path)
  select tenant_id, image_path
  from deleted
  where image_path is not null and image_path <> '';

  perform set_config('app.invoice_retention_cleanup', 'off', true);
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.keep_latest_two_customer_package_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Serialize concurrent history writes for the same customer.
  perform pg_advisory_xact_lock(hashtextextended(new.customer_id::text, 1));

  delete from public.package_history h
  where h.tenant_id = new.tenant_id
    and h.customer_id = new.customer_id
    and h.id in (
      select older.id
      from public.package_history older
      where older.tenant_id = new.tenant_id
        and older.customer_id = new.customer_id
      order by older.created_at desc, older.id desc
      offset 2
    );

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.nl_date(_v text)
 RETURNS date
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
begin
  if _v is null or _v = '' then return null; end if;
  return (_v::timestamptz)::date;
exception when others then
  begin return _v::date; exception when others then return null; end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.nl_ts(_v text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
begin
  if _v is null or _v = '' then return null; end if;
  return _v::timestamptz;
exception when others then return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.packages_propagate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.price is distinct from old.price or new.size_gb is distinct from old.size_gb
     or new.name is distinct from old.name or new.type is distinct from old.type then
    perform set_config('netlite.change_note', 'تحديث تلقائي من إعدادات الباقات', true);
    update public.subscriptions
      set price = new.price, size_gb = new.size_gb, package_name = new.name, package_type = new.type
      where package_id = new.id;
    -- unpaid invoices that are not due yet follow the new price
    if new.price is distinct from old.price then
      update public.invoices i set amount = new.price
        from public.subscriptions s
        where i.subscription_id = s.id and s.package_id = new.id
          and i.status = 'pending' and i.due_date >= public.cairo_today();
    end if;
    perform set_config('netlite.change_note', '', true);
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prepare_platform_subscription_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_sub public.platform_subscriptions%rowtype;
  v_days numeric;
  v_total_days numeric;
  v_active_customer_count bigint;
  v_has_subscription boolean;
  v_method_type text;
BEGIN
  IF public.is_owner() THEN
    RAISE EXCEPTION 'حساب مالك المنصة لا يمكنه إنشاء طلب اشتراك كتاجر';
  END IF;

  IF NEW.tenant_id <> public.current_tenant_id() OR NEW.requested_by <> auth.uid() THEN
    RAISE EXCEPTION 'غير مسموح بإنشاء طلب اشتراك لهذا النشاط';
  END IF;

  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'حالة الطلب الأولية يجب أن تكون قيد المراجعة';
  END IF;

  SELECT m.method_type
  INTO v_method_type
  FROM public.platform_payment_methods m
  WHERE m.id = NEW.payment_method_id
    AND m.is_active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طريقة الدفع غير متاحة';
  END IF;

  IF NEW.is_bank_transfer IS DISTINCT FROM (v_method_type = 'bank') THEN
    RAISE EXCEPTION 'نوع التحويل لا يتوافق مع طريقة الدفع المختارة';
  END IF;

  -- Serialize request creation with customer inserts/restorations and approval.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text, 0));

  SELECT *
  INTO v_sub
  FROM public.platform_subscriptions
  WHERE tenant_id = NEW.tenant_id;
  v_has_subscription := FOUND;

  SELECT count(*)
  INTO v_active_customer_count
  FROM public.customers
  WHERE tenant_id = NEW.tenant_id
    AND status <> 'archived';

  IF NEW.requested_customer_limit < greatest(10, v_active_customer_count) THEN
    RAISE EXCEPTION 'السعة المطلوبة أقل من عدد العملاء الحاليين. اختر سعة لا تقل عن عدد عملائك غير المؤرشفين.';
  END IF;

  IF NEW.request_type = 'subscribe' THEN
    IF v_has_subscription AND v_sub.status = 'active' AND v_sub.ends_at > now() THEN
      RAISE EXCEPTION 'لديك اشتراك نشط؛ استخدم طلب زيادة السعة أو التجديد';
    END IF;
    NEW.amount := NEW.requested_customer_limit;
  ELSIF NEW.request_type = 'renew' THEN
    IF NOT v_has_subscription OR v_sub.status = 'free' THEN
      RAISE EXCEPTION 'لا يوجد اشتراك سابق لتجديده';
    END IF;
    IF v_sub.status = 'active' AND v_sub.ends_at > now()
      AND NEW.requested_customer_limit <> v_sub.customer_limit THEN
      RAISE EXCEPTION 'أثناء الاشتراك النشط استخدم طلب زيادة السعة، ولا يمكن تخفيض الحد قبل انتهاء الدورة';
    END IF;
    NEW.amount := NEW.requested_customer_limit;
  ELSIF NEW.request_type = 'upgrade' THEN
    IF NOT v_has_subscription OR v_sub.status <> 'active' OR v_sub.ends_at <= now() THEN
      RAISE EXCEPTION 'لا يمكن زيادة السعة بعد انتهاء الاشتراك؛ قدم طلب تجديد';
    END IF;
    IF NEW.requested_customer_limit <= v_sub.customer_limit THEN
      RAISE EXCEPTION 'عدد العملاء الجديد يجب أن يكون أكبر من الحد الحالي';
    END IF;
    v_days := greatest(0, extract(epoch from (v_sub.ends_at - now())) / 86400.0);
    v_total_days := greatest(1, extract(epoch from (v_sub.ends_at - v_sub.starts_at)) / 86400.0);
    NEW.amount := round(((NEW.requested_customer_limit - v_sub.customer_limit) * v_days / v_total_days)::numeric, 2);
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.prevent_platform_announcement_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
BEGIN
  RAISE EXCEPTION 'Platform announcements are append-only.'
    USING ERRCODE = '42501';
END;
$function$
;

CREATE OR REPLACE FUNCTION public.prevent_platform_audit_log_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'Platform audit log is append-only';
END;
$function$
;

CREATE OR REPLACE FUNCTION public.prevent_platform_owner_membership_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner_user_id uuid;
BEGIN
  SELECT ur.user_id
    INTO v_owner_user_id
  FROM public.user_roles ur
  WHERE ur.role = 'owner'
  LIMIT 1;

  IF (TG_OP = 'INSERT' AND NEW.user_id = v_owner_user_id)
     OR (TG_OP = 'DELETE' AND OLD.user_id = v_owner_user_id)
     OR (TG_OP = 'UPDATE' AND (
       OLD.user_id = v_owner_user_id
       OR NEW.user_id = v_owner_user_id
     )) THEN
    RAISE EXCEPTION 'The platform owner tenant membership is protected from insertion, update, or deletion.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.prevent_platform_owner_role_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF OLD.role = 'owner' THEN
    RAISE EXCEPTION 'The single platform owner assignment is protected from update or deletion.'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.record_platform_audit_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_actor uuid;
  v_entity_id text;
  v_old_status text;
  v_new_status text;
BEGIN
  v_actor := auth.uid();

  -- This first iteration records authenticated platform-owner actions only.
  -- Merchant activity and service-role jobs are intentionally excluded.
  IF v_actor IS NULL OR NOT public.is_owner() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_entity_id := to_jsonb(OLD)->>'id';
    v_old_status := to_jsonb(OLD)->>'status';
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_entity_id := coalesce(to_jsonb(NEW)->>'id', v_entity_id);
    v_new_status := to_jsonb(NEW)->>'status';
  END IF;

  INSERT INTO public.platform_audit_log (
    actor_user_id, action, entity_table, entity_id, old_status, new_status
  ) VALUES (
    v_actor, TG_OP, TG_TABLE_NAME, v_entity_id, v_old_status, v_new_status
  );

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.record_tenant_presence()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_tenant_id uuid;
BEGIN
  IF auth.uid() IS NULL OR public.is_owner() THEN
    RETURN;
  END IF;

  v_tenant_id := public.current_tenant_id();
  IF v_tenant_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tenants t
    WHERE t.id = v_tenant_id AND t.status IN ('active', 'trial')
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.platform_tenant_presence (tenant_id, last_seen_at)
  VALUES (v_tenant_id, now())
  ON CONFLICT (tenant_id)
  DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.save_tenant_assistant_thread(p_thread_id uuid, p_title text, p_messages jsonb, p_contents jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_tenant_id uuid;
begin
  if auth.uid() is null or not public.is_tenant_admin() then raise exception 'not authorized'; end if;
  v_tenant_id := public.current_tenant_id();
  if v_tenant_id is null then raise exception 'tenant unavailable'; end if;
  if jsonb_typeof(p_messages) <> 'array' or jsonb_array_length(p_messages) > 20 then raise exception 'conversation message limit exceeded'; end if;
  if jsonb_typeof(p_contents) <> 'array' then raise exception 'invalid conversation contents'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_tenant_id::text || auth.uid()::text, 0));
  insert into public.tenant_assistant_threads (tenant_id, owner_id, thread_id, title, messages, contents, updated_at)
  values (v_tenant_id, auth.uid(), p_thread_id, left(coalesce(nullif(p_title,''),'محادثة جديدة'), 200), p_messages, p_contents, now())
  on conflict (tenant_id, owner_id, thread_id) do update set title=excluded.title, messages=excluded.messages, contents=excluded.contents, updated_at=now();
  delete from public.tenant_assistant_threads where tenant_id=v_tenant_id and owner_id=auth.uid()
    and id not in (select id from public.tenant_assistant_threads where tenant_id=v_tenant_id and owner_id=auth.uid() order by updated_at desc, id desc limit 2);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.send_platform_announcement(p_title text, p_body text)
 RETURNS TABLE(announcement_id uuid, recipient_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_announcement_id uuid;
  v_recipient_count integer;
BEGIN
  IF v_actor IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only the single platform owner may send platform announcements.'
      USING ERRCODE = '42501';
  END IF;

  IF char_length(v_title) < 3 OR char_length(v_title) > 160 THEN
    RAISE EXCEPTION 'Announcement title must contain between 3 and 160 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_body) < 5 OR char_length(v_body) > 3000 THEN
    RAISE EXCEPTION 'Announcement body must contain between 5 and 3000 characters.'
      USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer
    INTO v_recipient_count
  FROM (
    SELECT DISTINCT tm.user_id, tm.tenant_id
    FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id
    WHERE tm.role = 'owner'
      AND tm.status = 'active'
      AND t.status = 'active'
      AND t.id <> public.platform_owner_tenant_id()
  ) recipients;

  IF v_recipient_count = 0 THEN
    RAISE EXCEPTION 'There are no active merchant owners to receive this announcement.'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.platform_announcements (title, body, created_by, recipient_count)
  VALUES (v_title, v_body, v_actor, v_recipient_count)
  RETURNING id INTO v_announcement_id;

  INSERT INTO public.user_notifications (
    recipient_user_id,
    tenant_id,
    audience,
    category,
    title,
    body,
    payload
  )
  SELECT DISTINCT
    tm.user_id,
    tm.tenant_id,
    'merchant',
    'platform_announcement',
    v_title,
    v_body,
    jsonb_build_object('announcementId', v_announcement_id)
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.role = 'owner'
    AND tm.status = 'active'
    AND t.status = 'active'
    AND t.id <> public.platform_owner_tenant_id();

  RETURN QUERY SELECT v_announcement_id, v_recipient_count;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin new.updated_at = now(); return new; end;
$function$
;

CREATE OR REPLACE FUNCTION public.subs_apply_package()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare p public.packages%rowtype;
begin
  if new.package_id is not null and (tg_op = 'INSERT' or new.package_id is distinct from old.package_id) then
    select * into p from public.packages where id = new.package_id;
    if found then
      new.package_name := p.name;
      new.package_type := p.type;
      new.size_gb := p.size_gb;
      if tg_op = 'INSERT' and coalesce(new.price,0) = 0 then new.price := p.price; end if;
      if tg_op = 'UPDATE' and new.price is not distinct from old.price then new.price := p.price; end if;
    end if;
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.subs_ensure_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(trim(new.family_number),'') <> '' then
    insert into public.family_groups(group_number) values (trim(new.family_number)) on conflict (group_number) do nothing;
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.subs_log_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'INSERT' then
    insert into public.package_history(subscription_id, customer_id, package_name, size_gb, price, note)
    values (new.id, new.customer_id, new.package_name, new.size_gb, new.price, 'إضافة الخط');
  elsif new.package_name is distinct from old.package_name or new.size_gb is distinct from old.size_gb or new.price is distinct from old.price then
    insert into public.package_history(subscription_id, customer_id, package_name, size_gb, price, note)
    values (new.id, new.customer_id, new.package_name, new.size_gb, new.price,
      coalesce(nullif(current_setting('netlite.change_note', true), ''), 'تعديل الباقة'));
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.validate_platform_subscription_request_proof()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'storage'
AS $function$
BEGIN
  IF NEW.proof_path IS NULL OR btrim(NEW.proof_path) = '' THEN
    RAISE EXCEPTION 'يجب إرفاق إثبات التحويل قبل إرسال طلب الاشتراك';
  END IF;

  IF (storage.foldername(NEW.proof_path))[1] IS DISTINCT FROM NEW.tenant_id::text THEN
    RAISE EXCEPTION 'إثبات التحويل يجب أن يكون مرفوعًا داخل مجلد النشاط نفسه';
  END IF;

  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.cairo_today()
 RETURNS date
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$ select (now() at time zone 'Africa/Cairo')::date $function$
;

CREATE OR REPLACE FUNCTION public.complete_invoice_image_cleanup(p_ids uuid[])
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
  delete from public.invoice_image_cleanup_queue q
  where q.tenant_id = public.current_tenant_id()
    and q.id = any(coalesce(p_ids, '{}'::uuid[]));
$function$
;

CREATE OR REPLACE FUNCTION public.current_tenant_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
  SELECT tm.tenant_id
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = auth.uid()
    AND NOT public.is_owner()
    AND tm.status = 'active'
    AND t.status IN ('active', 'trial')
  LIMIT 1
$function$
;

CREATE OR REPLACE FUNCTION public.current_user_tenant_status()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
  SELECT t.status
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = auth.uid()
    AND NOT public.is_owner()
    AND tm.status = 'active'
  LIMIT 1
$function$
;

CREATE OR REPLACE FUNCTION public.dashboard_stats()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
WITH t AS (SELECT public.cairo_today() d), open_inv AS (SELECT i.* FROM public.invoices i JOIN public.customers c ON c.id=i.customer_id WHERE i.status='pending' AND c.status <> 'archived')
SELECT jsonb_build_object(
'active_customers',(SELECT count(*) FROM public.customers WHERE status='active'),
'reserved_customers',(SELECT count(*) FROM public.customers WHERE status='reserved'),
'archived_customers',(SELECT count(*) FROM public.customers WHERE status='archived'),
'active_lines',(SELECT count(*) FROM public.subscriptions s JOIN public.customers c ON c.id=s.customer_id WHERE s.status='active' AND c.status <> 'archived'),
'unpaid_invoices',(SELECT count(*) FROM open_inv),
'overdue_invoices',(SELECT count(*) FROM open_inv WHERE now()>payment_deadline_at),
'debtors',(SELECT count(DISTINCT customer_id) FROM open_inv),
'pending_amount',(SELECT coalesce(sum(amount),0) FROM open_inv),
'paid_amount_month',(SELECT coalesce(sum(amount),0) FROM public.invoices,t WHERE status='paid' AND date_trunc('month',paid_at AT TIME ZONE 'Africa/Cairo')=date_trunc('month',t.d)),
'paid_count_month',(SELECT count(*) FROM public.invoices,t WHERE status='paid' AND date_trunc('month',paid_at AT TIME ZONE 'Africa/Cairo')=date_trunc('month',t.d)),
'today',(SELECT d FROM t)); $function$
;

CREATE OR REPLACE FUNCTION public.get_invoice_image_cleanup_batch()
 RETURNS TABLE(id uuid, path text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select q.id, q.path
  from public.invoice_image_cleanup_queue q
  where q.tenant_id = public.current_tenant_id()
  order by q.created_at
  limit 100;
$function$
;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.user_roles
      WHERE user_id = _user_id
        AND role = _role
    )
$function$
;

CREATE OR REPLACE FUNCTION public.invoice_issue_date(p_period date)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when extract(day from p_period) = 15 then p_period - 3
    else ((date_trunc('month', p_period) - interval '1 month')::date + 27)
  end
$function$
;

CREATE OR REPLACE FUNCTION public.is_owner()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
  select public.has_role(auth.uid(), 'owner')
$function$
;

CREATE OR REPLACE FUNCTION public.is_tenant_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
  SELECT NOT public.is_owner()
    AND EXISTS (
      SELECT 1
      FROM public.tenant_memberships tm
      JOIN public.tenants t ON t.id = tm.tenant_id
      WHERE tm.user_id = auth.uid()
        AND tm.status = 'active'
        AND tm.role IN ('owner', 'admin')
        AND t.status IN ('active', 'trial')
    )
$function$
;

CREATE OR REPLACE FUNCTION public.nl_nearest_cycle(_d date, _day integer)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select c from (
    select (date_trunc('month', _d) + (k || ' month')::interval)::date + (_day - 1) as c
    from generate_series(-1, 1) k
  ) x order by abs(c - _d), c desc limit 1
$function$
;

CREATE OR REPLACE FUNCTION public.nl_num(_v text)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select nullif(regexp_replace(coalesce(_v,''), '[^0-9.]', '', 'g'), '')::numeric
$function$
;

CREATE OR REPLACE FUNCTION public.payment_deadline(p_issue date, p_renewal_day integer)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
SELECT ((CASE WHEN p_renewal_day = 15 THEN date_trunc('month', p_issue)::date + 13 ELSE (date_trunc('month', p_issue) + interval '1 month - 1 day')::date END)::timestamp + interval '16 hours') AT TIME ZONE 'Africa/Cairo';
$function$
;

CREATE OR REPLACE FUNCTION public.platform_owner_tenant_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
  SELECT tm.tenant_id
  FROM public.user_roles ur
  JOIN public.tenant_memberships tm ON tm.user_id = ur.user_id
  WHERE ur.user_id = auth.uid()
    AND ur.role = 'owner'
    AND tm.role = 'owner'
    AND tm.status = 'active'
  LIMIT 1
$function$
;

CREATE OR REPLACE FUNCTION public.signup_allowed(_email text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.allowed_emails where lower(email) = lower(trim(_email)))
$function$
;

CREATE OR REPLACE FUNCTION public.tenant_application_email_identity(input_email text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN pg_catalog.split_part(pg_catalog.lower(pg_catalog.btrim(input_email)), '@', 2)
         IN ('gmail.com', 'googlemail.com')
    THEN
      pg_catalog.regexp_replace(
        pg_catalog.split_part(
          pg_catalog.split_part(
            pg_catalog.lower(pg_catalog.split_part(pg_catalog.btrim(input_email), '@', 1)),
            '+',
            1
          ),
          '@',
          1
        ),
        '[.]',
        '',
        'g'
      ) || '@gmail.com'
    ELSE pg_catalog.lower(pg_catalog.btrim(input_email))
  END;
$function$
;

alter table public."allowed_emails" add constraint "allowed_emails_pkey" PRIMARY KEY (email);

alter table public."app_settings" add constraint "app_settings_id_check" CHECK (id = 1);

alter table public."app_settings" add constraint "app_settings_pkey" PRIMARY KEY (id);

alter table public."assistant_actions" add constraint "assistant_actions_pkey" PRIMARY KEY (id);

alter table public."assistant_actions" add constraint "assistant_actions_state_check" CHECK (state = ANY (ARRAY['pending'::text, 'confirmed'::text, 'running'::text, 'completed'::text, 'failed'::text, 'cancelled'::text]));

alter table public."assistant_actions" add constraint "assistant_actions_tenant_id_id_key" UNIQUE (tenant_id, id);

alter table public."assistant_recipients" add constraint "assistant_recipients_action_id_fkey" FOREIGN KEY (action_id) REFERENCES assistant_actions(id) ON DELETE CASCADE;

alter table public."assistant_recipients" add constraint "assistant_recipients_action_id_phone_key" UNIQUE (action_id, phone);

alter table public."assistant_recipients" add constraint "assistant_recipients_pkey" PRIMARY KEY (id);

alter table public."assistant_recipients" add constraint "assistant_recipients_state_check" CHECK (state = ANY (ARRAY['pending'::text, 'sending'::text, 'accepted'::text, 'failed'::text, 'unknown'::text]));

alter table public."assistant_recipients" add constraint "assistant_recipients_tenant_action_fkey" FOREIGN KEY (tenant_id, action_id) REFERENCES assistant_actions(tenant_id, id) ON DELETE CASCADE;

alter table public."assistant_recipients" add constraint "assistant_recipients_tenant_customer_fkey" FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE;

alter table public."assistant_settings" add constraint "assistant_settings_pkey" PRIMARY KEY (owner_id);

alter table public."customers" add constraint "customers_legacy_id_key" UNIQUE (legacy_id);

alter table public."customers" add constraint "customers_pkey" PRIMARY KEY (id);

alter table public."customers" add constraint "customers_status_check" CHECK (status = ANY (ARRAY['active'::text, 'reserved'::text, 'archived'::text]));

alter table public."customers" add constraint "customers_tenant_id_id_key" UNIQUE (tenant_id, id);

alter table public."family_groups" add constraint "family_groups_group_number_key" UNIQUE (group_number);

alter table public."family_groups" add constraint "family_groups_kind_check" CHECK (kind = ANY (ARRAY['family'::text, 'emerald'::text]));

alter table public."family_groups" add constraint "family_groups_legacy_id_key" UNIQUE (legacy_id);

alter table public."family_groups" add constraint "family_groups_pkey" PRIMARY KEY (id);

alter table public."invoice_image_cleanup_queue" add constraint "invoice_image_cleanup_queue_pkey" PRIMARY KEY (id);

alter table public."invoice_skips" add constraint "invoice_skips_pkey" PRIMARY KEY (subscription_id, billing_period);

alter table public."invoice_skips" add constraint "invoice_skips_subscription_id_fkey" FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE;

alter table public."invoice_skips" add constraint "invoice_skips_tenant_subscription_fkey" FOREIGN KEY (tenant_id, subscription_id) REFERENCES subscriptions(tenant_id, id) ON DELETE CASCADE;

alter table public."invoices" add constraint "invoices_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;

alter table public."invoices" add constraint "invoices_invoice_number_key" UNIQUE (invoice_number);

alter table public."invoices" add constraint "invoices_legacy_id_key" UNIQUE (legacy_id);

alter table public."invoices" add constraint "invoices_pkey" PRIMARY KEY (id);

alter table public."invoices" add constraint "invoices_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'paid'::text]));

alter table public."invoices" add constraint "invoices_subscription_id_billing_period_key" UNIQUE (subscription_id, billing_period);

alter table public."invoices" add constraint "invoices_subscription_id_fkey" FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL;

alter table public."invoices" add constraint "invoices_tenant_customer_fkey" FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE;

alter table public."invoices" add constraint "invoices_tenant_subscription_fkey" FOREIGN KEY (tenant_id, subscription_id) REFERENCES subscriptions(tenant_id, id) ON DELETE SET NULL (subscription_id);

alter table public."merchant_issue_reports" add constraint "merchant_issue_reports_issue_description_check" CHECK (char_length(TRIM(BOTH FROM issue_description)) >= 5 AND char_length(TRIM(BOTH FROM issue_description)) <= 5000);

alter table public."merchant_issue_reports" add constraint "merchant_issue_reports_issue_location_check" CHECK (char_length(TRIM(BOTH FROM issue_location)) >= 2 AND char_length(TRIM(BOTH FROM issue_location)) <= 500);

alter table public."merchant_issue_reports" add constraint "merchant_issue_reports_pkey" PRIMARY KEY (id);

alter table public."merchant_issue_reports" add constraint "merchant_issue_reports_status_check" CHECK (status = ANY (ARRAY['open'::text, 'in_progress'::text, 'resolved'::text]));

alter table public."merchant_issue_reports" add constraint "merchant_issue_reports_submitted_by_fkey" FOREIGN KEY (submitted_by) REFERENCES auth.users(id) ON DELETE RESTRICT;

alter table public."merchant_issue_reports" add constraint "merchant_issue_reports_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."notification_preferences" add constraint "notification_preferences_category_check" CHECK (category = ANY (ARRAY['invoice_created'::text, 'subscription_status'::text, 'subscription_reminder'::text, 'customer_activity'::text, 'line_activity'::text, 'whatsapp_status'::text, 'merchant_application'::text, 'subscription_request'::text, 'capacity_request'::text, 'problem_report'::text, 'payment_proof'::text]));

alter table public."notification_preferences" add constraint "notification_preferences_pkey" PRIMARY KEY (id);

alter table public."notification_preferences" add constraint "notification_preferences_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."notification_preferences" add constraint "notification_preferences_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."package_history" add constraint "package_history_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;

alter table public."package_history" add constraint "package_history_pkey" PRIMARY KEY (id);

alter table public."package_history" add constraint "package_history_subscription_id_fkey" FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE;

alter table public."package_history" add constraint "package_history_tenant_customer_fkey" FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE;

alter table public."package_history" add constraint "package_history_tenant_subscription_fkey" FOREIGN KEY (tenant_id, subscription_id) REFERENCES subscriptions(tenant_id, id) ON DELETE CASCADE;

alter table public."packages" add constraint "packages_legacy_id_key" UNIQUE (legacy_id);

alter table public."packages" add constraint "packages_pkey" PRIMARY KEY (id);

alter table public."packages" add constraint "packages_tenant_id_id_key" UNIQUE (tenant_id, id);

alter table public."packages" add constraint "packages_type_check" CHECK (type = ANY (ARRAY['mobile'::text, 'air'::text]));

alter table public."pending_application_push_subscriptions" add constraint "pending_application_push_subscriptions_application_id_fkey" FOREIGN KEY (application_id) REFERENCES tenant_applications(id) ON DELETE CASCADE;

alter table public."pending_application_push_subscriptions" add constraint "pending_application_push_subscriptions_application_id_key" UNIQUE (application_id);

alter table public."pending_application_push_subscriptions" add constraint "pending_application_push_subscriptions_endpoint_key" UNIQUE (endpoint);

alter table public."pending_application_push_subscriptions" add constraint "pending_application_push_subscriptions_pkey" PRIMARY KEY (id);

alter table public."platform_announcements" add constraint "platform_announcements_body_check" CHECK (char_length(btrim(body)) >= 5 AND char_length(btrim(body)) <= 3000);

alter table public."platform_announcements" add constraint "platform_announcements_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE RESTRICT;

alter table public."platform_announcements" add constraint "platform_announcements_pkey" PRIMARY KEY (id);

alter table public."platform_announcements" add constraint "platform_announcements_recipient_count_check" CHECK (recipient_count >= 0);

alter table public."platform_announcements" add constraint "platform_announcements_title_check" CHECK (char_length(btrim(title)) >= 3 AND char_length(btrim(title)) <= 160);

alter table public."platform_assistant_settings" add constraint "platform_assistant_settings_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."platform_assistant_settings" add constraint "platform_assistant_settings_pkey" PRIMARY KEY (owner_id);

alter table public."platform_audit_log" add constraint "platform_audit_log_action_check" CHECK (action = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text]));

alter table public."platform_audit_log" add constraint "platform_audit_log_pkey" PRIMARY KEY (id);

alter table public."platform_payment_methods" add constraint "platform_payment_methods_method_type_check" CHECK (method_type = ANY (ARRAY['instapay'::text, 'wallet'::text, 'bank'::text]));

alter table public."platform_payment_methods" add constraint "platform_payment_methods_pkey" PRIMARY KEY (id);

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_amount_check" CHECK (amount >= 0::numeric);

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_payment_method_id_fkey" FOREIGN KEY (payment_method_id) REFERENCES platform_payment_methods(id) ON DELETE SET NULL;

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_pkey" PRIMARY KEY (id);

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_proof_path_tenant_check" CHECK (proof_path IS NULL OR proof_path ~~ (tenant_id::text || '/%'::text));

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_request_type_check" CHECK (request_type = ANY (ARRAY['subscribe'::text, 'renew'::text, 'upgrade'::text]));

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_requested_by_fkey" FOREIGN KEY (requested_by) REFERENCES auth.users(id);

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_requested_customer_limit_check" CHECK (requested_customer_limit >= 10);

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]));

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."platform_subscription_requests" add constraint "platform_subscription_requests_transfer_source_check" CHECK (is_bank_transfer OR length(btrim(transfer_from)) > 0);

alter table public."platform_subscriptions" add constraint "platform_subscriptions_check" CHECK (status = 'free'::text AND starts_at IS NULL AND ends_at IS NULL OR status <> 'free'::text AND starts_at IS NOT NULL AND ends_at IS NOT NULL);

alter table public."platform_subscriptions" add constraint "platform_subscriptions_customer_limit_check" CHECK (customer_limit >= 10);

alter table public."platform_subscriptions" add constraint "platform_subscriptions_pkey" PRIMARY KEY (id);

alter table public."platform_subscriptions" add constraint "platform_subscriptions_status_check" CHECK (status = ANY (ARRAY['free'::text, 'active'::text, 'expired'::text]));

alter table public."platform_subscriptions" add constraint "platform_subscriptions_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."platform_subscriptions" add constraint "platform_subscriptions_tenant_id_key" UNIQUE (tenant_id);

alter table public."platform_tenant_presence" add constraint "platform_tenant_presence_pkey" PRIMARY KEY (tenant_id);

alter table public."platform_tenant_presence" add constraint "platform_tenant_presence_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."push_subscriptions" add constraint "push_subscriptions_endpoint_key" UNIQUE (endpoint);

alter table public."push_subscriptions" add constraint "push_subscriptions_pkey" PRIMARY KEY (id);

alter table public."push_subscriptions" add constraint "push_subscriptions_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."push_subscriptions" add constraint "push_subscriptions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."subscriptions" add constraint "subscriptions_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;

alter table public."subscriptions" add constraint "subscriptions_legacy_id_key" UNIQUE (legacy_id);

alter table public."subscriptions" add constraint "subscriptions_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE SET NULL;

alter table public."subscriptions" add constraint "subscriptions_package_type_check" CHECK (package_type = ANY (ARRAY['mobile'::text, 'air'::text]));

alter table public."subscriptions" add constraint "subscriptions_pkey" PRIMARY KEY (id);

alter table public."subscriptions" add constraint "subscriptions_renewal_day_check" CHECK (renewal_day = ANY (ARRAY[1, 15]));

alter table public."subscriptions" add constraint "subscriptions_status_check" CHECK (status = ANY (ARRAY['active'::text, 'archived'::text]));

alter table public."subscriptions" add constraint "subscriptions_tenant_customer_fkey" FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE;

alter table public."subscriptions" add constraint "subscriptions_tenant_id_id_key" UNIQUE (tenant_id, id);

alter table public."subscriptions" add constraint "subscriptions_tenant_package_fkey" FOREIGN KEY (tenant_id, package_id) REFERENCES packages(tenant_id, id) ON DELETE SET NULL (package_id);

alter table public."tenant_application_onboarding" add constraint "tenant_application_onboarding_application_id_fkey" FOREIGN KEY (application_id) REFERENCES tenant_applications(id) ON DELETE CASCADE;

alter table public."tenant_application_onboarding" add constraint "tenant_application_onboarding_invited_user_id_fkey" FOREIGN KEY (invited_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table public."tenant_application_onboarding" add constraint "tenant_application_onboarding_pkey" PRIMARY KEY (application_id);

alter table public."tenant_application_onboarding" add constraint "tenant_application_onboarding_started_by_fkey" FOREIGN KEY (started_by) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table public."tenant_application_onboarding" add constraint "tenant_application_onboarding_state_check" CHECK (state = ANY (ARRAY['processing'::text, 'recovery_required'::text, 'completed'::text, 'rolled_back'::text]));

alter table public."tenant_application_onboarding" add constraint "tenant_application_onboarding_step_check" CHECK (step = ANY (ARRAY['claimed'::text, 'tenant_created'::text, 'settings_created'::text, 'user_invited'::text, 'membership_created'::text, 'completed'::text]));

alter table public."tenant_application_onboarding" add constraint "tenant_application_onboarding_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE SET NULL;

alter table public."tenant_applications" add constraint "tenant_applications_business_name_check" CHECK (char_length(TRIM(BOTH FROM business_name)) >= 2 AND char_length(TRIM(BOTH FROM business_name)) <= 160);

alter table public."tenant_applications" add constraint "tenant_applications_contact_name_check" CHECK (char_length(TRIM(BOTH FROM contact_name)) >= 2 AND char_length(TRIM(BOTH FROM contact_name)) <= 120);

alter table public."tenant_applications" add constraint "tenant_applications_email_check" CHECK (char_length(TRIM(BOTH FROM email)) >= 5 AND char_length(TRIM(BOTH FROM email)) <= 254);

alter table public."tenant_applications" add constraint "tenant_applications_notes_check" CHECK (char_length(notes) <= 2000);

alter table public."tenant_applications" add constraint "tenant_applications_phone_check" CHECK (char_length(phone) <= 40);

alter table public."tenant_applications" add constraint "tenant_applications_pkey" PRIMARY KEY (id);

alter table public."tenant_applications" add constraint "tenant_applications_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;

alter table public."tenant_applications" add constraint "tenant_applications_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'inviting'::text, 'approved'::text, 'rejected'::text]));

alter table public."tenant_assistant_threads" add constraint "tenant_assistant_threads_contents_array" CHECK (jsonb_typeof(contents) = 'array'::text);

alter table public."tenant_assistant_threads" add constraint "tenant_assistant_threads_messages_array" CHECK (jsonb_typeof(messages) = 'array'::text AND jsonb_array_length(messages) <= 20);

alter table public."tenant_assistant_threads" add constraint "tenant_assistant_threads_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."tenant_assistant_threads" add constraint "tenant_assistant_threads_pkey" PRIMARY KEY (id);

alter table public."tenant_assistant_threads" add constraint "tenant_assistant_threads_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."tenant_assistant_threads" add constraint "tenant_assistant_threads_unique" UNIQUE (tenant_id, owner_id, thread_id);

alter table public."tenant_memberships" add constraint "tenant_memberships_pkey" PRIMARY KEY (id);

alter table public."tenant_memberships" add constraint "tenant_memberships_role_check" CHECK (role = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text, 'staff'::text]));

alter table public."tenant_memberships" add constraint "tenant_memberships_status_check" CHECK (status = ANY (ARRAY['active'::text, 'invited'::text, 'suspended'::text]));

alter table public."tenant_memberships" add constraint "tenant_memberships_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."tenant_memberships" add constraint "tenant_memberships_tenant_id_user_id_key" UNIQUE (tenant_id, user_id);

alter table public."tenant_memberships" add constraint "tenant_memberships_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."tenant_memberships" add constraint "tenant_memberships_user_id_key" UNIQUE (user_id);

alter table public."tenant_settings" add constraint "tenant_settings_pkey" PRIMARY KEY (tenant_id);

alter table public."tenant_settings" add constraint "tenant_settings_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."tenant_whatsapp_ai_settings" add constraint "tenant_whatsapp_ai_settings_pkey" PRIMARY KEY (tenant_id);

alter table public."tenant_whatsapp_ai_settings" add constraint "tenant_whatsapp_ai_settings_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."tenant_whatsapp_sessions" add constraint "tenant_whatsapp_sessions_connection_status_check" CHECK (connection_status = ANY (ARRAY['created'::text, 'qr_pending'::text, 'connected'::text, 'disconnected'::text, 'failed'::text]));

alter table public."tenant_whatsapp_sessions" add constraint "tenant_whatsapp_sessions_omdaa_session_id_key" UNIQUE (omdaa_session_id);

alter table public."tenant_whatsapp_sessions" add constraint "tenant_whatsapp_sessions_pkey" PRIMARY KEY (tenant_id);

alter table public."tenant_whatsapp_sessions" add constraint "tenant_whatsapp_sessions_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."tenants" add constraint "tenants_pkey" PRIMARY KEY (id);

alter table public."tenants" add constraint "tenants_slug_key" UNIQUE (slug);

alter table public."tenants" add constraint "tenants_status_check" CHECK (status = ANY (ARRAY['trial'::text, 'active'::text, 'suspended'::text, 'cancelled'::text]));

alter table public."user_notifications" add constraint "user_notifications_audience_check" CHECK (audience = ANY (ARRAY['merchant'::text, 'owner'::text]));

alter table public."user_notifications" add constraint "user_notifications_audience_scope_check" CHECK (audience = 'owner'::text AND tenant_id IS NULL OR audience = 'merchant'::text AND tenant_id IS NOT NULL);

alter table public."user_notifications" add constraint "user_notifications_category_check" CHECK (category = ANY (ARRAY['invoice_created'::text, 'subscription_status'::text, 'subscription_reminder'::text, 'customer_activity'::text, 'line_activity'::text, 'whatsapp_status'::text, 'merchant_application'::text, 'subscription_request'::text, 'capacity_request'::text, 'problem_report'::text, 'payment_proof'::text, 'platform_announcement'::text]));

alter table public."user_notifications" add constraint "user_notifications_pkey" PRIMARY KEY (id);

alter table public."user_notifications" add constraint "user_notifications_recipient_user_id_fkey" FOREIGN KEY (recipient_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."user_notifications" add constraint "user_notifications_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."user_roles" add constraint "user_roles_pkey" PRIMARY KEY (id);

alter table public."user_roles" add constraint "user_roles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public."user_roles" add constraint "user_roles_user_id_role_key" UNIQUE (user_id, role);

alter table public."whatsapp_incoming_messages" add constraint "whatsapp_incoming_messages_pkey" PRIMARY KEY (id);

alter table public."whatsapp_incoming_messages" add constraint "whatsapp_incoming_messages_status_check" CHECK (status = ANY (ARRAY['received'::text, 'processing'::text, 'replied'::text, 'failed'::text]));

alter table public."whatsapp_incoming_messages" add constraint "whatsapp_incoming_messages_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

alter table public."whatsapp_incoming_messages" add constraint "whatsapp_incoming_messages_tenant_id_provider_message_id_key" UNIQUE (tenant_id, provider_message_id);

alter table public."whatsapp_messages" add constraint "whatsapp_messages_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;

alter table public."whatsapp_messages" add constraint "whatsapp_messages_kind_check" CHECK (kind = ANY (ARRAY['payment_request'::text, 'booking'::text, 'paid'::text, 'test'::text, 'custom'::text]));

alter table public."whatsapp_messages" add constraint "whatsapp_messages_pkey" PRIMARY KEY (id);

alter table public."whatsapp_messages" add constraint "whatsapp_messages_status_check" CHECK (status = ANY (ARRAY['sent'::text, 'failed'::text]));

alter table public."whatsapp_messages" add constraint "whatsapp_messages_tenant_customer_fkey" FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE SET NULL (customer_id);

CREATE INDEX assistant_actions_owner_created ON public.assistant_actions USING btree (owner_id, created_at DESC);

CREATE INDEX assistant_recipients_action_state ON public.assistant_recipients USING btree (action_id, state);

CREATE INDEX assistant_recipients_tenant_action_fk_idx ON public.assistant_recipients USING btree (tenant_id, action_id);

CREATE INDEX assistant_recipients_tenant_customer_fk_idx ON public.assistant_recipients USING btree (tenant_id, customer_id);

CREATE INDEX customers_renewal_idx ON public.customers USING btree (renewal_number);

CREATE INDEX customers_status_idx ON public.customers USING btree (status);

CREATE INDEX customers_tenant_created_idx ON public.customers USING btree (tenant_id, created_at DESC);

CREATE INDEX customers_whatsapp_idx ON public.customers USING btree (whatsapp_number);

CREATE INDEX invoice_image_cleanup_queue_tenant_created_idx ON public.invoice_image_cleanup_queue USING btree (tenant_id, created_at);

CREATE INDEX invoice_skips_tenant_subscription_fk_idx ON public.invoice_skips USING btree (tenant_id, subscription_id);

CREATE INDEX invoices_customer_idx ON public.invoices USING btree (customer_id);

CREATE INDEX invoices_period_idx ON public.invoices USING btree (billing_period);

CREATE INDEX invoices_status_idx ON public.invoices USING btree (status, due_date);

CREATE INDEX invoices_tenant_customer_fk_idx ON public.invoices USING btree (tenant_id, customer_id);

CREATE INDEX invoices_tenant_status_due_idx ON public.invoices USING btree (tenant_id, status, due_date);

CREATE INDEX invoices_tenant_subscription_fk_idx ON public.invoices USING btree (tenant_id, subscription_id);

CREATE INDEX merchant_issue_reports_created_at_idx ON public.merchant_issue_reports USING btree (created_at DESC);

CREATE INDEX merchant_issue_reports_submitted_by_fk_idx ON public.merchant_issue_reports USING btree (submitted_by);

CREATE INDEX merchant_issue_reports_tenant_id_idx ON public.merchant_issue_reports USING btree (tenant_id);

CREATE UNIQUE INDEX notification_preferences_scope_category_uidx ON public.notification_preferences USING btree (user_id, COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), category);

CREATE INDEX notification_preferences_tenant_fk_idx ON public.notification_preferences USING btree (tenant_id);

CREATE INDEX package_history_subscription_fk_idx ON public.package_history USING btree (subscription_id);

CREATE INDEX package_history_tenant_customer_fk_idx ON public.package_history USING btree (tenant_id, customer_id);

CREATE INDEX package_history_tenant_subscription_fk_idx ON public.package_history USING btree (tenant_id, subscription_id);

CREATE INDEX pkg_hist_customer_idx ON public.package_history USING btree (customer_id);

CREATE INDEX pending_application_push_subscriptions_expiry_idx ON public.pending_application_push_subscriptions USING btree (expires_at);

CREATE INDEX platform_announcements_created_at_idx ON public.platform_announcements USING btree (created_at DESC);

CREATE INDEX platform_audit_log_created_idx ON public.platform_audit_log USING btree (created_at DESC, id DESC);

CREATE INDEX platform_audit_log_entity_idx ON public.platform_audit_log USING btree (entity_table, entity_id, created_at DESC);

CREATE UNIQUE INDEX platform_subscription_requests_one_pending_per_tenant ON public.platform_subscription_requests USING btree (tenant_id) WHERE (status = 'pending'::text);

CREATE INDEX platform_subscription_requests_payment_method_idx ON public.platform_subscription_requests USING btree (payment_method_id);

CREATE INDEX platform_subscription_requests_requested_by_idx ON public.platform_subscription_requests USING btree (requested_by);

CREATE INDEX platform_subscription_requests_reviewed_by_idx ON public.platform_subscription_requests USING btree (reviewed_by);

CREATE INDEX platform_subscription_requests_status_created_idx ON public.platform_subscription_requests USING btree (status, created_at DESC);

CREATE INDEX platform_subscription_requests_tenant_created_idx ON public.platform_subscription_requests USING btree (tenant_id, created_at DESC);

CREATE INDEX push_subscriptions_tenant_fk_idx ON public.push_subscriptions USING btree (tenant_id);

CREATE INDEX push_subscriptions_user_scope_idx ON public.push_subscriptions USING btree (user_id, tenant_id, enabled);

CREATE INDEX subs_activation_idx ON public.subscriptions USING btree (activation_number);

CREATE INDEX subs_customer_idx ON public.subscriptions USING btree (customer_id);

CREATE INDEX subs_family_idx ON public.subscriptions USING btree (family_number);

CREATE INDEX subs_package_idx ON public.subscriptions USING btree (package_id);

CREATE INDEX subscriptions_tenant_customer_idx ON public.subscriptions USING btree (tenant_id, customer_id);

CREATE INDEX subscriptions_tenant_package_fk_idx ON public.subscriptions USING btree (tenant_id, package_id);

CREATE INDEX tenant_application_onboarding_state_updated_idx ON public.tenant_application_onboarding USING btree (state, updated_at DESC);

CREATE INDEX tenant_applications_email_identity_idx ON public.tenant_applications USING btree (tenant_application_email_identity(email));

CREATE UNIQUE INDEX tenant_applications_one_pending_email_idx ON public.tenant_applications USING btree (lower(email)) WHERE (status = 'pending'::text);

CREATE INDEX tenant_applications_reviewed_by_fk_idx ON public.tenant_applications USING btree (reviewed_by);

CREATE INDEX tenant_applications_status_created_idx ON public.tenant_applications USING btree (status, created_at DESC);

CREATE INDEX tenant_assistant_threads_owner_fk_idx ON public.tenant_assistant_threads USING btree (owner_id);

CREATE INDEX tenant_assistant_threads_owner_recent_idx ON public.tenant_assistant_threads USING btree (tenant_id, owner_id, updated_at DESC);

CREATE INDEX tenant_memberships_tenant_role_idx ON public.tenant_memberships USING btree (tenant_id, role, status);

CREATE INDEX tenant_whatsapp_sessions_status_idx ON public.tenant_whatsapp_sessions USING btree (connection_status);

CREATE INDEX tenants_status_created_idx ON public.tenants USING btree (status, created_at DESC);

CREATE UNIQUE INDEX user_notifications_event_dedupe_idx ON public.user_notifications USING btree (recipient_user_id, category, ((payload ->> 'eventId'::text))) WHERE ((payload ? 'eventId'::text) AND (jsonb_typeof((payload -> 'eventId'::text)) = 'string'::text));

CREATE INDEX user_notifications_recipient_created_idx ON public.user_notifications USING btree (recipient_user_id, created_at DESC);

CREATE INDEX user_notifications_tenant_created_idx ON public.user_notifications USING btree (tenant_id, created_at DESC);

CREATE UNIQUE INDEX user_roles_single_platform_owner_uidx ON public.user_roles USING btree (role) WHERE (role = 'owner'::app_role);

CREATE INDEX whatsapp_incoming_messages_conversation_idx ON public.whatsapp_incoming_messages USING btree (tenant_id, from_number, created_at DESC);

CREATE INDEX whatsapp_messages_created_idx ON public.whatsapp_messages USING btree (created_at DESC);

CREATE INDEX whatsapp_messages_customer_idx ON public.whatsapp_messages USING btree (customer_id);

CREATE INDEX whatsapp_messages_tenant_created_idx ON public.whatsapp_messages USING btree (tenant_id, created_at DESC);

CREATE INDEX whatsapp_messages_tenant_customer_fk_idx ON public.whatsapp_messages USING btree (tenant_id, customer_id);

alter table public."allowed_emails" alter column "created_at" set default now();

alter table public."allowed_emails" enable row level security;

create policy "owner manages allowed emails" on public."allowed_emails" as permissive for all to authenticated using (is_owner()) with check (is_owner());

alter table public."app_settings" alter column "id" set default 1;

alter table public."app_settings" alter column "business_name" set default 'Net Lite – نت لايت'::text;

alter table public."app_settings" alter column "business_phone" set default ''::text;

alter table public."app_settings" alter column "payment_numbers" set default ''::text;

alter table public."app_settings" alter column "payment_template" set default 'مرحبًا {الاسم} 👋
فاتورة اشتراك {الباقة} لدورة {الدورة} بقيمة {المبلغ} جنيه.
برجاء السداد على: {أرقام_الدفع}
شكرًا لثقتك في Net Lite – نت لايت'::text;

alter table public."app_settings" alter column "booking_template" set default 'مرحبًا {الاسم} 👋
تم تسجيل حجزك لباقة {الباقة} بسعر {المبلغ} جنيه.
موعد التجديد: {موعد_التجديد}، وتنزل الفاتورة يوم {موعد_الفاتورة}.
سنتواصل معك فور التفعيل.
Net Lite – نت لايت'::text;

alter table public."app_settings" alter column "invoice_footer" set default 'شكرًا لتعاملكم مع Net Lite – نت لايت'::text;

alter table public."app_settings" alter column "auto_generate_invoices" set default true;

alter table public."app_settings" alter column "updated_at" set default now();

alter table public."app_settings" alter column "whatsapp_direct" set default true;

alter table public."app_settings" alter column "whatsapp_auto_booking" set default false;

alter table public."app_settings" alter column "whatsapp_auto_paid" set default false;

alter table public."app_settings" alter column "whatsapp_test_number" set default ''::text;

alter table public."app_settings" alter column "paid_template" set default 'مرحبًا {الاسم} 👋
تم استلام مبلغ {المبلغ} جنيه لاشتراك {الباقة} ({الدورة}). شكرًا لك!
Net Lite – نت لايت'::text;

alter table public."app_settings" enable row level security;

create policy "owner all settings" on public."app_settings" as permissive for all to authenticated using (is_owner()) with check (is_owner());

CREATE TRIGGER settings_updated BEFORE UPDATE ON app_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

alter table public."assistant_actions" alter column "id" set default gen_random_uuid();

alter table public."assistant_actions" alter column "state" set default 'pending'::text;

alter table public."assistant_actions" alter column "created_at" set default now();

alter table public."assistant_actions" alter column "expires_at" set default (now() + '1 day'::interval);

alter table public."assistant_actions" alter column "tenant_id" set default current_tenant_id();

alter table public."assistant_actions" enable row level security;

create policy "tenant owners read assistant actions" on public."assistant_actions" as permissive for select to authenticated using (((tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND (owner_id = ( SELECT auth.uid() AS uid))));

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON assistant_actions FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."assistant_recipients" alter column "id" set default gen_random_uuid();

alter table public."assistant_recipients" alter column "invoice_ids" set default '{}'::uuid[];

alter table public."assistant_recipients" alter column "state" set default 'pending'::text;

alter table public."assistant_recipients" alter column "tenant_id" set default current_tenant_id();

alter table public."assistant_recipients" enable row level security;

create policy "tenant owners read assistant recipients" on public."assistant_recipients" as permissive for select to authenticated using (((tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND (EXISTS ( SELECT 1
   FROM assistant_actions a
  WHERE ((a.id = assistant_recipients.action_id) AND (a.tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND (a.owner_id = ( SELECT auth.uid() AS uid)))))));

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON assistant_recipients FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."assistant_settings" alter column "model" set default 'gemini-2.5-flash'::text;

alter table public."assistant_settings" alter column "updated_at" set default now();

alter table public."assistant_settings" alter column "tenant_id" set default current_tenant_id();

alter table public."assistant_settings" enable row level security;

create policy "tenant owners manage assistant settings" on public."assistant_settings" as permissive for all to authenticated using (((tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND (owner_id = ( SELECT auth.uid() AS uid)))) with check (((tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND (owner_id = ( SELECT auth.uid() AS uid))));

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON assistant_settings FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."customers" alter column "id" set default gen_random_uuid();

alter table public."customers" alter column "whatsapp_number" set default ''::text;

alter table public."customers" alter column "renewal_number" set default ''::text;

alter table public."customers" alter column "notes" set default ''::text;

alter table public."customers" alter column "status" set default 'active'::text;

alter table public."customers" alter column "is_vip" set default false;

alter table public."customers" alter column "auto_invoice" set default true;

alter table public."customers" alter column "created_at" set default now();

alter table public."customers" alter column "updated_at" set default now();

alter table public."customers" alter column "tenant_id" set default current_tenant_id();

alter table public."customers" enable row level security;

create policy "tenant members manage customers" on public."customers" as permissive for all to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER customers_force_auto_invoice BEFORE INSERT OR UPDATE OF auto_invoice ON customers FOR EACH ROW EXECUTE FUNCTION force_customer_auto_invoice();

CREATE TRIGGER customers_updated BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."family_groups" alter column "id" set default gen_random_uuid();

alter table public."family_groups" alter column "name" set default ''::text;

alter table public."family_groups" alter column "kind" set default 'family'::text;

alter table public."family_groups" alter column "notes" set default ''::text;

alter table public."family_groups" alter column "created_at" set default now();

alter table public."family_groups" alter column "updated_at" set default now();

alter table public."family_groups" alter column "tenant_id" set default current_tenant_id();

alter table public."family_groups" enable row level security;

create policy "tenant members manage family groups" on public."family_groups" as permissive for all to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER groups_updated BEFORE UPDATE ON family_groups FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON family_groups FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."invoice_image_cleanup_queue" alter column "id" set default gen_random_uuid();

alter table public."invoice_image_cleanup_queue" alter column "created_at" set default now();

alter table public."invoice_image_cleanup_queue" enable row level security;

create policy "tenant admins delete invoice image cleanup queue" on public."invoice_image_cleanup_queue" as permissive for delete to authenticated using (((tenant_id = current_tenant_id()) AND is_tenant_admin()));

create policy "tenant admins read invoice image cleanup queue" on public."invoice_image_cleanup_queue" as permissive for select to authenticated using (((tenant_id = current_tenant_id()) AND is_tenant_admin()));

alter table public."invoice_skips" alter column "created_at" set default now();

alter table public."invoice_skips" alter column "tenant_id" set default current_tenant_id();

alter table public."invoice_skips" enable row level security;

create policy "tenant members manage invoice skips" on public."invoice_skips" as permissive for all to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON invoice_skips FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."invoices" alter column "id" set default gen_random_uuid();

alter table public."invoices" alter column "amount" set default 0;

alter table public."invoices" alter column "invoice_date" set default cairo_today();

alter table public."invoices" alter column "due_date" set default cairo_today();

alter table public."invoices" alter column "status" set default 'pending'::text;

alter table public."invoices" alter column "payment_notes" set default ''::text;

alter table public."invoices" alter column "transfer_from" set default ''::text;

alter table public."invoices" alter column "created_at" set default now();

alter table public."invoices" alter column "updated_at" set default now();

alter table public."invoices" alter column "tenant_id" set default current_tenant_id();

alter table public."invoices" enable row level security;

create policy "tenant members manage invoices" on public."invoices" as permissive for all to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER invoices_defaults_trg BEFORE INSERT OR UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION invoices_defaults();

CREATE TRIGGER invoices_keep_latest_two_customer_invoices AFTER INSERT OR UPDATE OF invoice_date, created_at ON invoices FOR EACH ROW EXECUTE FUNCTION keep_latest_two_customer_invoices();

CREATE TRIGGER invoices_payment_deadline BEFORE INSERT OR UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION invoice_set_payment_deadline();

CREATE TRIGGER invoices_remember_delete_trg AFTER DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION invoices_remember_delete();

CREATE TRIGGER invoices_updated BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."merchant_issue_reports" alter column "id" set default gen_random_uuid();

alter table public."merchant_issue_reports" alter column "status" set default 'open'::text;

alter table public."merchant_issue_reports" alter column "created_at" set default now();

alter table public."merchant_issue_reports" enable row level security;

create policy "Merchants submit reports for own tenant" on public."merchant_issue_reports" as permissive for insert to authenticated with check (((tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND (submitted_by = ( SELECT auth.uid() AS uid)) AND (NOT ( SELECT is_owner() AS is_owner))));

create policy "Platform owner reads all issue reports" on public."merchant_issue_reports" as permissive for select to authenticated using (( SELECT is_owner() AS is_owner));

create policy "Platform owner updates issue report status" on public."merchant_issue_reports" as permissive for update to authenticated using (is_owner()) with check (is_owner());

CREATE TRIGGER merchant_issue_reports_platform_audit AFTER INSERT OR DELETE OR UPDATE ON merchant_issue_reports FOR EACH ROW EXECUTE FUNCTION record_platform_audit_event();

alter table public."notification_preferences" alter column "id" set default gen_random_uuid();

alter table public."notification_preferences" alter column "enabled" set default true;

alter table public."notification_preferences" alter column "updated_at" set default now();

alter table public."notification_preferences" enable row level security;

create policy "notification_preferences_delete_own" on public."notification_preferences" as permissive for delete to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))));

create policy "notification_preferences_insert_own" on public."notification_preferences" as permissive for insert to authenticated with check (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))));

create policy "notification_preferences_select_own" on public."notification_preferences" as permissive for select to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))));

create policy "notification_preferences_update_own" on public."notification_preferences" as permissive for update to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id))))) with check (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))));

alter table public."package_history" alter column "id" set default gen_random_uuid();

alter table public."package_history" alter column "package_name" set default ''::text;

alter table public."package_history" alter column "size_gb" set default 0;

alter table public."package_history" alter column "price" set default 0;

alter table public."package_history" alter column "note" set default ''::text;

alter table public."package_history" alter column "created_at" set default now();

alter table public."package_history" alter column "tenant_id" set default current_tenant_id();

alter table public."package_history" enable row level security;

create policy "tenant members manage package history" on public."package_history" as permissive for all to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER package_history_keep_latest_two AFTER INSERT OR UPDATE OF created_at ON package_history FOR EACH ROW EXECUTE FUNCTION keep_latest_two_customer_package_history();

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON package_history FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."packages" alter column "id" set default gen_random_uuid();

alter table public."packages" alter column "code" set default ''::text;

alter table public."packages" alter column "type" set default 'mobile'::text;

alter table public."packages" alter column "size_gb" set default 0;

alter table public."packages" alter column "price" set default 0;

alter table public."packages" alter column "is_active" set default true;

alter table public."packages" alter column "notes" set default ''::text;

alter table public."packages" alter column "created_at" set default now();

alter table public."packages" alter column "updated_at" set default now();

alter table public."packages" alter column "tenant_id" set default current_tenant_id();

alter table public."packages" enable row level security;

create policy "tenant members manage packages" on public."packages" as permissive for all to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER packages_propagate_trg AFTER UPDATE ON packages FOR EACH ROW EXECUTE FUNCTION packages_propagate();

CREATE TRIGGER packages_updated BEFORE UPDATE ON packages FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON packages FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."pending_application_push_subscriptions" alter column "id" set default gen_random_uuid();

alter table public."pending_application_push_subscriptions" alter column "created_at" set default now();

alter table public."pending_application_push_subscriptions" alter column "expires_at" set default (now() + '7 days'::interval);

alter table public."pending_application_push_subscriptions" enable row level security;

alter table public."platform_announcements" alter column "id" set default gen_random_uuid();

alter table public."platform_announcements" alter column "recipient_count" set default 0;

alter table public."platform_announcements" alter column "created_at" set default now();

alter table public."platform_announcements" enable row level security;

create policy "platform owner reads announcements" on public."platform_announcements" as permissive for select to authenticated using (is_owner());

CREATE TRIGGER platform_announcements_append_only BEFORE DELETE OR UPDATE ON platform_announcements FOR EACH ROW EXECUTE FUNCTION prevent_platform_announcement_mutation();

CREATE TRIGGER platform_announcements_audit AFTER INSERT ON platform_announcements FOR EACH ROW EXECUTE FUNCTION record_platform_audit_event();

alter table public."platform_assistant_settings" alter column "model" set default 'gemini-2.5-flash'::text;

alter table public."platform_assistant_settings" alter column "updated_at" set default now();

alter table public."platform_assistant_settings" enable row level security;

create policy "platform owner manages own assistant settings" on public."platform_assistant_settings" as permissive for all to authenticated using (((owner_id = ( SELECT auth.uid() AS uid)) AND ( SELECT is_owner() AS is_owner))) with check (((owner_id = ( SELECT auth.uid() AS uid)) AND ( SELECT is_owner() AS is_owner)));

alter table public."platform_audit_log" alter column "id" set default gen_random_uuid();

alter table public."platform_audit_log" alter column "created_at" set default now();

alter table public."platform_audit_log" enable row level security;

create policy "platform owner reads audit log" on public."platform_audit_log" as permissive for select to authenticated using (is_owner());

CREATE TRIGGER platform_audit_log_immutable BEFORE DELETE OR UPDATE ON platform_audit_log FOR EACH ROW EXECUTE FUNCTION prevent_platform_audit_log_mutation();

alter table public."platform_payment_methods" alter column "id" set default gen_random_uuid();

alter table public."platform_payment_methods" alter column "account_number" set default ''::text;

alter table public."platform_payment_methods" alter column "instructions" set default ''::text;

alter table public."platform_payment_methods" alter column "is_active" set default true;

alter table public."platform_payment_methods" alter column "sort_order" set default 0;

alter table public."platform_payment_methods" alter column "created_at" set default now();

alter table public."platform_payment_methods" alter column "updated_at" set default now();

alter table public."platform_payment_methods" enable row level security;

create policy "active payment methods and owner can read" on public."platform_payment_methods" as permissive for select to authenticated using ((is_active OR is_owner()));

create policy "platform owner inserts payment methods" on public."platform_payment_methods" as permissive for insert to authenticated with check (is_owner());

create policy "platform owner updates payment methods" on public."platform_payment_methods" as permissive for update to authenticated using (is_owner()) with check (is_owner());

CREATE TRIGGER platform_payment_methods_platform_audit AFTER INSERT OR DELETE OR UPDATE ON platform_payment_methods FOR EACH ROW EXECUTE FUNCTION record_platform_audit_event();

alter table public."platform_subscription_requests" alter column "id" set default gen_random_uuid();

alter table public."platform_subscription_requests" alter column "amount" set default 0;

alter table public."platform_subscription_requests" alter column "transfer_from" set default ''::text;

alter table public."platform_subscription_requests" alter column "is_bank_transfer" set default false;

alter table public."platform_subscription_requests" alter column "status" set default 'pending'::text;

alter table public."platform_subscription_requests" alter column "admin_note" set default ''::text;

alter table public."platform_subscription_requests" alter column "created_at" set default now();

alter table public."platform_subscription_requests" alter column "updated_at" set default now();

alter table public."platform_subscription_requests" alter column "merchant_note" set default ''::text;

alter table public."platform_subscription_requests" enable row level security;

create policy "owner and tenant admins read subscription requests" on public."platform_subscription_requests" as permissive for select to authenticated using ((is_owner() OR ((tenant_id = current_tenant_id()) AND is_tenant_admin())));

create policy "platform owner reviews subscription requests" on public."platform_subscription_requests" as permissive for update to authenticated using (is_owner()) with check (is_owner());

create policy "tenant admins create own subscription requests" on public."platform_subscription_requests" as permissive for insert to authenticated with check (((NOT ( SELECT is_owner() AS is_owner)) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND (requested_by = ( SELECT auth.uid() AS uid)) AND ( SELECT is_tenant_admin() AS is_tenant_admin) AND (status = 'pending'::text)));

CREATE TRIGGER platform_subscription_requests_platform_audit AFTER INSERT OR DELETE OR UPDATE ON platform_subscription_requests FOR EACH ROW EXECUTE FUNCTION record_platform_audit_event();

CREATE TRIGGER trg_apply_platform_subscription_request BEFORE UPDATE OF status ON platform_subscription_requests FOR EACH ROW EXECUTE FUNCTION apply_platform_subscription_request();

CREATE TRIGGER trg_capture_platform_payment_method_snapshot BEFORE INSERT ON platform_subscription_requests FOR EACH ROW EXECUTE FUNCTION capture_platform_payment_method_snapshot();

CREATE TRIGGER trg_guard_platform_subscription_request_review BEFORE UPDATE ON platform_subscription_requests FOR EACH ROW EXECUTE FUNCTION guard_platform_subscription_request_review();

CREATE TRIGGER trg_prepare_platform_subscription_request BEFORE INSERT ON platform_subscription_requests FOR EACH ROW EXECUTE FUNCTION prepare_platform_subscription_request();

CREATE TRIGGER trg_validate_platform_subscription_request_proof BEFORE INSERT ON platform_subscription_requests FOR EACH ROW EXECUTE FUNCTION validate_platform_subscription_request_proof();

alter table public."platform_subscriptions" alter column "id" set default gen_random_uuid();

alter table public."platform_subscriptions" alter column "customer_limit" set default 10;

alter table public."platform_subscriptions" alter column "status" set default 'free'::text;

alter table public."platform_subscriptions" alter column "created_at" set default now();

alter table public."platform_subscriptions" alter column "updated_at" set default now();

alter table public."platform_subscriptions" enable row level security;

create policy "owner and tenant admins read platform subscriptions" on public."platform_subscriptions" as permissive for select to authenticated using ((is_owner() OR ((tenant_id = current_tenant_id()) AND is_tenant_admin())));

CREATE TRIGGER platform_subscriptions_platform_audit AFTER INSERT OR DELETE OR UPDATE ON platform_subscriptions FOR EACH ROW EXECUTE FUNCTION record_platform_audit_event();

alter table public."platform_tenant_presence" alter column "last_seen_at" set default now();

alter table public."platform_tenant_presence" enable row level security;

create policy "platform owner reads merchant presence" on public."platform_tenant_presence" as permissive for select to authenticated using (is_owner());

alter table public."push_subscriptions" alter column "id" set default gen_random_uuid();

alter table public."push_subscriptions" alter column "enabled" set default true;

alter table public."push_subscriptions" alter column "created_at" set default now();

alter table public."push_subscriptions" alter column "updated_at" set default now();

alter table public."push_subscriptions" enable row level security;

create policy "push_subscriptions_delete_own" on public."push_subscriptions" as permissive for delete to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))));

create policy "push_subscriptions_insert_own" on public."push_subscriptions" as permissive for insert to authenticated with check (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))));

create policy "push_subscriptions_select_own" on public."push_subscriptions" as permissive for select to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))));

create policy "push_subscriptions_update_own" on public."push_subscriptions" as permissive for update to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id))))) with check (((user_id = ( SELECT auth.uid() AS uid)) AND (((tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))));

alter table public."subscriptions" alter column "id" set default gen_random_uuid();

alter table public."subscriptions" alter column "package_type" set default 'mobile'::text;

alter table public."subscriptions" alter column "package_name" set default ''::text;

alter table public."subscriptions" alter column "size_gb" set default 0;

alter table public."subscriptions" alter column "price" set default 0;

alter table public."subscriptions" alter column "label" set default ''::text;

alter table public."subscriptions" alter column "activation_number" set default ''::text;

alter table public."subscriptions" alter column "line_number" set default ''::text;

alter table public."subscriptions" alter column "imei" set default ''::text;

alter table public."subscriptions" alter column "family_number" set default ''::text;

alter table public."subscriptions" alter column "renewal_day" set default 1;

alter table public."subscriptions" alter column "status" set default 'active'::text;

alter table public."subscriptions" alter column "notes" set default ''::text;

alter table public."subscriptions" alter column "created_at" set default now();

alter table public."subscriptions" alter column "updated_at" set default now();

alter table public."subscriptions" alter column "tenant_id" set default current_tenant_id();

alter table public."subscriptions" enable row level security;

create policy "tenant members manage subscriptions" on public."subscriptions" as permissive for all to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER subs_apply_package_trg BEFORE INSERT OR UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION subs_apply_package();

CREATE TRIGGER subs_ensure_group_trg AFTER INSERT OR UPDATE OF family_number ON subscriptions FOR EACH ROW EXECUTE FUNCTION subs_ensure_group();

CREATE TRIGGER subs_log_history_trg AFTER INSERT OR UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION subs_log_history();

CREATE TRIGGER subs_updated BEFORE UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."tenant_application_onboarding" alter column "step" set default 'claimed'::text;

alter table public."tenant_application_onboarding" alter column "state" set default 'processing'::text;

alter table public."tenant_application_onboarding" alter column "created_at" set default now();

alter table public."tenant_application_onboarding" alter column "updated_at" set default now();

alter table public."tenant_application_onboarding" enable row level security;

alter table public."tenant_applications" alter column "id" set default gen_random_uuid();

alter table public."tenant_applications" alter column "phone" set default ''::text;

alter table public."tenant_applications" alter column "notes" set default ''::text;

alter table public."tenant_applications" alter column "status" set default 'pending'::text;

alter table public."tenant_applications" alter column "created_at" set default now();

alter table public."tenant_applications" enable row level security;

create policy "anyone can submit a tenant application" on public."tenant_applications" as permissive for insert to authenticated, anon with check (((status = 'pending'::text) AND (reviewed_at IS NULL) AND (reviewed_by IS NULL)));

create policy "platform owner can review tenant applications" on public."tenant_applications" as permissive for select to authenticated using (is_owner());

create policy "platform owner can update tenant applications" on public."tenant_applications" as permissive for update to authenticated using (is_owner()) with check ((is_owner() AND (status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))));

CREATE TRIGGER tenant_applications_one_request_per_email BEFORE INSERT OR UPDATE OF email ON tenant_applications FOR EACH ROW EXECUTE FUNCTION enforce_one_tenant_application_per_email();

CREATE TRIGGER tenant_applications_platform_audit AFTER INSERT OR DELETE OR UPDATE ON tenant_applications FOR EACH ROW EXECUTE FUNCTION record_platform_audit_event();

alter table public."tenant_assistant_threads" alter column "id" set default gen_random_uuid();

alter table public."tenant_assistant_threads" alter column "title" set default 'محادثة جديدة'::text;

alter table public."tenant_assistant_threads" alter column "messages" set default '[]'::jsonb;

alter table public."tenant_assistant_threads" alter column "contents" set default '[]'::jsonb;

alter table public."tenant_assistant_threads" alter column "created_at" set default now();

alter table public."tenant_assistant_threads" alter column "updated_at" set default now();

alter table public."tenant_assistant_threads" enable row level security;

create policy "tenant_assistant_threads_delete_own" on public."tenant_assistant_threads" as permissive for delete to authenticated using (((owner_id = ( SELECT auth.uid() AS uid)) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND ( SELECT is_tenant_admin() AS is_tenant_admin)));

create policy "tenant_assistant_threads_insert_own" on public."tenant_assistant_threads" as permissive for insert to authenticated with check (((owner_id = ( SELECT auth.uid() AS uid)) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND ( SELECT is_tenant_admin() AS is_tenant_admin)));

create policy "tenant_assistant_threads_select_own" on public."tenant_assistant_threads" as permissive for select to authenticated using (((owner_id = ( SELECT auth.uid() AS uid)) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND ( SELECT is_tenant_admin() AS is_tenant_admin)));

create policy "tenant_assistant_threads_update_own" on public."tenant_assistant_threads" as permissive for update to authenticated using (((owner_id = ( SELECT auth.uid() AS uid)) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND ( SELECT is_tenant_admin() AS is_tenant_admin))) with check (((owner_id = ( SELECT auth.uid() AS uid)) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)) AND ( SELECT is_tenant_admin() AS is_tenant_admin)));

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON tenant_assistant_threads FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."tenant_memberships" alter column "id" set default gen_random_uuid();

alter table public."tenant_memberships" alter column "status" set default 'active'::text;

alter table public."tenant_memberships" alter column "created_at" set default now();

alter table public."tenant_memberships" enable row level security;

create policy "platform owner deletes tenant memberships" on public."tenant_memberships" as permissive for delete to authenticated using (( SELECT is_owner() AS is_owner));

create policy "platform owner inserts tenant memberships" on public."tenant_memberships" as permissive for insert to authenticated with check (( SELECT is_owner() AS is_owner));

create policy "platform owner updates tenant memberships" on public."tenant_memberships" as permissive for update to authenticated using (( SELECT is_owner() AS is_owner)) with check (( SELECT is_owner() AS is_owner));

create policy "users can view their own tenant membership" on public."tenant_memberships" as permissive for select to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_owner() AS is_owner)));

CREATE TRIGGER protect_platform_owner_membership BEFORE INSERT OR DELETE OR UPDATE ON tenant_memberships FOR EACH ROW EXECUTE FUNCTION prevent_platform_owner_membership_mutation();

CREATE TRIGGER tenant_memberships_platform_audit AFTER INSERT OR DELETE OR UPDATE ON tenant_memberships FOR EACH ROW EXECUTE FUNCTION record_platform_audit_event();

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON tenant_memberships FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."tenant_settings" alter column "business_name" set default 'Net Lite – نت لايت'::text;

alter table public."tenant_settings" alter column "business_phone" set default ''::text;

alter table public."tenant_settings" alter column "payment_numbers" set default ''::text;

alter table public."tenant_settings" alter column "payment_template" set default '🌐 *NET LITE*
🧾 *فاتورة التجديد*
━━━━━━━━━━━━
👤 اسم العميل: {الاسم}
📱 الرقم المشترك: {رقم_الاشتراك}
📦 الباقة: {الباقة}
💰 سعر الباقة: {المبلغ} جنيه
━━━━━━━━━━━━
💳 *طريقة الدفع*
{أرقام_الدفع}
أو محفظة إلكترونية Insta Pay
━━━━━━━━━━━━
📩 *بعد التحويل برجاء إرسال:*
🧾 صورة إيصال التحويل.
📱 رقم الهاتف الذي تم التحويل منه.
━━━━━━━━━━━━
⚠️ *تنبيه مهم*
في حالة عدم السداد قبل الموعد النهائي المحدد، سيتم إزالة رقمك من الباقة.
❤️ شكرًا لثقتكم في NET LITE'::text;

alter table public."tenant_settings" alter column "booking_template" set default '🌐 *NET LITE*
✅ *تأكيد الحجز*
━━━━━━━━━━━━
تم تسجيل حجزك بنجاح ❤️

👤 اسم العميل: {الاسم}
📱 رقم الواتساب: {رقم_الواتساب}
📞 الرقم المشترك: {رقم_الاشتراك}
📦 الباقة المحجوزة: {الباقة}
💰 سعر الباقة: {المبلغ} جنيه
📅 موعد التفعيل: {موعد_التفعيل}
💳 طريقة الدفع: الدفع بعد التفعيل.
🧾 موعد نزول الفاتورة: {موعد_الفاتورة}
━━━━━━━━━━━━
🎉 *تم تأكيد حجزك بنجاح.*
برجاء انتظار موعد التفعيل، وسيتم التواصل معك عند إتمام الاشتراك.
_شكرًا لثقتكم في NET LITE ❤️_'::text;

alter table public."tenant_settings" alter column "invoice_footer" set default 'شكرًا لتعاملكم مع Net Lite – نت لايت'::text;

alter table public."tenant_settings" alter column "auto_generate_invoices" set default true;

alter table public."tenant_settings" alter column "updated_at" set default now();

alter table public."tenant_settings" alter column "whatsapp_direct" set default true;

alter table public."tenant_settings" alter column "whatsapp_auto_booking" set default false;

alter table public."tenant_settings" alter column "whatsapp_auto_paid" set default false;

alter table public."tenant_settings" alter column "whatsapp_test_number" set default ''::text;

alter table public."tenant_settings" alter column "paid_template" set default '🌐 *NET LITE*
🧾 *فاتورة دفع*
━━━━━━━━━━━━
دي تفاصيل الدفع الخاصة بحضرتك:

👤 اسم العميل: {الاسم}
📱 رقم الواتساب: {رقم_الواتساب}
📞 رقم الاشتراك: {رقم_الاشتراك}
👨‍👩‍👧 رقم العائلة: {رقم_العائلة}
📦 الباقة: {الباقة}
💰 المبلغ المدفوع: {المبلغ} جنيه
📅 تاريخ الدفع: {تاريخ_الدفع}
━━━━━━━━━━━━
✅ *تم استلام المبلغ بنجاح*
شكرًا لاختيارك نت لايت ❤️
_ثقتكم تهمنا – NET LITE_'::text;

alter table public."tenant_settings" enable row level security;

create policy "members insert their tenant settings" on public."tenant_settings" as permissive for insert to authenticated with check ((tenant_id = current_tenant_id()));

create policy "members read their tenant settings" on public."tenant_settings" as permissive for select to authenticated using ((tenant_id = current_tenant_id()));

create policy "members update their tenant settings" on public."tenant_settings" as permissive for update to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER tenant_settings_updated BEFORE UPDATE ON tenant_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON tenant_settings FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

alter table public."tenant_whatsapp_ai_settings" alter column "enabled" set default false;

alter table public."tenant_whatsapp_ai_settings" alter column "updated_at" set default now();

alter table public."tenant_whatsapp_ai_settings" enable row level security;

alter table public."tenant_whatsapp_sessions" alter column "connection_status" set default 'created'::text;

alter table public."tenant_whatsapp_sessions" alter column "created_at" set default now();

alter table public."tenant_whatsapp_sessions" alter column "updated_at" set default now();

alter table public."tenant_whatsapp_sessions" enable row level security;

create policy "platform owner reads whatsapp connection status" on public."tenant_whatsapp_sessions" as permissive for select to authenticated using (is_owner());

alter table public."tenants" alter column "id" set default gen_random_uuid();

alter table public."tenants" alter column "status" set default 'trial'::text;

alter table public."tenants" alter column "created_at" set default now();

alter table public."tenants" alter column "updated_at" set default now();

alter table public."tenants" enable row level security;

create policy "members can view their tenant" on public."tenants" as permissive for select to authenticated using (((id = current_tenant_id()) OR is_owner()));

create policy "platform owner updates tenant status" on public."tenants" as permissive for update to authenticated using ((( SELECT is_owner() AS is_owner) AND (( SELECT platform_owner_tenant_id() AS platform_owner_tenant_id) IS NOT NULL) AND (id <> ( SELECT platform_owner_tenant_id() AS platform_owner_tenant_id)))) with check ((( SELECT is_owner() AS is_owner) AND (( SELECT platform_owner_tenant_id() AS platform_owner_tenant_id) IS NOT NULL) AND (id <> ( SELECT platform_owner_tenant_id() AS platform_owner_tenant_id))));

CREATE TRIGGER tenants_platform_audit AFTER INSERT OR DELETE OR UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION record_platform_audit_event();

alter table public."user_notifications" alter column "id" set default gen_random_uuid();

alter table public."user_notifications" alter column "payload" set default '{}'::jsonb;

alter table public."user_notifications" alter column "created_at" set default now();

alter table public."user_notifications" enable row level security;

create policy "user_notifications_select_own" on public."user_notifications" as permissive for select to authenticated using (((recipient_user_id = ( SELECT auth.uid() AS uid)) AND (((audience = 'owner'::text) AND (tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR ((audience = 'merchant'::text) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id))))));

create policy "user_notifications_update_own" on public."user_notifications" as permissive for update to authenticated using (((recipient_user_id = ( SELECT auth.uid() AS uid)) AND (((audience = 'owner'::text) AND (tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR ((audience = 'merchant'::text) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id)))))) with check (((recipient_user_id = ( SELECT auth.uid() AS uid)) AND (((audience = 'owner'::text) AND (tenant_id IS NULL) AND ( SELECT is_owner() AS is_owner)) OR ((audience = 'merchant'::text) AND (tenant_id = ( SELECT current_tenant_id() AS current_tenant_id))))));

alter table public."user_roles" alter column "id" set default gen_random_uuid();

alter table public."user_roles" enable row level security;

create policy "read own roles" on public."user_roles" as permissive for select to authenticated using ((user_id = ( SELECT auth.uid() AS uid)));

CREATE TRIGGER protect_single_platform_owner_role BEFORE DELETE OR UPDATE ON user_roles FOR EACH ROW EXECUTE FUNCTION prevent_platform_owner_role_mutation();

alter table public."whatsapp_incoming_messages" alter column "id" set default gen_random_uuid();

alter table public."whatsapp_incoming_messages" alter column "status" set default 'received'::text;

alter table public."whatsapp_incoming_messages" alter column "created_at" set default now();

alter table public."whatsapp_incoming_messages" enable row level security;

alter table public."whatsapp_messages" alter column "id" set default gen_random_uuid();

alter table public."whatsapp_messages" alter column "created_at" set default now();

alter table public."whatsapp_messages" alter column "invoice_ids" set default '{}'::uuid[];

alter table public."whatsapp_messages" alter column "tenant_id" set default current_tenant_id();

alter table public."whatsapp_messages" enable row level security;

create policy "tenant members manage whatsapp messages" on public."whatsapp_messages" as permissive for all to authenticated using ((tenant_id = current_tenant_id())) with check ((tenant_id = current_tenant_id()));

CREATE TRIGGER trg_platform_subscription_write_guard BEFORE INSERT OR DELETE OR UPDATE ON whatsapp_messages FOR EACH ROW EXECUTE FUNCTION guard_tenant_writes_for_platform_subscription();

grant all privileges on all tables in schema public to anon, authenticated, service_role;

grant usage on all sequences in schema public to anon, authenticated, service_role;
