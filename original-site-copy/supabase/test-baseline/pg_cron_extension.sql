-- Enable the extension only; do not copy or activate production scheduled jobs.
create extension if not exists pg_cron with schema pg_catalog;
