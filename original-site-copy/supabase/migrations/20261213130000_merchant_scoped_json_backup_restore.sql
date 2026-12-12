-- Merchant-scoped JSON backup restore.
-- The legacy platform-owner importer remains unchanged and owner-only.
DO $migration$
DECLARE
  v_definition text := pg_get_functiondef('public.import_backup_internal(jsonb)'::regprocedure);
  v_old text;
BEGIN
  v_old := 'FUNCTION public.import_backup_internal(payload jsonb)';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate the legacy backup importer signature';
  END IF;
  v_definition := replace(
    v_definition,
    v_old,
    'FUNCTION public.import_backup_merchant_internal(payload jsonb, tenant_override uuid)'
  );

  v_old := 'tenant uuid := public.platform_owner_tenant_id();';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate backup tenant declaration';
  END IF;
  v_definition := replace(v_definition, v_old, 'tenant uuid := tenant_override;');

  v_old := 'IF tenant IS NULL OR NOT public.is_owner() THEN RAISE EXCEPTION ''غير مصرح''; END IF;';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate legacy owner authorization guard';
  END IF;
  v_definition := replace(
    v_definition,
    v_old,
    'IF tenant IS NULL OR tenant IS DISTINCT FROM public.current_tenant_id() OR public.is_owner() THEN RAISE EXCEPTION ''غير مصرح''; END IF;'
  );

  v_old := '  return jsonb_build_object(';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not locate backup result block';
  END IF;
  v_definition := replace(v_definition, v_old, $settings$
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

  return jsonb_build_object($settings$);
  EXECUTE v_definition;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.import_backup_merchant(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  tenant uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL OR public.is_owner() OR tenant IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;
  IF payload IS NULL OR jsonb_typeof(payload) <> 'object' THEN
    RAISE EXCEPTION 'ملف النسخة الاحتياطية غير صالح';
  END IF;
  IF payload->>'format' = 'net-lite-backup' AND payload->>'tenant_id' IS DISTINCT FROM tenant::text THEN
    RAISE EXCEPTION 'هذه النسخة الاحتياطية لا تخص نشاطك الحالي';
  END IF;
  IF pg_column_size(payload) > 8388608 THEN
    RAISE EXCEPTION 'حجم ملف النسخة الاحتياطية أكبر من الحد المسموح (8 ميجابايت)';
  END IF;
  RETURN public.import_backup_merchant_internal(payload, tenant);
END;
$function$;

REVOKE ALL ON FUNCTION public.import_backup_merchant(jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.import_backup_merchant(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.import_backup_merchant_internal(jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.import_backup_merchant(jsonb) IS
  'Restores a merchant backup only into the authenticated merchant current tenant; never available to platform owners.';
