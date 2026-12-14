DO $function$
DECLARE
  campaign_count integer;
  notification_count integer;
  campaign_id uuid;
BEGIN
  SELECT count(*)::integer
    INTO campaign_count
  FROM public.platform_announcements
  WHERE request_id = '30000000-0000-0000-0000-000000000003'::uuid;

  IF campaign_count <> 1 THEN
    RAISE EXCEPTION 'Concurrent retries created % campaigns instead of one', campaign_count;
  END IF;

  SELECT id
    INTO campaign_id
  FROM public.platform_announcements
  WHERE request_id = '30000000-0000-0000-0000-000000000003'::uuid;

  SELECT count(*)::integer
    INTO notification_count
  FROM public.user_notifications
  WHERE payload ->> 'announcementId' = campaign_id::text;

  IF notification_count <> 1 THEN
    RAISE EXCEPTION 'Concurrent retries created % notifications instead of one', notification_count;
  END IF;
END;
$function$;
