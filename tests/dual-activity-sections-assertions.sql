DO $$
DECLARE
  v uuid;
  v_connection uuid;
  v_request uuid;
  v_we uuid;
  v_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.account_assistant_settings
    WHERE owner_id='10000000-0000-0000-0000-000000000001'
      AND encrypted_api_key='ciphertext:keep-exactly'
  ) THEN RAISE EXCEPTION 'Encrypted assistant key was not preserved byte-for-byte'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_assistant_preferences
    WHERE tenant_id='20000000-0000-0000-0000-000000000001'
      AND owner_id='10000000-0000-0000-0000-000000000001'
      AND model='gemini-3.1-flash-lite'
  ) THEN RAISE EXCEPTION 'Existing activity model preference was not preserved'; END IF;

  SELECT id INTO v_connection FROM public.account_whatsapp_connections
  WHERE owner_id='10000000-0000-0000-0000-000000000001'
    AND omdaa_session_id='omdaa-existing-session'
    AND connection_status='connected';
  IF v_connection IS NULL THEN RAISE EXCEPTION 'Existing connected WhatsApp session was not preserved'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_whatsapp_connection_assignments
    WHERE tenant_id='20000000-0000-0000-0000-000000000001'
      AND connection_id=v_connection
  ) THEN RAISE EXCEPTION 'Existing WhatsApp assignment was not backfilled'; END IF;

  -- A merchant with only a suspended activity must still resolve a read-only context.
  INSERT INTO auth.users(id) VALUES('10000000-0000-0000-0000-000000000003');
  INSERT INTO public.tenants(id,name,slug,status)
    VALUES('20000000-0000-0000-0000-000000000003','نشاط موقوف','suspended-only','active');
  INSERT INTO public.tenant_memberships(tenant_id,user_id,role,status)
    VALUES('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000003','owner','active');
  UPDATE public.tenants SET status='suspended' WHERE id='20000000-0000-0000-0000-000000000003';
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
  IF public.current_tenant_id() <> '20000000-0000-0000-0000-000000000003'::uuid THEN
    RAISE EXCEPTION 'Single suspended activity did not resolve as the merchant read-only context';
  END IF;

  PERFORM set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);

  -- A second activity can be attached to the same login and selected explicitly.
  INSERT INTO public.tenants(name,slug,status) VALUES('WE','we-test-1','active') RETURNING id INTO v_we;
  INSERT INTO public.tenant_memberships(tenant_id,user_id,role,status)
    VALUES(v_we,'10000000-0000-0000-0000-000000000001','owner','active');
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
  v := public.set_current_tenant(v_we);
  IF v <> v_we OR public.current_tenant_id() <> v_we THEN
    RAISE EXCEPTION 'Active tenant switch did not persist for the signed-in user';
  END IF;

  INSERT INTO public.tenant_assistant_preferences(tenant_id,owner_id,model)
  VALUES(v_we,'10000000-0000-0000-0000-000000000001','gemini-we-isolated-test');
  IF (SELECT model FROM public.tenant_assistant_preferences
      WHERE tenant_id='20000000-0000-0000-0000-000000000001'
        AND owner_id='10000000-0000-0000-0000-000000000001') <> 'gemini-3.1-flash-lite'
     OR (SELECT model FROM public.tenant_assistant_preferences
         WHERE tenant_id=v_we
           AND owner_id='10000000-0000-0000-0000-000000000001') <> 'gemini-we-isolated-test' THEN
    RAISE EXCEPTION 'Assistant model preference leaked between activity sections';
  END IF;

  UPDATE public.tenants SET status='cancelled' WHERE id=v_we;
  IF public.current_tenant_id() <> '20000000-0000-0000-0000-000000000001'::uuid THEN
    RAISE EXCEPTION 'Cancelled selected activity did not fall back to the remaining active activity';
  END IF;
  UPDATE public.tenants SET status='active' WHERE id=v_we;
  PERFORM public.set_current_tenant(v_we);

  -- A merchant cannot select another user's tenant.
  BEGIN
    PERFORM public.set_current_tenant('20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'Cross-account tenant switch unexpectedly succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Cross-account tenant switch unexpectedly succeeded' THEN RAISE; END IF;
  END;

  -- A single account connection may be assigned to both sections.
  INSERT INTO public.tenant_whatsapp_connection_assignments(tenant_id,account_owner_id,connection_id)
  VALUES(v_we,'10000000-0000-0000-0000-000000000001',v_connection);
  SELECT count(*) INTO v_count FROM public.tenant_whatsapp_connection_assignments
   WHERE connection_id=v_connection;
  IF v_count <> 2 THEN RAISE EXCEPTION 'Shared WhatsApp assignment did not cover both sections'; END IF;

  -- Owner review requires AAL2 and creates a fresh, empty WE tenant for the requester.
  INSERT INTO public.tenant_section_requests(user_id,source_tenant_id,requested_section)
  VALUES('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','we')
  RETURNING id INTO v_request;
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
  PERFORM set_config('request.jwt.claims','{"aal":"aal2","amr":[{"method":"sms"}]}',true);
  PERFORM set_config('test.is_owner','true',true);
  INSERT INTO auth.mfa_factors(user_id,factor_type,status)
  VALUES('10000000-0000-0000-0000-000000000001','totp','verified');
  BEGIN
    PERFORM public.review_tenant_section_request(v_request,true,'must require TOTP');
    RAISE EXCEPTION 'Owner review unexpectedly succeeded with non-TOTP MFA';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Owner review unexpectedly succeeded with non-TOTP MFA' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE '%Verified TOTP MFA is required%' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claims','{"aal":"aal2","amr":[{"method":"totp"}]}',true);
  v_we := public.review_tenant_section_request(v_request,true,'approved');
  IF v_we IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tenant_memberships WHERE tenant_id=v_we
      AND user_id='10000000-0000-0000-0000-000000000002' AND role='owner'
  ) THEN RAISE EXCEPTION 'WE approval did not create a same-login membership'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_settings WHERE tenant_id=v_we AND business_name='WE') THEN
    RAISE EXCEPTION 'WE approval did not create isolated empty-section settings';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customers WHERE tenant_id=v_we) THEN
    RAISE EXCEPTION 'WE section unexpectedly copied customer records';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_subscriptions
    WHERE tenant_id=v_we AND status='free' AND customer_limit=100
      AND trial_started_at IS NOT NULL
      AND trial_ends_at > now()
      AND trial_ends_at <= now() + interval '30 days' + interval '1 minute'
  ) THEN RAISE EXCEPTION 'WE approval did not create its own 30-day / 100-customer trial'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_subscriptions
    WHERE tenant_id='20000000-0000-0000-0000-000000000002'
      AND status='free' AND customer_limit=100
  ) THEN RAISE EXCEPTION 'Existing activity trial was not kept independent'; END IF;

  PERFORM set_config('request.jwt.claims','{"aal":"aal1"}',true);
  BEGIN
    PERFORM public.review_tenant_section_request(v_request,false,'');
    RAISE EXCEPTION 'Owner review unexpectedly succeeded without MFA';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Owner review unexpectedly succeeded without MFA' THEN RAISE; END IF;
  END;
