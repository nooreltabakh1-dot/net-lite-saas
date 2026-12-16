-- Allow tenant admins to delete only their own temporary subscription proof uploads.
-- A proof already referenced by any saved subscription request is protected.
DROP POLICY IF EXISTS "tenant admins delete own unsubmitted subscription proofs" ON storage.objects;

CREATE POLICY "tenant admins delete own unsubmitted subscription proofs"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'platform-subscription-proofs'
  AND (storage.foldername(name))[1] = public.current_tenant_id()::text
  AND public.is_tenant_admin()
  AND NOT EXISTS (
    SELECT 1
    FROM public.platform_subscription_requests AS request
    WHERE request.proof_path = name
  )
);
