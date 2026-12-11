-- Storage configuration only: bucket metadata and object RLS policies.
-- No storage.objects rows or file contents are copied.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types) values ('invoice-images','invoice-images',false,null,null) on conflict (id) do update set name=excluded.name, public=excluded.public, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types) values ('platform-subscription-proofs','platform-subscription-proofs',false,5242880,array['image/jpeg','image/png','image/webp','application/pdf']::text[]) on conflict (id) do update set name=excluded.name, public=excluded.public, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;
create policy "owner deletes invoice images" on storage.objects as permissive for delete to authenticated using (((bucket_id = 'invoice-images'::text) AND is_owner()));
create policy "owner updates invoice images" on storage.objects as permissive for update to authenticated using (((bucket_id = 'invoice-images'::text) AND is_owner()));
create policy "platform owner reads subscription proofs" on storage.objects as permissive for select to authenticated using (((bucket_id = 'platform-subscription-proofs'::text) AND is_owner()));
create policy "tenant admins read existing invoice images" on storage.objects as permissive for select to authenticated using (((bucket_id = 'invoice-images'::text) AND is_tenant_admin() AND (EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.image_path = objects.name) AND (i.tenant_id = current_tenant_id()))))));
create policy "tenant admins read own subscription proofs" on storage.objects as permissive for select to authenticated using (((bucket_id = 'platform-subscription-proofs'::text) AND ((storage.foldername(name))[1] = (current_tenant_id())::text) AND is_tenant_admin()));
create policy "tenant admins upload own subscription proofs" on storage.objects as permissive for insert to authenticated with check (((bucket_id = 'platform-subscription-proofs'::text) AND ((storage.foldername(name))[1] = (current_tenant_id())::text) AND is_tenant_admin()));
