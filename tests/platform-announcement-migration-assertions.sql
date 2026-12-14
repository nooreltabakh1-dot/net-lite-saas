\set ON_ERROR_STOP on
SET request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
SET test.is_owner = 'true';

DO $$
DECLARE
  result record;
  campaign_count integer;
  notification_count integer;
  campaign_id uuid;
BEGIN
  SELECT * INTO result
  FROM public.send_platform_announcement(
    'اختبار الإعلان', 'نص اختبار الإعلان', '30000000-0000-0000-0000-000000000001'
  );
  IF result.created IS DISTINCT FROM true OR result.recipient_count <> 2 THEN
    RAISE EXCEPTION 'First request did not create the expected campaign and recipients: %', row_to_json(result);
  END IF;
  campaign_id := result.announcement_id;

  SELECT count(*) INTO notification_count
  FROM public.user_notifications
  WHERE (payload ->> 'announcementId')::uuid = campaign_id;
  IF notification_count <> 2 THEN
    RAISE EXCEPTION 'Expected 2 notifications on first send, got %', notification_count;
  END IF;

  -- The same request must replay successfully even if recipients are now inactive.
  UPDATE public.tenants SET status = 'inactive'
  WHERE id IN (
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002'
  );

  SELECT * INTO result
  FROM public.send_platform_announcement(
    'اختبار الإعلان', 'نص اختبار الإعلان', '30000000-0000-0000-0000-000000000001'
  );
  IF result.created IS DISTINCT FROM false OR result.announcement_id <> campaign_id OR result.recipient_count <> 2 THEN
    RAISE EXCEPTION 'Replay did not return the original campaign: %', row_to_json(result);
  END IF;

  SELECT count(*) INTO campaign_count FROM public.platform_announcements;
  SELECT count(*) INTO notification_count FROM public.user_notifications;
  IF campaign_count <> 1 OR notification_count <> 2 THEN
    RAISE EXCEPTION 'Replay created duplicate records (campaigns %, notifications %)', campaign_count, notification_count;
  END IF;

  -- Reusing a key with different content must fail.
  BEGIN
    PERFORM *
    FROM public.send_platform_announcement(
      'عنوان مختلف', 'نص مختلف', '30000000-0000-0000-0000-000000000001'
    );
    RAISE EXCEPTION 'Expected request-key content mismatch to fail';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  -- Owner authorization is checked before replay.
  SET LOCAL test.is_owner = 'false';
  BEGIN
    PERFORM *
    FROM public.send_platform_announcement(
      'اختبار الإعلان', 'نص اختبار الإعلان', '30000000-0000-0000-0000-000000000001'
    );
    RAISE EXCEPTION 'Expected non-owner call to fail';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
  SET LOCAL test.is_owner = 'true';

  -- A new campaign with no active recipients must fail.
  BEGIN
    PERFORM *
    FROM public.send_platform_announcement(
      'إعلان جديد', 'لا يوجد مستلمون', '30000000-0000-0000-0000-000000000002'
    );
    RAISE EXCEPTION 'Expected empty-recipient request to fail';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN
    NULL;
  END;

  IF has_function_privilege('anon', 'public.send_platform_announcement(text,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon unexpectedly has execute permission';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.send_platform_announcement(text,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated is missing execute permission';
  END IF;
END;
$$;

-- Restore one active recipient and verify the legacy two-argument RPC remains callable.
UPDATE public.tenants
SET status = 'active'
WHERE id = '00000000-0000-0000-0000-000000000001';

DO $$
DECLARE
  result record;
BEGIN
  SELECT * INTO result
  FROM public.send_platform_announcement('إعلان قديم', 'اختبار التوافق القديم');
  IF result.announcement_id IS NULL OR result.recipient_count <> 1 THEN
    RAISE EXCEPTION 'Legacy two-argument RPC did not return the expected result';
  END IF;
END;
$$;
