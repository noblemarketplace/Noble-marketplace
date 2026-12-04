
create table if not exists public.order_shipments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  seller_id uuid not null references auth.users(id) on delete restrict,
  delivery_method text not null default 'seller_arranged'
    check (delivery_method in ('seller_arranged','noble_arranged')),
  courier_name text,
  tracking_number text,
  tracking_url text,
  status text not null default 'processing'
    check (status in ('processing','shipped','out_for_delivery','delivered','delivery_issue')),
  dispatch_notes text,
  dispatched_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, seller_id),
  check (tracking_url is null or tracking_url ~ '^https?://')
);

create index if not exists order_shipments_order_id_idx on public.order_shipments(order_id);
create index if not exists order_shipments_seller_id_idx on public.order_shipments(seller_id);

alter table public.order_shipments enable row level security;

drop policy if exists "Buyers sellers admins view order shipments" on public.order_shipments;
create policy "Buyers sellers admins view order shipments"
on public.order_shipments for select to authenticated
using (
  public.is_noble_admin()
  or seller_id = (select auth.uid())
  or exists (
    select 1 from public.orders o
    where o.id = order_shipments.order_id
      and o.buyer_id = (select auth.uid())
  )
);

drop policy if exists "Sellers create shipment for own paid order" on public.order_shipments;
create policy "Sellers create shipment for own paid order"
on public.order_shipments for insert to authenticated
with check (
  seller_id = (select auth.uid())
  and public.seller_can_view_order(order_id)
  and exists (
    select 1 from public.orders o
    where o.id = order_shipments.order_id
      and o.payment_status = 'paid'
      and o.status not in ('cancelled','delivered')
  )
  and status in ('processing','shipped','out_for_delivery')
);

drop policy if exists "Sellers update own shipment before delivery" on public.order_shipments;
create policy "Sellers update own shipment before delivery"
on public.order_shipments for update to authenticated
using (
  seller_id = (select auth.uid())
  and public.seller_can_view_order(order_id)
  and status <> 'delivered'
)
with check (
  seller_id = (select auth.uid())
  and public.seller_can_view_order(order_id)
  and status in ('processing','shipped','out_for_delivery','delivery_issue')
);

drop policy if exists "Admins manage order shipments" on public.order_shipments;
create policy "Admins manage order shipments"
on public.order_shipments for all to authenticated
using (public.is_noble_admin())
with check (public.is_noble_admin());

grant select, insert, update on public.order_shipments to authenticated;
revoke all on public.order_shipments from anon;
