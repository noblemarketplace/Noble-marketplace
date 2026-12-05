-- Deduct product inventory exactly once when a Paystack charge is verified.
-- A successful charge that cannot be fulfilled is held for manual review instead
-- of silently overselling stock or issuing a second payment attempt.

create or replace function public.confirm_paystack_payment_with_fee(
  p_reference text,
  p_amount_kobo bigint,
  p_processing_fee_kobo bigint default 0
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tx public.payment_transactions%rowtype;
  v_order public.orders%rowtype;
  v_fee_ngn numeric(14,2);
  v_item record;
  v_stock integer;
  v_product_status text;
begin
  if p_reference is null or pg_catalog.btrim(p_reference) = ''
     or p_amount_kobo is null or p_amount_kobo <= 0
     or p_processing_fee_kobo is null or p_processing_fee_kobo < 0 then
    raise exception 'Invalid Paystack amount, fee or reference';
  end if;

  select * into v_tx
    from public.payment_transactions
   where provider = 'paystack'
     and provider_reference = p_reference
   for update;

  if not found then
    raise exception 'Payment reference not found';
  end if;

  -- Idempotency: webhook and browser verification may arrive at the same time.
  if v_tx.status = 'successful' then
    return true;
  end if;

  if v_tx.currency <> 'NGN' or p_amount_kobo <> (v_tx.amount_ngn * 100) then
    raise exception 'Payment amount or currency mismatch';
  end if;

  select * into v_order
    from public.orders
   where id = v_tx.order_id
     and buyer_id = v_tx.buyer_id
   for update;

  if not found then
    raise exception 'Order cannot be paid';
  end if;

  if v_tx.status = 'refunded' then
    return false;
  end if;

  if v_tx.status = 'awaiting_verification' then
    return true;
  end if;

  v_fee_ngn := pg_catalog.round(p_processing_fee_kobo::numeric / 100, 2);

  -- A charge that arrives after cancellation/refund is not fulfilled automatically.
  if v_order.status in ('cancelled', 'refunded') then
    update public.payment_transactions
       set processing_fee_ngn = v_fee_ngn,
           status = 'awaiting_verification',
           verified_at = now()
     where id = v_tx.id;
    return true;
  end if;

  -- Lock every purchased product in a stable order, then check all stock before
  -- changing any inventory. This prevents concurrent successful orders from
  -- overselling the same product.
  for v_item in
    select oi.product_id, pg_catalog.sum(oi.quantity)::integer as quantity
      from public.order_items oi
     where oi.order_id = v_order.id
     group by oi.product_id
     order by oi.product_id
  loop
    v_stock := null;
    v_product_status := null;

    select p.stock, p.status
      into v_stock, v_product_status
      from public.products p
     where p.id = v_item.product_id
     for update;

    if not found or v_product_status <> 'active' or v_stock < v_item.quantity then
      -- The buyer has paid, but the product can no longer be fulfilled.
      -- Keep the transaction visible for manual support/refund reconciliation.
      update public.payment_transactions
         set processing_fee_ngn = v_fee_ngn,
             status = 'awaiting_verification',
             verified_at = now()
       where id = v_tx.id;
      return true;
    end if;
  end loop;

  -- All items are available and locked. Deduct them atomically.
  update public.products p
     set stock = p.stock - grouped.quantity,
         status = case
           when p.stock - grouped.quantity = 0 then 'sold_out'
           else p.status
         end
    from (
      select oi.product_id, pg_catalog.sum(oi.quantity)::integer as quantity
        from public.order_items oi
       where oi.order_id = v_order.id
       group by oi.product_id
    ) as grouped
   where p.id = grouped.product_id;

  update public.order_items
     set seller_processing_fee_ngn = 0
   where order_id = v_order.id;

  update public.payment_transactions
     set processing_fee_ngn = v_fee_ngn,
         status = 'successful',
         verified_at = now()
   where id = v_tx.id;

  update public.orders
     set payment_method = 'paystack',
         payment_status = 'paid',
         payment_reference = p_reference,
         status = case when status = 'pending' then 'paid' else status end,
         paid_at = coalesce(paid_at, now()),
         updated_at = now()
   where id = v_order.id;

  return true;
end;
$function$;

-- This function is called only by the authenticated server-side Edge Functions.
revoke all on function public.confirm_paystack_payment_with_fee(text, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.confirm_paystack_payment_with_fee(text, bigint, bigint)
  to service_role;
