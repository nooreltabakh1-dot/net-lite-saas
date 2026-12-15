\set ON_ERROR_STOP on

DO $$
DECLARE
  v_allowed boolean;
  v_blocked boolean;
  v_count integer;
  v_i integer;
BEGIN
  IF has_function_privilege('anon', 'public.consume_account_access_support_ip_rate_limit(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.consume_account_access_support_ip_rate_limit(text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.submit_account_access_support(text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.submit_account_access_support(text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Public roles can execute a private account-support RPC';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.consume_account_access_support_ip_rate_limit(text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.submit_account_access_support(text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role is missing account-support RPC execution';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM public.submit_account_access_support(
      'اختبار', 'invalid-email', 'رسالة اختبار صحيحة', 'deleted'
    );
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%بريدًا إلكترونيًا صحيحًا%' THEN
      v_blocked := true;
    ELSE
      RAISE;
    END IF;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Malformed email address was accepted';
  END IF;

  FOR v_i IN 1..4 LOOP
    SELECT public.consume_account_access_support_ip_rate_limit(repeat('a', 64))
      INTO v_allowed;
    IF v_allowed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'IP limiter blocked an allowed request %', v_i;
    END IF;
  END LOOP;
  SELECT public.consume_account_access_support_ip_rate_limit(repeat('a', 64))
    INTO v_allowed;
  IF v_allowed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'IP limiter did not block the fifth request';
  END IF;
  SELECT public.consume_account_access_support_ip_rate_limit(repeat('a', 64))
    INTO v_allowed;
  SELECT attempts INTO v_count
  FROM private.tenant_application_rate_limits
  WHERE ip_fingerprint = repeat('a', 64);
  IF v_allowed IS DISTINCT FROM false OR v_count <> 5 THEN
    RAISE EXCEPTION 'Blocked IP counter did not saturate at the configured ceiling';
  END IF;

  UPDATE private.tenant_application_rate_limits
  SET window_started_at = now() - interval '61 minutes', attempts = 4
  WHERE ip_fingerprint = repeat('a', 64);
  SELECT public.consume_account_access_support_ip_rate_limit(repeat('a', 64))
    INTO v_allowed;
  IF v_allowed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'IP limiter did not reset after one hour';
  END IF;

  FOR v_i IN 1..3 LOOP
    PERFORM public.submit_account_access_support(
      'اختبار', 'same@example.com', 'رسالة اختبار صحيحة', 'deleted'
    );
  END LOOP;

  v_blocked := false;
  BEGIN
    PERFORM public.submit_account_access_support(
      'اختبار', 'same@example.com', 'رسالة اختبار صحيحة', 'deleted'
    );
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%عدة رسائل من هذا البريد%' THEN
      v_blocked := true;
    ELSE
      RAISE;
    END IF;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Per-email limit did not block the fourth message';
  END IF;

  FOR v_i IN 1..9 LOOP
    PERFORM public.submit_account_access_support(
      'اختبار', format('unique-%s@example.com', v_i), 'رسالة اختبار صحيحة', 'deleted'
    );
  END LOOP;

  v_blocked := false;
  BEGIN
    PERFORM public.submit_account_access_support(
      'اختبار', 'global-overflow@example.com', 'رسالة اختبار صحيحة', 'deleted'
    );
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%تجاوز الحد الإجمالي%' THEN
      v_blocked := true;
    ELSE
      RAISE;
    END IF;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Global limit did not block the thirteenth message';
  END IF;

  SELECT count(*) INTO v_count FROM public.account_access_support_messages;
  IF v_count <> 12 THEN
    RAISE EXCEPTION 'Expected 12 accepted messages, found %', v_count;
  END IF;
END;
$$;
