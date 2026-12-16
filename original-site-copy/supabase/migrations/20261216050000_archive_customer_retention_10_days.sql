-- Permanently remove customers that have remained archived for ten full days.
-- Customer foreign keys cascade their related rows; invoice deletion triggers
-- enqueue image paths for the existing invoice-image cleanup worker.
select cron.schedule(
  'purge-archived-customers-after-10-days',
  '*/15 * * * *',
  $job$
    delete from public.customers
    where status = 'archived'
      and archived_at is not null
      and archived_at <= now() - interval '10 days';
  $job$
);
