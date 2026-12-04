-- Remove anonymous write privileges; public browsing remains read-only.
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;

-- Use initplan-friendly auth.uid() calls in policies without changing access rules.
drop policy if exists "Buyers and sellers can view order items" on public.order_items;
create policy "Buyers and sellers can view order items"
on public.order_items for select to authenticated
using (
  exists (
    select 1 from public.orders
    where orders.id = order_items.order_id
      and orders.buyer_id = (select auth.uid())
  )
  or seller_id = (select auth.uid())
);

drop policy if exists "Buyers can view own orders" on public.orders;
create policy "Buyers can view own orders"
on public.orders for select to authenticated
using (buyer_id = (select auth.uid()));

drop policy if exists "Approved sellers can add products" on public.products;
create policy "Approved sellers can add products"
on public.products for insert to authenticated
with check (
  seller_id = (select auth.uid())
  and exists (
    select 1 from public.profiles
    where profiles.id = (select auth.uid())
      and profiles.role = 'seller'
      and profiles.seller_status = 'approved'
  )
);

drop policy if exists "Sellers can update their own pending products" on public.products;
create policy "Sellers can update their own pending products"
on public.products for update to authenticated
using (seller_id = (select auth.uid()) and status = 'pending')
with check (seller_id = (select auth.uid()) and status = 'pending');

drop policy if exists "Sellers can view their own products" on public.products;
create policy "Sellers can view their own products"
on public.products for select to authenticated
using (seller_id = (select auth.uid()));

drop policy if exists "Users can update own basic profile" on public.profiles;
create policy "Users can update own basic profile"
on public.profiles for update to authenticated
using ((select auth.uid()) = id)
with check (
  (select auth.uid()) = id
  and role = 'buyer'
  and seller_status in ('not_applied','pending','rejected')
);

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
on public.profiles for select to authenticated
using ((select auth.uid()) = id);

drop policy if exists "Buyers can create their own reviews" on public.reviews;
create policy "Buyers can create their own reviews"
on public.reviews for insert to authenticated
with check (buyer_id = (select auth.uid()));

drop policy if exists "Users can submit their own seller application" on public.seller_applications;
create policy "Users can submit their own seller application"
on public.seller_applications for insert to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can view their own seller application" on public.seller_applications;
create policy "Users can view their own seller application"
on public.seller_applications for select to authenticated
using ((select auth.uid()) = user_id);

create or replace function public.confirm_paystack_payment(p_reference text, p_amount_kobo bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tx public.payment_transactions%rowtype;
  v_order public.orders%rowtype;
begin
  select * into v_tx
  from public.payment_transactions
  where provider = 'paystack' and provider_reference = p_reference
  for update;

  if not found then raise exception 'Payment reference not found'; end if;
  if v_tx.status = 'successful' then return true; end if;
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
revoke all on function public.confirm_paystack_payment(text,bigint) from public,anon,authenticated;
grant execute on function public.confirm_paystack_payment(text,bigint) to service_role;
