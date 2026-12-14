\set ON_ERROR_STOP on

create trigger invoices_remember_delete_trg
after delete on public.invoices
for each row execute function public.invoices_remember_delete();

do $$
declare
  queued integer;
  skipped integer;
begin
  -- Explicit invoice deletion queues its image and preserves the no-regeneration marker.
  insert into public.customers values ('10000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001');
  insert into public.subscriptions values ('20000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
  insert into public.invoices values ('30000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','2026-12','tenant-a/invoice-a.png');
  delete from public.invoices where id='30000000-0000-0000-0000-000000000001';
  select count(*) into queued from public.invoice_image_cleanup_queue where path='tenant-a/invoice-a.png';
  select count(*) into skipped from public.invoice_skips where subscription_id='20000000-0000-0000-0000-000000000001' and billing_period='2026-12';
  if queued <> 1 or skipped <> 1 then
    raise exception 'Explicit invoice deletion did not queue image and preserve skip marker (queue %, skips %)', queued, skipped;
  end if;

  -- Customer deletion cascades invoice deletion; the image is queued transactionally.
  insert into public.customers values ('10000000-0000-0000-0000-000000000002','90000000-0000-0000-0000-000000000001');
  insert into public.subscriptions values ('20000000-0000-0000-0000-000000000002','90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002');
  insert into public.invoices values ('30000000-0000-0000-0000-000000000002','90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','2026-12','tenant-a/invoice-b.png');
  delete from public.customers where id='10000000-0000-0000-0000-000000000002';
  select count(*) into queued from public.invoice_image_cleanup_queue where path='tenant-a/invoice-b.png';
  if queued <> 1 then
    raise exception 'Customer cascade did not queue invoice image';
  end if;

  -- Retention cleanup owns its queue insert; this trigger must not duplicate it.
  insert into public.customers values ('10000000-0000-0000-0000-000000000003','90000000-0000-0000-0000-000000000001');
  insert into public.subscriptions values ('20000000-0000-0000-0000-000000000003','90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003');
  insert into public.invoices values ('30000000-0000-0000-0000-000000000003','90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000003','2026-12','tenant-a/invoice-c.png');
  perform set_config('app.invoice_retention_cleanup','on',false);
  delete from public.invoices where id='30000000-0000-0000-0000-000000000003';
  perform set_config('app.invoice_retention_cleanup','off',false);
  select count(*) into queued from public.invoice_image_cleanup_queue where path='tenant-a/invoice-c.png';
  select count(*) into skipped from public.invoice_skips where subscription_id='20000000-0000-0000-0000-000000000003';
  if queued <> 0 or skipped <> 0 then
    raise exception 'Retention cleanup was duplicated by invoice delete trigger (queue %, skips %)', queued, skipped;
  end if;

  -- Rows without an image must not add queue entries.
  insert into public.customers values ('10000000-0000-0000-0000-000000000004','90000000-0000-0000-0000-000000000001');
  insert into public.invoices values ('30000000-0000-0000-0000-000000000004','90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000004',null,null,null);
  delete from public.invoices where id='30000000-0000-0000-0000-000000000004';
  select count(*) into queued from public.invoice_image_cleanup_queue;
  if queued <> 2 then
    raise exception 'Unexpected queue count after deleting invoice without image: %', queued;
  end if;
end;
$$;
