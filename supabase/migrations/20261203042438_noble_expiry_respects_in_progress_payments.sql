create or replace function public.cancel_expired_unpaid_orders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.orders as o
  set status='cancelled',
      cancelled_at=now(),
      cancellation_reason='Automatically cancelled after 24 hours without payment',
      updated_at=now()
  where o.status='pending'
    and o.payment_status not in ('paid','processing')
    and o.auto_cancel_at is not null
    and o.auto_cancel_at<=now();

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
