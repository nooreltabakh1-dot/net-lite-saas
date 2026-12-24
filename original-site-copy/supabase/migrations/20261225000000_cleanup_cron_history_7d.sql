-- Keep pg_cron's own run history bounded.
-- The three fifteen-minute jobs write ~270 rows (~70 kB) a day into
-- cron.job_run_details and nothing ever removes them, which made this the
-- fastest growing table in the database. Drop runs older than seven days once
-- a day, at 03:20 UTC (05:20 Cairo).
-- Guarded so re-applying the migration is a no-op and never creates a
-- duplicate job.
do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'cleanup-cron-history-7d') then
    perform cron.schedule(
      'cleanup-cron-history-7d',
      '20 3 * * *',
      $job$delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days'$job$
    );
  end if;
end
$do$;