END $$;

DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM pg_constraint
   WHERE conrelid='public.tenant_memberships'::regclass AND contype='u'
     AND pg_get_constraintdef(oid) LIKE '%(tenant_id, user_id)%';
  IF v_count = 0 THEN RAISE EXCEPTION 'Tenant/user composite uniqueness was not preserved'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.tenant_memberships'::regclass AND contype='u'
      AND pg_get_constraintdef(oid) = 'UNIQUE (user_id)'
  ) THEN RAISE EXCEPTION 'Single-membership user constraint still exists'; END IF;
END $$;

SET request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SET request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp"}]}';
SET test.is_owner = 'false';
DO $$
DECLARE
  v_we uuid;
  v_etisalat uuid := '20000000-0000-0000-0000-000000000001';
BEGIN
  SELECT id INTO v_we FROM public.tenants WHERE slug='we-test-1';
  PERFORM public.set_current_tenant(v_etisalat);
  UPDATE public.tenants SET status='suspended', suspension_reason='اختبار إيقاف القسم' WHERE id=v_we;
  PERFORM public.set_current_tenant(v_we);

  IF public.current_user_tenant_status() <> 'suspended' THEN
    RAISE EXCEPTION 'Current tenant status returned a different section status';
  END IF;
  IF public.current_user_tenant_suspension_reason() <> 'اختبار إيقاف القسم' THEN
    RAISE EXCEPTION 'Suspension reason leaked from or resolved to the wrong section';
  END IF;
  IF public.is_tenant_admin() THEN
    RAISE EXCEPTION 'Suspended selected section incorrectly retained tenant-admin access';
  END IF;

  PERFORM public.submit_suspended_merchant_issue_report('بلاغ اختبار للقسم الموقوف','داخل قسم WE');
  IF NOT EXISTS (
    SELECT 1 FROM public.merchant_issue_reports
    WHERE tenant_id=v_we AND submitted_by=auth.uid()
  ) THEN RAISE EXCEPTION 'Suspended support report was not attached to selected WE section'; END IF;

  UPDATE public.tenants SET status='active', suspension_reason=NULL WHERE id=v_we;
  PERFORM public.set_current_tenant(v_etisalat);
  IF public.current_user_tenant_status() <> 'active' OR NOT public.is_tenant_admin() THEN
    RAISE EXCEPTION 'Switching to the active section did not restore only its access';
  END IF;
  PERFORM public.submit_merchant_issue_report('بلاغ اختبار للقسم النشط','داخل قسم اتصالات');
  IF NOT EXISTS (
    SELECT 1 FROM public.merchant_issue_reports
    WHERE tenant_id=v_etisalat AND submitted_by=auth.uid()
  ) THEN RAISE EXCEPTION 'Active support report was not attached to selected Etisalat section'; END IF;

  UPDATE public.platform_subscriptions
  SET status='active',ends_at=now()+interval '30 days'
  WHERE tenant_id=v_we;
  IF NOT FOUND THEN RAISE EXCEPTION 'WE subscription row was not independently created'; END IF;
  IF (SELECT status FROM public.platform_subscriptions
      WHERE tenant_id='20000000-0000-0000-0000-000000000002') <> 'free' THEN
    RAISE EXCEPTION 'Changing WE subscription changed the other activity subscription';
  END IF;
  IF NOT public.user_can_use_linked_accounts(auth.uid()) THEN
    RAISE EXCEPTION 'Account-wide linked-account entitlement ignored the paid WE section';
  END IF;
