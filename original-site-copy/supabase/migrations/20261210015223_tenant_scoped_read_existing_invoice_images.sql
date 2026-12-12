-- Existing receipt images remain readable only by their owning tenant admins.
-- No INSERT policy is created; image uploads remain disabled.
DROP POLICY IF EXISTS "owner reads invoice images" ON storage.objects;
CREATE POLICY "tenant admins read existing invoice images"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'invoice-images'
  AND public.is_tenant_admin()
  AND EXISTS (
    SELECT 1
    FROM public.invoices i
    WHERE i.image_path = storage.objects.name
      AND i.tenant_id = public.current_tenant_id()
  )
);