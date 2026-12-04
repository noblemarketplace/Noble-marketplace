-- Run the existing unpaid-order cancellation routine every five minutes.
-- This uses Supabase's built-in pg_cron extension; no Edge Function, pg_net,
-- external scheduler, or additional service credentials are required.
-- Apply first to staging. Production rollout remains a separate release step.

create extension if not exists pg_cron with schema pg_catalog;

do $migration$
declare
  v_job_id bigint;
begin
  select jobid
    into v_job_id
  from cron.job
  where jobname = 'noble-expire-unpaid-orders';

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'noble-expire-unpaid-orders',
    '*/5 * * * *',
    'select public.cancel_expired_unpaid_orders();'
  );
end;
$migration$;