END $$;

SET request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SET test.is_owner = 'false';
SET ROLE authenticated;
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.tenants;
  IF v_count <> 2 THEN RAISE EXCEPTION 'RLS did not expose exactly the two assigned activity sections'; END IF;
  IF EXISTS (SELECT 1 FROM public.tenants WHERE id='20000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'RLS exposed another merchant tenant';
  END IF;
END $$;
RESET ROLE;

SET request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SET test.is_owner = 'true';
DO $$
BEGIN
  IF public.current_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Platform owner was incorrectly assigned a merchant activity context';
  END IF;
  IF public.is_tenant_admin() THEN
    RAISE EXCEPTION 'Platform owner was incorrectly treated as a merchant tenant admin';
  END IF;
END $$;

-- The legacy account-wide deletion endpoint must refuse a multi-section login
-- before suspending either activity or creating a deletion job.
SET test.is_owner = 'false';
DO $$
DECLARE v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.begin_tenant_account_deletion('10000000-0000-0000-0000-000000000001');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%exactly one active activity%' THEN
      v_rejected := true;
    ELSE
      RAISE;
    END IF;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Multi-section account deletion was not rejected';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenant_account_deletion_jobs
    WHERE user_id='10000000-0000-0000-0000-000000000001'
      AND status <> 'completed'
  ) THEN
    RAISE EXCEPTION 'A deletion job was created for a multi-section account';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenants
    WHERE id IN (
      SELECT tenant_id FROM public.tenant_memberships
      WHERE user_id='10000000-0000-0000-0000-000000000001'
    ) AND status='suspended'
  ) THEN
    RAISE EXCEPTION 'A tenant was suspended by the rejected deletion request';
  END IF;
END $$;

-- Any in-progress deletion job must continue to lock merchant context.
INSERT INTO public.tenant_account_deletion_jobs(tenant_id,user_id,status)
VALUES('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','storage_pending');
DO $$
BEGIN
  IF public.current_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Merchant tenant context remained available during account deletion';
  END IF;
END $$;
DELETE FROM public.tenant_account_deletion_jobs
WHERE user_id='10000000-0000-0000-0000-000000000001';

DO $$
DECLARE
  v_select_policies integer;
  v_insert_policies integer;
