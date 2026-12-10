create or replace function public.get_invoice_image_cleanup_batch()
returns table (id uuid, path text)
language sql
stable
security invoker
set search_path = public
as $function$
  select q.id, q.path
  from public.invoice_image_cleanup_queue q
  where q.tenant_id = public.current_tenant_id()
  order by q.created_at
  limit 100;
$function$;

create or replace function public.complete_invoice_image_cleanup(p_ids uuid[])
returns void
language sql
security invoker
set search_path = public
as $function$
  delete from public.invoice_image_cleanup_queue q
  where q.tenant_id = public.current_tenant_id()
    and q.id = any(coalesce(p_ids, '{}'::uuid[]));
$function$;

revoke all on function public.get_invoice_image_cleanup_batch() from public, anon;
revoke all on function public.complete_invoice_image_cleanup(uuid[]) from public, anon;
grant execute on function public.get_invoice_image_cleanup_batch() to authenticated;
grant execute on function public.complete_invoice_image_cleanup(uuid[]) to authenticated;