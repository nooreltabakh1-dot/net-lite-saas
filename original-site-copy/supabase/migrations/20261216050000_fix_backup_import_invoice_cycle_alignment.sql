-- Align imported invoice billing cycles with the renewal day of their linked line.
-- This handles both the platform-owner importer and merchant-scoped importer.
DO $migration$
DECLARE
  v_signature regprocedure;
  v_definition text;
  v_old text := $old$
    if v_period is not null and extract(day from v_period) not in (1,15) and v_sub is not null then
      v_period := nl_nearest_cycle(v_period, (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant));
    end if;
$old$;
  v_new text := $new$
    if v_period is not null and v_sub is not null
       and extract(day from v_period) <> (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant) then
      v_period := nl_nearest_cycle(v_period, (select renewal_day from public.subscriptions where id = v_sub AND tenant_id = tenant));
    end if;
$new$;
  v_replaced boolean;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.import_backup_internal(jsonb)'::regprocedure,
    'public.import_backup_merchant_internal(jsonb,uuid)'::regprocedure
  ]
  LOOP
    v_definition := pg_get_functiondef(v_signature);
    IF position(v_old IN v_definition) = 0 THEN
      RAISE EXCEPTION 'Could not locate invoice-cycle normalization block in %', v_signature;
    END IF;
    v_definition := replace(v_definition, v_old, v_new);
    EXECUTE v_definition;
  END LOOP;
END;
$migration$;
