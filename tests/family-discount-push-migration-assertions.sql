\set ON_ERROR_STOP on
DO $$
DECLARE
  v_default boolean;
BEGIN
  SELECT column_default::text = 'true' INTO v_default
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'tenant_settings'
    AND column_name = 'family_discount_push_enabled';
  IF v_default IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'family_discount_push_enabled must default to true';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_settings
    WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
      AND family_discount_push_enabled = true
  ) THEN
    RAISE EXCEPTION 'existing merchants must be enabled by the default-setting migration';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.family_discount_push_tokens'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.family_discount_push_subscriptions'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.family_discount_push_deliveries'::regclass) THEN
    RAISE EXCEPTION 'RLS must be enabled on all customer push tables';
  END IF;

  IF has_table_privilege('anon', 'public.family_discount_push_tokens', 'SELECT')
     OR has_table_privilege('authenticated', 'public.family_discount_push_tokens', 'SELECT')
     OR has_table_privilege('anon', 'public.family_discount_push_subscriptions', 'SELECT')
     OR has_table_privilege('authenticated', 'public.family_discount_push_subscriptions', 'SELECT')
     OR has_table_privilege('anon', 'public.family_discount_push_deliveries', 'SELECT')
     OR has_table_privilege('authenticated', 'public.family_discount_push_deliveries', 'SELECT') THEN
    RAISE EXCEPTION 'anon/authenticated must not access customer push tables';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.family_discount_push_tokens', 'SELECT,INSERT,UPDATE,DELETE')
     OR NOT has_table_privilege('service_role', 'public.family_discount_push_subscriptions', 'SELECT,INSERT,UPDATE,DELETE')
     OR NOT has_table_privilege('service_role', 'public.family_discount_push_deliveries', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'service_role must have full access to customer push tables';
  END IF;
END $$;

INSERT INTO public.customers(tenant_id,id) VALUES
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001');

INSERT INTO public.family_discount_push_tokens
 (tenant_id,customer_id,group_number,token_hash,expires_at)
 VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','line-a',repeat('a',64),now()+interval '1 day');

-- The same browser endpoint may subscribe to two distinct family lines.
INSERT INTO public.family_discount_push_subscriptions
 (tenant_id,customer_id,group_number,endpoint,p256dh,auth_secret)
 VALUES
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','line-a','https://fcm.googleapis.com/send/test','p256dh','auth'),
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','line-b','https://fcm.googleapis.com/send/test','p256dh','auth');

DO $$
BEGIN
  BEGIN
    INSERT INTO public.family_discount_push_subscriptions
     (tenant_id,customer_id,group_number,endpoint,p256dh,auth_secret)
     VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','line-a','https://fcm.googleapis.com/send/test','p256dh','auth');
    RAISE EXCEPTION 'duplicate endpoint for same line unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.family_discount_push_deliveries
     (tenant_id,customer_id,group_number,expiry_date,reminder_date,state)
     VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','line-a',current_date+5,current_date,'not-a-state');
    RAISE EXCEPTION 'invalid delivery state unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

INSERT INTO public.family_discount_push_deliveries
 (tenant_id,customer_id,group_number,expiry_date,reminder_date,state)
 VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','line-a',current_date+5,current_date,'cancelled');

DO $$
BEGIN
  BEGIN
    INSERT INTO public.family_discount_push_deliveries
     (tenant_id,customer_id,group_number,expiry_date,reminder_date,state)
     VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','line-a',current_date+5,current_date,'pending');
    RAISE EXCEPTION 'duplicate daily delivery unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;

SELECT 'family discount push migration assertions passed' AS result;
