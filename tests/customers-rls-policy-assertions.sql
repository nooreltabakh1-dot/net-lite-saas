-- Verify customers RLS has one combined SELECT policy and tenant-only writes.
DO $$
DECLARE
  select_count integer;
  select_qual text;
  insert_check text;
  update_qual text;
  update_check text;
  delete_qual text;
BEGIN
  SELECT count(*) INTO select_count
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'customers'
    AND permissive = 'PERMISSIVE' AND cmd = 'SELECT'
    AND roles @> ARRAY['authenticated']::name[];

  IF select_count <> 1 THEN
    RAISE EXCEPTION 'customers must have exactly one permissive authenticated SELECT policy; found %', select_count;
  END IF;

  SELECT qual INTO select_qual
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'customers'
    AND policyname = 'customers_select_tenant_or_platform_owner'
    AND cmd = 'SELECT';

  IF select_qual IS NULL
     OR position('is_owner' IN select_qual) = 0
     OR position('current_tenant_id' IN select_qual) = 0 THEN
    RAISE EXCEPTION 'combined SELECT policy must preserve platform-owner and current-tenant reads';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'customers'
      AND cmd = 'ALL' AND permissive = 'PERMISSIVE'
      AND roles @> ARRAY['authenticated']::name[]
  ) THEN
    RAISE EXCEPTION 'broad ALL policy must be replaced by command-specific tenant policies';
  END IF;

  SELECT with_check INTO insert_check FROM pg_policies
  WHERE schemaname='public' AND tablename='customers'
    AND policyname='tenant members insert customers' AND cmd='INSERT';
  SELECT qual, with_check INTO update_qual, update_check FROM pg_policies
  WHERE schemaname='public' AND tablename='customers'
    AND policyname='tenant members update customers' AND cmd='UPDATE';
  SELECT qual INTO delete_qual FROM pg_policies
  WHERE schemaname='public' AND tablename='customers'
    AND policyname='tenant members delete customers' AND cmd='DELETE';

  IF insert_check IS NULL OR position('current_tenant_id' IN insert_check)=0
     OR position('is_owner' IN insert_check)>0 THEN
    RAISE EXCEPTION 'INSERT must remain tenant-scoped and must not grant platform-owner writes';
  END IF;
  IF update_qual IS NULL OR update_check IS NULL
     OR position('current_tenant_id' IN update_qual)=0
     OR position('current_tenant_id' IN update_check)=0
     OR position('is_owner' IN update_qual)>0
     OR position('is_owner' IN update_check)>0 THEN
    RAISE EXCEPTION 'UPDATE must remain tenant-scoped and must not grant platform-owner writes';
  END IF;
  IF delete_qual IS NULL OR position('current_tenant_id' IN delete_qual)=0
     OR position('is_owner' IN delete_qual)>0 THEN
    RAISE EXCEPTION 'DELETE must remain tenant-scoped and must not grant platform-owner writes';
  END IF;
END;
$$;
