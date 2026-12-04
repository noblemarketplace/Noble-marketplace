-- Restore the Noble-admin authorization guard on seller payout preparation.
-- The function is SECURITY DEFINER and must not be callable by ordinary authenticated users.
create or replace function public.admin_create_order_payouts(p_order_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order_status text;
  v_payment_status text;
  v_created integer := 0;
begin
  if not public.is_noble_admin() then
    raise exception 'Administrator access required';
  end if;

  select o.status, o.payment_status
    into v_order_status, v_payment_status
  from public.orders o
  where o.id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_payment_status <> 'paid' then
    raise exception 'Payment must be confirmed before a seller payout can be prepared';
  end if;

  if v_order_status <> 'delivered' then
    raise exception 'The order must be marked delivered before seller payouts can be prepared';
  end if;

  if not exists (
    select 1 from public.order_items oi where oi.order_id = p_order_id
  ) then
    raise exception 'This order has no items to pay out';
  end if;

  if exists (
    select 1
    from public.order_items oi
    where oi.order_id = p_order_id
      and not exists (
        select 1 from public.order_shipments s
        where s.order_id = oi.order_id
          and s.seller_id = oi.seller_id
          and s.status = 'delivered'
      )
  ) then
    raise exception 'Every seller shipment must be marked delivered before payouts can be prepared';
  end if;

  if exists (
    select 1
    from public.shipment_feedback sf
    join public.order_shipments s on s.id = sf.shipment_id
    where s.order_id = p_order_id
      and sf.feedback_type = 'delivery_issue'
      and sf.status <> 'resolved'
  ) then
    raise exception 'An unresolved buyer delivery report is blocking seller payouts';
  end if;

  if exists (
    select 1 from public.refund_requests rr
    where rr.order_id = p_order_id
      and rr.status in ('submitted','under_review','approved')
  ) then
    raise exception 'An open buyer refund request is blocking seller payouts';
  end if;

  if exists (
    select 1 from public.buyer_reports br
    where br.order_id = p_order_id
      and br.status in ('submitted','under_review','awaiting_seller')
  ) then
    raise exception 'An unresolved buyer report is blocking seller payouts';
  end if;

  insert into public.seller_payouts (order_id, seller_id, amount_ngn, status)
  select
    oi.order_id,
    oi.seller_id,
    sum(coalesce(oi.seller_net_ngn, 0)),
    'pending'
  from public.order_items oi
  where oi.order_id = p_order_id
  group by oi.order_id, oi.seller_id
  having sum(coalesce(oi.seller_net_ngn, 0)) > 0
  on conflict (order_id, seller_id) do nothing;

  get diagnostics v_created = row_count;
  return v_created;
end;
$function$;
