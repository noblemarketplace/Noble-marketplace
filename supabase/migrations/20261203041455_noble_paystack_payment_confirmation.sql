create or replace function public.confirm_paystack_payment(p_reference text, p_amount_kobo bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx public.payment_transactions%rowtype;
  v_order public.orders%rowtype;
begin
  select * into v_tx
  from public.payment_transactions
  where provider = 'paystack' and provider_reference = p_reference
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
  where id = v_tx.order_id and buyer_id = v_tx.buyer_id
  for update;

  if not found or v_order.status in ('cancelled', 'refunded') then
    raise exception 'Order cannot be paid';
  end if;

  update public.payment_transactions
  set status = 'successful', verified_at = now()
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
$$;

revoke all on function public.confirm_paystack_payment(text, bigint) from public, anon, authenticated;
grant execute on function public.confirm_paystack_payment(text, bigint) to service_role;
