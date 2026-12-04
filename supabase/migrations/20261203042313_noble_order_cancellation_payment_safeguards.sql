create or replace function public.admin_cancel_unpaid_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment_status text;
  v_status text;
begin
  if not public.is_noble_admin() then
    raise exception 'Administrator access required';
  end if;

  select payment_status,status into v_payment_status,v_status
  from public.orders where id=p_order_id for update;

  if not found then raise exception 'Order not found'; end if;
  if v_payment_status in ('paid','processing') then
    raise exception 'This order is paid or has a payment in progress. Use the refund process or verify payment before cancelling.';
  end if;
  if v_status in ('cancelled','delivered') then raise exception 'This order cannot be cancelled.'; end if;

  update public.orders
  set status='cancelled',
      cancelled_at=now(),
      cancellation_reason='Cancelled by administrator: payment not completed',
      updated_at=now()
  where id=p_order_id;
end;
$$;

create or replace function public.admin_update_order_status(p_order_id uuid,p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment_status text;
  v_current_status text;
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_status not in ('pending','processing','shipped','delivered','cancelled') then
    raise exception 'Invalid fulfilment status. Payment status must be managed by the payment process.';
  end if;

  select payment_status,status into v_payment_status,v_current_status
  from public.orders where id=p_order_id for update;
  if not found then raise exception 'Order not found'; end if;

  if v_payment_status='paid' and p_status in ('pending','cancelled') then
    raise exception 'Paid orders cannot be reset or cancelled here. Use the refund request process.';
  end if;
  if v_payment_status<>'paid' and p_status in ('processing','shipped','delivered') then
    raise exception 'Payment must be confirmed before fulfilment can proceed';
  end if;
  if v_payment_status='processing' and p_status='cancelled' then
    raise exception 'A payment is in progress. Verify it before cancelling this order.';
  end if;

  update public.orders
  set status=p_status,
      cancelled_at=case when p_status='cancelled' then coalesce(cancelled_at,now()) else cancelled_at end,
      cancellation_reason=case when p_status='cancelled' then coalesce(cancellation_reason,'Cancelled by administrator') else cancellation_reason end,
      updated_at=now()
  where id=p_order_id;
end;
$$;

create or replace function public.buyer_cancel_unpaid_order(p_order_id uuid,p_reason text default 'Cancelled by buyer')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if auth.uid() is null then raise exception 'Please sign in'; end if;

  select * into v_order
  from public.orders
  where id=p_order_id and buyer_id=auth.uid()
  for update;

  if not found then raise exception 'Order not found'; end if;
  if v_order.payment_status in ('paid','processing') or v_order.status in ('paid','processing','shipped','delivered','refunded') then
    raise exception 'Paid orders or orders with a payment in progress must use the refund or payment-verification process';
  end if;
  if v_order.status='cancelled' then raise exception 'This order is already cancelled'; end if;

  update public.orders
  set status='cancelled',
      cancelled_at=now(),
      cancellation_reason=left(coalesce(nullif(btrim(p_reason),''),'Cancelled by buyer'),300),
      updated_at=now()
  where id=p_order_id;
end;
$$;

revoke all on function public.admin_cancel_unpaid_order(uuid) from public,anon;
grant execute on function public.admin_cancel_unpaid_order(uuid) to authenticated,service_role;
revoke all on function public.admin_update_order_status(uuid,text) from public,anon;
grant execute on function public.admin_update_order_status(uuid,text) to authenticated,service_role;
revoke all on function public.buyer_cancel_unpaid_order(uuid,text) from public,anon;
grant execute on function public.buyer_cancel_unpaid_order(uuid,text) to authenticated,service_role;