BEGIN
  IF to_regclass('public.tenant_memberships_user_id_idx') IS NULL
     OR to_regclass('public.tenant_user_context_active_tenant_id_idx') IS NULL
     OR to_regclass('public.tenant_section_requests_source_tenant_id_idx') IS NULL
     OR to_regclass('public.tenant_whatsapp_connection_assignments_account_owner_id_idx') IS NULL THEN
    RAISE EXCEPTION 'Required multi-section lookup indexes are missing';
  END IF;

  SELECT count(*) INTO v_select_policies
  FROM pg_policies
  WHERE schemaname='public' AND tablename='tenant_section_requests' AND cmd='SELECT';
  SELECT count(*) INTO v_insert_policies
  FROM pg_policies
  WHERE schemaname='public' AND tablename='tenant_section_requests' AND cmd='INSERT';

  IF v_select_policies <> 1 OR v_insert_policies <> 1 THEN
    RAISE EXCEPTION 'Section request RLS policies overlap unexpectedly';
  END IF;
END $$;

-- A pending request must be revalidated at approval time; a user who gained
-- another membership after submitting it cannot receive a third activity.
DO $$
DECLARE
  v_request uuid;
  v_result uuid;
  v_rejected boolean := false;
BEGIN
  SELECT id INTO v_request
  FROM public.tenant_section_requests
  WHERE user_id='10000000-0000-0000-0000-000000000002'
    AND requested_section='we'
  ORDER BY created_at DESC LIMIT 1;

  UPDATE public.tenant_section_requests
  SET status='pending', created_tenant_id=NULL, reviewed_by=NULL, reviewed_at=NULL
  WHERE id=v_request;

  PERFORM set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
  PERFORM set_config('request.jwt.claims','{"aal":"aal2","amr":[{"method":"totp"}]}',true);
  PERFORM set_config('test.is_owner','true',true);

  BEGIN
    v_result := public.review_tenant_section_request(v_request,true,'must be rejected');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%exactly one active source activity%' THEN
      v_rejected := true;
    ELSE
      RAISE;
    END IF;
  END;

  IF NOT v_rejected OR v_result IS NOT NULL THEN
    RAISE EXCEPTION 'Owner approval did not reject a third activity';
  END IF;
  IF (SELECT count(*) FROM public.tenant_memberships WHERE user_id='10000000-0000-0000-0000-000000000002') <> 2 THEN
    RAISE EXCEPTION 'Rejected approval changed the merchant membership count';
  END IF;
END $$;

SET request.jwt.claim.sub = '10000000-0000-0000-0000-000000000002';
SET test.is_owner = 'false';
SET ROLE authenticated;
DO $$
DECLARE v_denied boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.tenant_section_requests(user_id,source_tenant_id,requested_section)
    VALUES('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','we');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%row-level security%' THEN
      v_denied := true;
    ELSE
      RAISE;
    END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Merchant with an existing WE section could submit another WE request';
  END IF;
END $$;
RESET ROLE;

-- Suspended sections remain readable but direct tenant data mutations fail at
-- the database trigger, even if a client bypasses the disabled UI controls.
SET request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SET request.jwt.claims = '{"aal":"aal1"}';
SET test.is_owner = 'false';
DO $$
DECLARE v_we uuid;
BEGIN
  SELECT id INTO v_we FROM public.tenants WHERE slug='we-test-1';
  INSERT INTO public.customers(tenant_id,name)
  VALUES(v_we,'عميل موجود أثناء الإيقاف');
  UPDATE public.tenants
  SET status='suspended', suspension_reason='اختبار القراءة فقط'
  WHERE id=v_we;
  PERFORM public.set_current_tenant(v_we);
END $$;

SET request.jwt.claim.role = 'authenticated';
SET ROLE authenticated;
DO $$
DECLARE
  v_count integer;
  v_blocked boolean := false;
  v_we uuid;
BEGIN
  SELECT id INTO v_we FROM public.tenants WHERE slug='we-test-1';
  SELECT count(*) INTO v_count FROM public.customers WHERE tenant_id=v_we;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Suspended section data is not readable'; END IF;

  BEGIN
    UPDATE public.customers SET name='محاولة تعديل أثناء الإيقاف' WHERE tenant_id=v_we;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Suspended section allowed a direct customer update'; END IF;
END $$;
RESET ROLE;

DO $$
BEGIN
  UPDATE public.tenants
  SET status='active', suspension_reason=NULL
  WHERE slug='we-test-1';
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM public.set_current_tenant('20000000-0000-0000-0000-000000000001');
END $$;
