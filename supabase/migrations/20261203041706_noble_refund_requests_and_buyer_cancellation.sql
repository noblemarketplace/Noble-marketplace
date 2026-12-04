create table if not exists public.refund_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  amount_ngn bigint not null check (amount_ngn > 0),
  reason text not null check (char_length(btrim(reason)) between 3 and 120),
  details text check (details is null or char_length(btrim(details)) <= 2000),
  status text not null default 'submitted'
    check (status in ('submitted','under_review','approved','rejected','refunded')),
  admin_note text,
  refund_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists refund_requests_buyer_created_idx
  on public.refund_requests (buyer_id, created_at desc);
create index if not exists refund_requests_status_created_idx
  on public.refund_requests (status, created_at desc);

alter table public.refund_requests enable row level security;

drop policy if exists "Buyers and admins view refund requests" on public.refund_requests;
create policy "Buyers and admins view refund requests"
on public.refund_requests for select to authenticated
using (buyer_id = (select auth.uid()) or public.is_noble_admin());

drop policy if exists "Admins update refund requests" on public.refund_requests;
create policy "Admins update refund requests"
on public.refund_requests for update to authenticated
using (public.is_noble_admin())
with check (public.is_noble_admin());

create or replace function public.buyer_cancel_unpaid_order(p_order_id uuid, p_reason text default 'Cancelled by buyer')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Please sign in';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id and buyer_id = auth.uid()
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.payment_status = 'paid' or v_order.status in ('paid','processing','shipped','delivered','refunded') then
    raise exception 'Paid or fulfilled orders must use the refund request process';
  end if;

  if v_order.status = 'cancelled' then
    raise exception 'This order is already cancelled';
  end if;

  update public.orders
  set status = 'cancelled',
      cancelled_at = now(),
      cancellation_reason = left(coalesce(nullif(btrim(p_reason),''),'Cancelled by buyer'), 300),
      updated_at = now()
  where id = p_order_id;
end;
$$;

revoke all on function public.buyer_cancel_unpaid_order(uuid,text) from public, anon;
grant execute on function public.buyer_cancel_unpaid_order(uuid,text) to authenticated;

create or replace function public.buyer_request_refund(p_order_id uuid, p_reason text, p_details text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_request_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Please sign in';
  end if;

  if p_reason is null or char_length(btrim(p_reason)) not between 3 and 120 then
    raise exception 'Choose a valid refund reason';
  end if;
  if p_details is not null and char_length(btrim(p_details)) > 2000 then
    raise exception 'Details are too long';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id and buyer_id = auth.uid()
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.payment_status <> 'paid' or v_order.status in ('cancelled','refunded') then
    raise exception 'Only paid orders can be submitted for a refund';
  end if;

  if exists (
    select 1 from public.seller_payouts
    where order_id = p_order_id and status in ('processing','paid')
  ) then
    raise exception 'This order needs Noble support because a seller payout is already processing or completed';
  end if;

  insert into public.refund_requests(order_id,buyer_id,amount_ngn,reason,details)
  values (p_order_id,auth.uid(),v_order.total_ngn,btrim(p_reason),nullif(btrim(p_details),''))
  returning id into v_request_id;

  return v_request_id;
exception
  when unique_violation then
    raise exception 'A refund request already exists for this order';
end;
$$;

revoke all on function public.buyer_request_refund(uuid,text,text) from public, anon;
grant execute on function public.buyer_request_refund(uuid,text,text) to authenticated;

create or replace function public.admin_update_refund_request(
  p_request_id uuid,
  p_status text,
  p_admin_note text default null,
  p_refund_reference text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.refund_requests%rowtype;
begin
  if not public.is_noble_admin() then
    raise exception 'Administrator access required';
  end if;

  if p_status not in ('under_review','approved','rejected','refunded') then
    raise exception 'Invalid refund request status';
  end if;

  select * into v_request
  from public.refund_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Refund request not found';
  end if;

  if v_request.status in ('rejected','refunded') then
    raise exception 'This refund request is already closed';
  end if;

  if p_status = 'refunded' then
    if v_request.status <> 'approved' then
      raise exception 'Approve the refund request before marking it refunded';
    end if;
    if nullif(btrim(p_refund_reference),'') is null then
      raise exception 'Enter the successful refund or bank-transfer reference';
    end if;
    if exists (
      select 1 from public.seller_payouts
      where order_id = v_request.order_id and status in ('processing','paid')
    ) then
      raise exception 'Refund blocked because a seller payout is processing or has already been paid';
    end if;

    update public.seller_payouts
    set status = 'rejected',
        admin_note = coalesce(nullif(btrim(p_admin_note),''),'Held because the buyer refund was completed')
    where order_id = v_request.order_id and status in ('pending','approved');

    update public.orders
    set payment_status = 'refunded',
        status = 'refunded',
        updated_at = now()
    where id = v_request.order_id;

    update public.payment_transactions
    set status = 'refunded'
    where order_id = v_request.order_id and status = 'successful';
  end if;

  update public.refund_requests
  set status = p_status,
      admin_note = nullif(btrim(p_admin_note),''),
      refund_reference = case when p_status = 'refunded' then btrim(p_refund_reference) else refund_reference end,
      updated_at = now(),
      resolved_at = case when p_status in ('rejected','refunded') then now() else resolved_at end
  where id = p_request_id;
end;
$$;

revoke all on function public.admin_update_refund_request(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.admin_update_refund_request(uuid,text,text,text) to service_role;

-- The admin browser uses its authenticated Supabase session, so allow the RPC to
-- be called by authenticated users while the function itself checks admin membership.
grant execute on function public.admin_update_refund_request(uuid,text,text,text) to authenticated;
