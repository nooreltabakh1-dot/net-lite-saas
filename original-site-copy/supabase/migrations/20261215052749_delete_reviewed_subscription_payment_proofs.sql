-- Allow only the platform owner to delete objects from the private subscription-proof bucket.
-- No other storage bucket or merchant-owned file is affected.
DROP POLICY IF EXISTS "platform owner deletes subscription proofs" ON storage.objects;

CREATE POLICY "platform owner deletes subscription proofs"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'platform-subscription-proofs'
  AND public.is_owner()
);
