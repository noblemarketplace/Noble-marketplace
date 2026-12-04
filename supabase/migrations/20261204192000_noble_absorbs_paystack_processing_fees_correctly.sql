-- Noble absorbs Paystack processing fees. Record the verified provider fee for Noble accounting,
-- but never deduct it from seller proceeds or charge sellers a processing-fee allocation.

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

  v_fee_ngn := round(greatest(0, p_processing_fee_kobo)::numeric / 100, 2);

  -- Do not reopen a closed order or consume stock after a late successful charge.
  if v_order.status in ('cancelled', 'refunded') then
    update public.payment_transactions
       set processing_fee_ngn = v_fee_ngn,
           status = 'awaiting_verification',
           verified_at = now()
     where id = v_tx.id;
    return true;
  end if;

  -- Seller proceeds are contractually protected: the platform absorbs the full fee.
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
         inventory_reserved = false,
         updated_at = now()
   where id = v_order.id;

  -- Incentives are funded from Noble's commission, never deducted from seller proceeds.
  update public.affiliate_earnings ae
     set status = 'void',
         amount_ngn = 0
    from public.order_items oi
   where ae.order_item_id = oi.id
     and ae.order_id = v_order.id
     and (oi.commission_amount_ngn - oi.buyer_discount_ngn - ae.amount_ngn) < 0;

  return true;
end;
$function$;

revoke all on function public.confirm_paystack_payment_with_fee(text,bigint,bigint)
  from public, anon, authenticated;
grant execute on function public.confirm_paystack_payment_with_fee(text,bigint,bigint)
  to service_role;
