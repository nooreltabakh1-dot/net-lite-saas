\set ON_ERROR_STOP on
INSERT INTO public.notification_preferences(category) VALUES ('family_discount_expiry');
INSERT INTO public.user_notifications(category) VALUES ('family_discount_expiry');

DO $$
BEGIN
  BEGIN
    INSERT INTO public.notification_preferences(category) VALUES ('unknown_category');
    RAISE EXCEPTION 'unknown preference category unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.user_notifications(category) VALUES ('unknown_category');
    RAISE EXCEPTION 'unknown notification category unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

SELECT 'merchant family discount reminder migration assertions passed' AS result;
