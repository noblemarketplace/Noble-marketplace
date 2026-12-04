-- Noble Marketplace policy update: Noble absorbs Paystack processing fees.
-- Seller proceeds are reduced only by the agreed category commission and any
-- explicitly seller-funded adjustments. Provider fees remain Noble operating costs.
-- Apply to the isolated staging project first; production rollout is separate.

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
  select * into v_tx from public.payment_transactions
  where provider = 'paystack' and provider_reference = p_reference for update;
  if not found then raise exception 'Payment reference not found'; end if;
  if v_tx.status = 'successful' then return true; end if;
  if v_tx.currency <> 'NGN' or p_amount_kobo <> (v_tx.amount_ngn * 100) then
    raise exception 'Payment amount or currency mismatch';
  end if;
  select * into v_order from public.orders
  where id = v_tx.order_id and buyer_id = v_tx.buyer_id for update;
  if not found then
    raise exception 'Order cannot be paid';
  end if;

  -- Final transaction states are immutable under duplicate Paystack callbacks.
  if v_tx.status = 'refunded' then
    return false;
  end if;
  if v_tx.status = 'awaiting_verification' then
    return true;
  end if;

  v_fee_ngn := round(greatest(0,p_processing_fee_kobo)::numeric / 100, 2);

  -- A late successful charge never resurrects a cancelled order or consumes
  -- stock that has already been released. Record it for manual reconciliation.
  if v_order.status in ('cancelled','refunded') then
    update public.payment_transactions
      set processing_fee_ngn = v_fee_ngn,
          status = 'awaiting_verification',
          verified_at = now()
    where id = v_tx.id;
    return true;
  end if;

  -- Noble pays the processor fee. Keep the verified fee for Noble's operating
  -- expense reporting; do not deduct it from order_items or seller payouts.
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

  -- Affiliate incentives remain funded from Noble's commission, not sellers.
  update public.affiliate_earnings ae
    set status = 'void', amount_ngn = 0
  from public.order_items oi
  where ae.order_item_id = oi.id
    and ae.order_id = v_order.id
    and (oi.commission_amount_ngn - oi.buyer_discount_ngn - ae.amount_ngn) < 0;

  return true;
end;
$function$;

create or replace function noble_internal.accept_seller_fee_terms(p_terms_version text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  if p_terms_version is distinct from '2026-12-04-v2' then
    raise exception 'The seller settlement terms version is not valid.';
  end if;
  if not exists (select 1 from public.profiles where id = v_user) then
    raise exception 'A Noble seller account is required.';
  end if;
  insert into public.seller_fee_agreements(user_id, terms_version)
    values (v_user, p_terms_version)
    on conflict (user_id, terms_version) do nothing;
  return true;
end;
$function$;

revoke all on function noble_internal.accept_seller_fee_terms(text) from public, anon, authenticated;
grant execute on function noble_internal.accept_seller_fee_terms(text) to authenticated;

create or replace function public.accept_seller_fee_terms(p_terms_version text)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select noble_internal.accept_seller_fee_terms(p_terms_version);
$function$;

revoke all on function public.accept_seller_fee_terms(text) from public, anon;
grant execute on function public.accept_seller_fee_terms(text) to authenticated;

create or replace function public.require_seller_fee_terms_before_product_listing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from public.seller_fee_agreements
    where user_id = new.seller_id and terms_version = '2026-12-04-v2'
  ) then
    raise exception 'Accept the current Noble seller settlement terms before submitting a product listing.';
  end if;
  return new;
end;
$function$;

create or replace function public.require_seller_fee_terms_before_payout()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from public.seller_fee_agreements
    where user_id = new.seller_id and terms_version = '2026-12-04-v2'
  ) then
    raise exception 'Seller must accept the current Noble settlement terms before a payout can be recorded.';
  end if;
  return new;
end;
$function$;

comment on column public.payment_transactions.processing_fee_ngn is
'Actual verified payment-provider processing fee, recorded as a Noble Marketplace operating cost. It is not deducted from seller proceeds.';
comment on column public.order_items.seller_processing_fee_ngn is
'Legacy settlement field retained for compatibility. New Paystack orders use zero because Noble absorbs processing fees.';
