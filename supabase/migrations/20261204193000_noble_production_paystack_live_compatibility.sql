-- Production-compatible Paystack fee accounting.
-- Adds only the columns required by the Live payment confirmation path.
-- Noble absorbs provider fees; seller proceeds are never reduced.

alter table public.payment_transactions
  add column if not exists processing_fee_ngn numeric(14,2) not null default 0
    check (processing_fee_ngn >= 0);

alter table public.order_items
  add column if not exists seller_processing_fee_ngn numeric(14,2) not null default 0
    check (seller_processing_fee_ngn >= 0);

create or replace function public.confirm_paystack_payment_with_fee(
  p_reference text,
  p_amount_kobo bigint,
  p_processing_fee_kobo bigint default 0
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_tx public.payment_transactions%rowtype;
  v_order public.orders%rowtype;
  v_fee_ngn numeric(14,2);
begin
  if p_amount_kobo is null or p_amount_kobo <= 0
     or p_processing_fee_kobo is null or p_processing_fee_kobo < 0 then
    raise exception 'Invalid Paystack amount or fee';
  end if;

  select * into v_tx
    from public.payment_transactions
   where provider = 'paystack'
     and provider_reference = p_reference
   for update;

  if not found then
    raise exception 'Payment reference not found';
  end if;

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

  v_fee_ngn := round(p_processing_fee_kobo::numeric / 100, 2);

  -- A late charge never reopens a cancelled/refunded order.
  if v_order.status in ('cancelled', 'refunded') then
    update public.payment_transactions
       set processing_fee_ngn = v_fee_ngn,
           status = 'awaiting_verification',
           verified_at = now()
     where id = v_tx.id;
    return true;
  end if;

  -- Noble pays Paystack's fee. Seller settlement values remain unchanged.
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

revoke all on function public.confirm_paystack_payment_with_fee(text,bigint,bigint)
  from public, anon, authenticated;
grant execute on function public.confirm_paystack_payment_with_fee(text,bigint,bigint)
  to service_role;
