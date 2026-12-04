-- Noble Marketplace affiliate programme and seller-settlement processing fees.
-- This migration is prepared for review. It has NOT been applied to production.

alter table public.payment_transactions
  add column if not exists processing_fee_ngn numeric(14,2) not null default 0
    check (processing_fee_ngn >= 0);

alter table public.orders
  add column if not exists inventory_reserved boolean not null default false;

alter table public.orders
  add column if not exists first_purchase_discount_ngn bigint not null default 0
    check (first_purchase_discount_ngn >= 0);

alter table public.order_items
  add column if not exists buyer_discount_ngn bigint not null default 0
    check (buyer_discount_ngn >= 0),
  add column if not exists seller_processing_fee_ngn numeric(14,2) not null default 0
    check (seller_processing_fee_ngn >= 0),
  add column if not exists affiliate_id uuid,
  add column if not exists affiliate_commission_ngn bigint not null default 0
    check (affiliate_commission_ngn >= 0);

-- Preserve Paystack's exact kobo fee and seller balances to two decimal places in NGN.
alter table public.order_items
  alter column seller_net_ngn type numeric(14,2) using seller_net_ngn::numeric;
alter table public.seller_payouts
  alter column amount_ngn type numeric(14,2) using amount_ngn::numeric;

create table if not exists public.affiliate_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  affiliate_commission_percent numeric(5,2) not null default 0.50
    check (affiliate_commission_percent >= 0 and affiliate_commission_percent <= 10),
  first_purchase_discount_percent numeric(5,2) not null default 1.00
    check (first_purchase_discount_percent >= 0 and first_purchase_discount_percent <= 10),
  attribution_days integer not null default 30 check (attribution_days between 1 and 90),
  minimum_payout_ngn bigint not null default 5000 check (minimum_payout_ngn >= 0),
  updated_at timestamptz not null default now()
);

insert into public.affiliate_settings (id) values (true)
on conflict (id) do nothing;

create table if not exists public.affiliate_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  referral_code text unique not null default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','suspended')),
  social_platform text not null,
  website_url text,
  audience_size text,
  promotion_channels text not null,
  country text not null default 'Nigeria',
  admin_note text,
  applied_at timestamptz not null default now(),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.affiliate_clicks (
  token uuid primary key,
  affiliate_id uuid not null references public.affiliate_profiles(user_id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  clicked_at timestamptz not null default now(),
  expires_at timestamptz not null,
  converted_order_id uuid references public.orders(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.affiliate_earnings (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliate_profiles(user_id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  order_item_id uuid not null unique references public.order_items(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  sale_amount_ngn bigint not null check (sale_amount_ngn >= 0),
  commission_percent numeric(5,2) not null check (commission_percent >= 0),
  amount_ngn bigint not null default 0 check (amount_ngn >= 0),
  status text not null default 'pending'
    check (status in ('pending','available','requested','paid','void')),
  created_at timestamptz not null default now(),
  available_at timestamptz,
  paid_at timestamptz
);

create table if not exists public.affiliate_payout_requests (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliate_profiles(user_id) on delete cascade,
  amount_ngn bigint not null check (amount_ngn > 0),
  status text not null default 'pending'
    check (status in ('pending','approved','processing','paid','rejected')),
  payout_reference text,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists affiliate_clicks_affiliate_expiry_idx
  on public.affiliate_clicks (affiliate_id, expires_at desc);
create index if not exists affiliate_earnings_affiliate_status_idx
  on public.affiliate_earnings (affiliate_id, status, created_at desc);
create index if not exists affiliate_earnings_order_idx
  on public.affiliate_earnings (order_id);
create index if not exists noble_buyer_reports_order_status_idx
  on public.buyer_reports (order_id, status);
create index if not exists noble_order_items_order_idx
  on public.order_items (order_id);
create index if not exists noble_buyer_report_evidence_uploaded_by_idx
  on public.buyer_report_evidence (uploaded_by);
create index if not exists noble_buyer_report_messages_sender_idx
  on public.buyer_report_messages (sender_id);
create index if not exists noble_buyer_reports_product_idx
  on public.buyer_reports (product_id);
create index if not exists noble_marketplace_partners_owner_idx
  on public.marketplace_partners (owner_id);
create index if not exists noble_push_subscriptions_user_idx
  on public.noble_push_subscriptions (user_id);
create index if not exists noble_order_items_product_idx
  on public.order_items (product_id);
create index if not exists noble_payment_transactions_buyer_idx
  on public.payment_transactions (buyer_id);
create index if not exists noble_products_seller_idx
  on public.products (seller_id);
create index if not exists noble_reviews_product_idx
  on public.reviews (product_id);

-- Preserve the existing unique pending-attempt invariant in fresh and upgraded schemas.
create unique index if not exists payment_transactions_one_pending_paystack_per_order_idx
  on public.payment_transactions (order_id)
  where provider = 'paystack' and status = 'pending';

-- Expiry settings are backend-only. RLS has no client policies, so remove
-- unnecessary Data API privileges from browser roles as defense in depth.
revoke all on table public.order_expiry_settings from anon, authenticated;
grant all on table public.order_expiry_settings to service_role;
create index if not exists affiliate_payout_requests_affiliate_status_idx
  on public.affiliate_payout_requests (affiliate_id, status, created_at desc);

alter table public.affiliate_settings enable row level security;
alter table public.affiliate_profiles enable row level security;
alter table public.affiliate_clicks enable row level security;
alter table public.affiliate_earnings enable row level security;
alter table public.affiliate_payout_requests enable row level security;

drop policy if exists "Affiliate settings are readable" on public.affiliate_settings;
create policy "Affiliate settings are readable"
  on public.affiliate_settings for select to anon, authenticated using (true);
drop policy if exists "Noble admins manage affiliate settings" on public.affiliate_settings;
create policy "Noble admins manage affiliate settings"
  on public.affiliate_settings for all to authenticated
  using ((select public.is_noble_admin()))
  with check ((select public.is_noble_admin()));

drop policy if exists "Users can read their affiliate profile" on public.affiliate_profiles;
create policy "Users can read their affiliate profile"
  on public.affiliate_profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_noble_admin()));
drop policy if exists "Users can apply as affiliates" on public.affiliate_profiles;
create policy "Users can apply as affiliates"
  on public.affiliate_profiles for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and referral_code ~ '^[A-F0-9]{10}$'
  );
drop policy if exists "Noble admins review affiliate profiles" on public.affiliate_profiles;
create policy "Noble admins review affiliate profiles"
  on public.affiliate_profiles for update to authenticated
  using ((select public.is_noble_admin()))
  with check ((select public.is_noble_admin()));

-- Click tokens are created only by the server-side tracking function.
drop policy if exists "Affiliate clicks are private" on public.affiliate_clicks;
create policy "Affiliate clicks are private"
  on public.affiliate_clicks for select to authenticated
  using (affiliate_id = (select auth.uid()) or (select public.is_noble_admin()));

drop policy if exists "Affiliates read their own earnings" on public.affiliate_earnings;
create policy "Affiliates read their own earnings"
  on public.affiliate_earnings for select to authenticated
  using (affiliate_id = (select auth.uid()) or (select public.is_noble_admin()));

drop policy if exists "Affiliates read their payout requests" on public.affiliate_payout_requests;
create policy "Affiliates read their payout requests"
  on public.affiliate_payout_requests for select to authenticated
  using (affiliate_id = (select auth.uid()) or (select public.is_noble_admin()));
drop policy if exists "Noble admins manage affiliate payout requests" on public.affiliate_payout_requests;
create policy "Noble admins manage affiliate payout requests"
  on public.affiliate_payout_requests for update to authenticated
  using ((select public.is_noble_admin()))
  with check ((select public.is_noble_admin()));

grant select on public.affiliate_settings to anon, authenticated;
grant update on public.affiliate_settings to authenticated;
grant select, insert, update on public.affiliate_profiles to authenticated;
grant select on public.affiliate_clicks, public.affiliate_earnings to authenticated;
grant select, insert, update on public.affiliate_payout_requests to authenticated;
grant all on public.affiliate_settings, public.affiliate_profiles, public.affiliate_clicks,
  public.affiliate_earnings, public.affiliate_payout_requests to service_role;

create or replace function public.apply_order_incentives(
  p_order_id uuid,
  p_buyer_id uuid,
  p_affiliate_click_token uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_settings public.affiliate_settings%rowtype;
  v_click public.affiliate_clicks%rowtype;
  v_discount bigint := 0;
  v_eligible_subtotal bigint := 0;
  v_affiliate_rate numeric(5,2) := 0;
  v_affiliate_id uuid := null;
  v_earnings_count integer := 0;
begin
  if p_order_id is null or p_buyer_id is null then
    raise exception 'A valid buyer and order are required.';
  end if;

  -- Serialize incentive claims per buyer to prevent duplicate first-order discounts.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_buyer_id::text, 0)
  );

  select * into v_order
  from public.orders
  where id = p_order_id and buyer_id = p_buyer_id
  for update;

  if not found or v_order.payment_status <> 'pending' then
    raise exception 'Order is not eligible for incentive processing.';
  end if;

  select * into v_settings
  from public.affiliate_settings
  where id = true;

  if not found or not v_settings.enabled then
    return pg_catalog.jsonb_build_object('discount_ngn', 0, 'affiliate_earnings', 0);
  end if;

  v_discount := coalesce(v_order.first_purchase_discount_ngn, 0);

  select coalesce(sum(oi.unit_price_ngn * oi.quantity), 0)
    into v_eligible_subtotal
  from public.order_items oi
  join public.products p on p.id = oi.product_id
  where oi.order_id = p_order_id
    and oi.commission_percent >= 4
    and p.category not in ('Cars & Trucks', 'Real Estate');

  -- If another order has already become this buyer's first paid purchase,
  -- release any discount previously reserved on this still-unpaid order.
  if exists (
    select 1 from public.orders prior
    where prior.buyer_id = p_buyer_id
      and prior.id <> p_order_id
      and prior.payment_status = 'paid'
  ) then
    if v_discount > 0 then
      update public.order_items
      set buyer_discount_ngn = 0
      where order_id = p_order_id;

      update public.orders
      set first_purchase_discount_ngn = 0,
          total_ngn = greatest(0, subtotal_ngn + coalesce(delivery_fee_ngn, 0)),
          updated_at = now()
      where id = p_order_id;
      v_discount := 0;
    end if;
  elsif v_discount = 0 and v_eligible_subtotal > 0
     and not exists (
       select 1 from public.orders pending_claim
       where pending_claim.buyer_id = p_buyer_id
         and pending_claim.id <> p_order_id
         and pending_claim.first_purchase_discount_ngn > 0
         and pending_claim.payment_status in ('pending','processing')
         and pending_claim.status not in ('cancelled','refunded')
     ) then
    v_discount := pg_catalog.round(
      v_eligible_subtotal * v_settings.first_purchase_discount_percent / 100
    )::bigint;

    update public.orders
      set first_purchase_discount_ngn = v_discount,
          total_ngn = greatest(0, subtotal_ngn + coalesce(delivery_fee_ngn, 0) - v_discount),
          updated_at = now()
    where id = p_order_id;

    with eligible as (
      select oi.id,
             oi.unit_price_ngn * oi.quantity as line_total,
             sum(oi.unit_price_ngn * oi.quantity)
               over (order by oi.id rows unbounded preceding) as cumulative_total,
             sum(oi.unit_price_ngn * oi.quantity) over () as total
      from public.order_items oi
      join public.products p on p.id = oi.product_id
      where oi.order_id = p_order_id
        and oi.commission_percent >= 4
        and p.category not in ('Cars & Trucks', 'Real Estate')
    ), shares as (
      select id,
        (floor(v_discount::numeric * cumulative_total / nullif(total,0))
         - floor(v_discount::numeric * (cumulative_total - line_total) / nullif(total,0)))::bigint as share
      from eligible
    )
    update public.order_items oi
      set buyer_discount_ngn = shares.share
    from shares
    where oi.id = shares.id;
  end if;

  if p_affiliate_click_token is not null then
    select * into v_click
    from public.affiliate_clicks
    where token = p_affiliate_click_token
      and expires_at > now()
      and converted_order_id is null
    for update;

    if found then
      select ap.user_id into v_affiliate_id
      from public.affiliate_profiles ap
      where ap.user_id = v_click.affiliate_id
        and ap.status = 'approved';

      if v_affiliate_id is not null
         and v_affiliate_id <> p_buyer_id
         and not exists (
           select 1 from public.orders prior
           where prior.buyer_id = p_buyer_id
             and prior.id <> p_order_id
             and prior.payment_status = 'paid'
         ) then
        v_affiliate_rate := v_settings.affiliate_commission_percent;

        insert into public.affiliate_earnings (
          affiliate_id, order_id, order_item_id, product_id,
          sale_amount_ngn, commission_percent, amount_ngn, status
        )
        select v_affiliate_id, p_order_id, oi.id, oi.product_id,
               oi.unit_price_ngn * oi.quantity, v_affiliate_rate,
               pg_catalog.round(
                 (oi.unit_price_ngn * oi.quantity) * v_affiliate_rate / 100
               )::bigint,
               'pending'
        from public.order_items oi
        join public.products p on p.id = oi.product_id
        where oi.order_id = p_order_id
          and oi.product_id = v_click.product_id
          and oi.commission_percent >= 4
          and p.category not in ('Cars & Trucks', 'Real Estate')
        on conflict (order_item_id, earning_type) do nothing;

        get diagnostics v_earnings_count = row_count;

        if v_earnings_count > 0 then
          update public.order_items oi
            set affiliate_id = v_affiliate_id,
                affiliate_commission_ngn = pg_catalog.round(
                  (oi.unit_price_ngn * oi.quantity) * v_affiliate_rate / 100
                )::bigint
          from public.products p
          where oi.product_id = p.id
            and oi.order_id = p_order_id
            and oi.product_id = v_click.product_id
            and oi.commission_percent >= 4
            and p.category not in ('Cars & Trucks', 'Real Estate');

          update public.affiliate_clicks
            set converted_order_id = p_order_id
          where token = p_affiliate_click_token;
        end if;
      end if;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'discount_ngn', v_discount,
    'affiliate_earnings', v_earnings_count
  );
end;
$function$;

revoke all on function public.apply_order_incentives(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.apply_order_incentives(uuid,uuid,uuid) to service_role;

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
  v_fee_to_allocate numeric(14,2);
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
  -- A refunded payment must never return to the manual-review queue.
  if v_tx.status = 'refunded' then
    return false;
  end if;
  if v_tx.status = 'awaiting_verification' then
    return true;
  end if;

  v_fee_ngn := round(greatest(0,p_processing_fee_kobo)::numeric / 100, 2);

  -- A late successful Paystack charge must never resurrect a cancelled order
  -- or consume stock that has already been released. Record it for manual
  -- refund/reconciliation and acknowledge the provider event idempotently.
  if v_order.status in ('cancelled','refunded') then
    update public.payment_transactions
      set processing_fee_ngn = v_fee_ngn,
          status = 'awaiting_verification',
          verified_at = now()
    where id = v_tx.id;
    return true;
  end if;
  select least(v_fee_ngn, coalesce(sum(greatest(seller_net_ngn, 0)),0))
    into v_fee_to_allocate
  from public.order_items where order_id = v_order.id;

  with item_base as (
    select id, seller_net_ngn,
           sum(seller_net_ngn) over () as total_net,
           sum(seller_net_ngn) over (order by id rows unbounded preceding) as cumulative_net
    from public.order_items
    where order_id = v_order.id and seller_net_ngn > 0
  ), shares as (
    select id,
      (round(v_fee_to_allocate * cumulative_net / nullif(total_net,0), 2)
       - round(v_fee_to_allocate * (cumulative_net - seller_net_ngn) / nullif(total_net,0), 2))::numeric(14,2) as fee_share
    from item_base
  )
  update public.order_items oi
    set seller_processing_fee_ngn = shares.fee_share,
        seller_net_ngn = greatest(0, oi.seller_net_ngn - shares.fee_share)
  from shares where oi.id = shares.id;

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
    set status = 'void', amount_ngn = 0
  from public.order_items oi
  where ae.order_item_id = oi.id
    and ae.order_id = v_order.id
    and (oi.commission_amount_ngn - oi.buyer_discount_ngn - ae.amount_ngn) < 0;

  return true;
end;
$function$;

revoke all on function public.confirm_paystack_payment_with_fee(text,bigint,bigint) from public, anon, authenticated;
grant execute on function public.confirm_paystack_payment_with_fee(text,bigint,bigint) to service_role;

create or replace function public.refresh_affiliate_earnings_for_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_blocked boolean;
  v_void boolean;
  v_batch_ids uuid[];
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then return; end if;

  v_void := v_order.status in ('cancelled','refunded')
            or v_order.payment_status = 'refunded';

  select (
    exists (
      select 1 from public.refund_requests rr
      where rr.order_id = p_order_id
        and rr.status in ('submitted','under_review','approved')
    )
    or exists (
      select 1 from public.buyer_reports br
      where br.order_id = p_order_id
        and br.status in ('submitted','under_review','awaiting_seller')
    )
  ) into v_blocked;

  if v_void or v_blocked then
    select array_agg(distinct payout_request_id)
      into v_batch_ids
    from public.affiliate_earnings
    where order_id = p_order_id and payout_request_id is not null;

    if v_batch_ids is not null then
      update public.affiliate_payout_requests
        set status = 'rejected',
            admin_note = coalesce(
              admin_note,
              'Payout batch held because an associated order was cancelled, refunded or has an unresolved buyer report.'
            ),
            updated_at = now()
      where id = any(v_batch_ids)
        and status in ('pending','approved');

      update public.affiliate_earnings
        set status = case
              when order_id = p_order_id and v_void then 'void'
              when order_id = p_order_id then 'pending'
              else 'available'
            end,
            amount_ngn = case when order_id = p_order_id and v_void then 0 else amount_ngn end,
            available_at = case when order_id = p_order_id then null else available_at end,
            payout_request_id = null
      where payout_request_id = any(v_batch_ids)
        and status = 'requested';
    end if;

    update public.affiliate_earnings
      set status = case when v_void then 'void' else 'pending' end,
          amount_ngn = case when v_void then 0 else amount_ngn end,
          available_at = null,
          payout_request_id = null
    where order_id = p_order_id
      and status in ('available','pending','requested')
      and (payout_request_id is null or v_batch_ids is null);
  elsif v_order.payment_status = 'paid' and v_order.status = 'delivered' then
    update public.affiliate_earnings
      set status = 'available',
          available_at = coalesce(available_at, now())
    where order_id = p_order_id and status = 'pending';
  end if;
end;
$function$;

create or replace function public.handle_affiliate_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.refresh_affiliate_earnings_for_order(new.id);
  return new;
end;
$function$;

drop trigger if exists noble_affiliate_order_status on public.orders;
create trigger noble_affiliate_order_status
after update of status, payment_status on public.orders
for each row execute function public.handle_affiliate_order_status();

create or replace function public.handle_affiliate_refund_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.refresh_affiliate_earnings_for_order(new.order_id);
  return new;
end;
$function$;

drop trigger if exists noble_affiliate_refund_status on public.refund_requests;
create trigger noble_affiliate_refund_status
after insert or update of status on public.refund_requests
for each row execute function public.handle_affiliate_refund_status();

create or replace function public.request_affiliate_payout()
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_settings public.affiliate_settings%rowtype;
  v_available bigint;
  v_request_amount bigint;
  v_request_id uuid;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  select * into v_settings from public.affiliate_settings where id = true;
  if not found or not v_settings.enabled then raise exception 'Affiliate payouts are currently unavailable.'; end if;
  if not exists (select 1 from public.affiliate_profiles where user_id = v_user and status = 'approved') then
    raise exception 'Your affiliate application must be approved before requesting a payout.';
  end if;
  select coalesce(sum(amount_ngn),0) into v_available
    from public.affiliate_earnings where affiliate_id = v_user and status = 'available';
  -- Earnings already assigned to an open payout request are no longer in the available balance.
  v_request_amount := v_available;
  if v_request_amount < v_settings.minimum_payout_ngn then
    raise exception 'Your available balance has not reached the minimum payout amount.';
  end if;
  insert into public.affiliate_payout_requests(affiliate_id,amount_ngn)
    values (v_user,v_request_amount) returning id into v_request_id;
  update public.affiliate_earnings
    set status = 'requested'
    where affiliate_id = v_user and status = 'available';
  return v_request_id;
end;
$function$;

revoke all on function public.request_affiliate_payout() from public, anon;
grant execute on function public.request_affiliate_payout() to authenticated;

-- Admins use the existing Noble admin identity table and is_noble_admin() guard.

drop policy if exists "Noble admins review affiliate profiles" on public.affiliate_profiles;
create policy "Noble admins review affiliate profiles"
  on public.affiliate_profiles for update to authenticated
  using ((select public.is_noble_admin()))
  with check ((select public.is_noble_admin()));

-- Click tokens are created only by the server-side tracking function.
drop policy if exists "Affiliate clicks are private" on public.affiliate_clicks;
create policy "Affiliate clicks are private"
  on public.affiliate_clicks for select to authenticated
  using (affiliate_id = (select auth.uid()) or (select public.is_noble_admin()));

drop policy if exists "Affiliates read their own earnings" on public.affiliate_earnings;
create policy "Affiliates read their own earnings"
  on public.affiliate_earnings for select to authenticated
  using (affiliate_id = (select auth.uid()) or (select public.is_noble_admin()));

drop policy if exists "Affiliates read their payout requests" on public.affiliate_payout_requests;
create policy "Affiliates read their payout requests"
  on public.affiliate_payout_requests for select to authenticated
  using (affiliate_id = (select auth.uid()) or (select public.is_noble_admin()));
drop policy if exists "Noble admins manage affiliate payout requests" on public.affiliate_payout_requests;
create policy "Noble admins manage affiliate payout requests"
  on public.affiliate_payout_requests for update to authenticated
  using ((select public.is_noble_admin()))
  with check ((select public.is_noble_admin()));

grant select on public.affiliate_settings to anon, authenticated;
grant select, insert on public.affiliate_profiles to authenticated;
grant select on public.affiliate_clicks, public.affiliate_earnings to authenticated;
grant select, insert, update on public.affiliate_payout_requests to authenticated;
grant all on public.affiliate_settings, public.affiliate_profiles, public.affiliate_clicks,
  public.affiliate_earnings, public.affiliate_payout_requests to service_role;

create or replace function public.apply_order_incentives(
  p_order_id uuid,
  p_buyer_id uuid,
  p_affiliate_click_token uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_settings public.affiliate_settings%rowtype;
  v_click public.affiliate_clicks%rowtype;
  v_discount bigint := 0;
  v_eligible_subtotal bigint := 0;
  v_affiliate_rate numeric(5,2) := 0;
  v_affiliate_id uuid := null;
  v_earnings_count integer := 0;
begin
  if p_order_id is null or p_buyer_id is null then
    raise exception 'A valid buyer and order are required.';
  end if;

  -- Serialize incentive claims per buyer to prevent duplicate first-order discounts.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_buyer_id::text, 0)
  );

  select * into v_order
  from public.orders
  where id = p_order_id and buyer_id = p_buyer_id
  for update;

  if not found or v_order.payment_status <> 'pending' then
    raise exception 'Order is not eligible for incentive processing.';
  end if;

  select * into v_settings
  from public.affiliate_settings
  where id = true;

  if not found or not v_settings.enabled then
    return pg_catalog.jsonb_build_object('discount_ngn', 0, 'affiliate_earnings', 0);
  end if;

  v_discount := coalesce(v_order.first_purchase_discount_ngn, 0);

  select coalesce(sum(oi.unit_price_ngn * oi.quantity), 0)
    into v_eligible_subtotal
  from public.order_items oi
  join public.products p on p.id = oi.product_id
  where oi.order_id = p_order_id
    and oi.commission_percent >= 4
    and p.category not in ('Cars & Trucks', 'Real Estate');

  -- If another order has already become this buyer's first paid purchase,
  -- release any discount previously reserved on this still-unpaid order.
  if exists (
    select 1 from public.orders prior
    where prior.buyer_id = p_buyer_id
      and prior.id <> p_order_id
      and prior.payment_status = 'paid'
  ) then
    if v_discount > 0 then
      update public.order_items
      set buyer_discount_ngn = 0
      where order_id = p_order_id;

      update public.orders
      set first_purchase_discount_ngn = 0,
          total_ngn = greatest(0, subtotal_ngn + coalesce(delivery_fee_ngn, 0)),
          updated_at = now()
      where id = p_order_id;
      v_discount := 0;
    end if;
  elsif v_discount = 0 and v_eligible_subtotal > 0
     and not exists (
       select 1 from public.orders pending_claim
       where pending_claim.buyer_id = p_buyer_id
         and pending_claim.id <> p_order_id
         and pending_claim.first_purchase_discount_ngn > 0
         and pending_claim.payment_status in ('pending','processing')
         and pending_claim.status not in ('cancelled','refunded')
     ) then
    v_discount := pg_catalog.round(
      v_eligible_subtotal * v_settings.first_purchase_discount_percent / 100
    )::bigint;

    update public.orders
      set first_purchase_discount_ngn = v_discount,
          total_ngn = greatest(0, subtotal_ngn + coalesce(delivery_fee_ngn, 0) - v_discount),
          updated_at = now()
    where id = p_order_id;

    with eligible as (
      select oi.id,
             oi.unit_price_ngn * oi.quantity as line_total,
             sum(oi.unit_price_ngn * oi.quantity)
               over (order by oi.id rows unbounded preceding) as cumulative_total,
             sum(oi.unit_price_ngn * oi.quantity) over () as total
      from public.order_items oi
      join public.products p on p.id = oi.product_id
      where oi.order_id = p_order_id
        and oi.commission_percent >= 4
        and p.category not in ('Cars & Trucks', 'Real Estate')
    ), shares as (
      select id,
        (floor(v_discount::numeric * cumulative_total / nullif(total,0))
         - floor(v_discount::numeric * (cumulative_total - line_total) / nullif(total,0)))::bigint as share
      from eligible
    )
    update public.order_items oi
      set buyer_discount_ngn = shares.share
    from shares
    where oi.id = shares.id;
  end if;

  if p_affiliate_click_token is not null then
    select * into v_click
    from public.affiliate_clicks
    where token = p_affiliate_click_token
      and expires_at > now()
      and converted_order_id is null
    for update;

    if found then
      select ap.user_id into v_affiliate_id
      from public.affiliate_profiles ap
      where ap.user_id = v_click.affiliate_id
        and ap.status = 'approved';

      if v_affiliate_id is not null
         and v_affiliate_id <> p_buyer_id
         and not exists (
           select 1 from public.orders prior
           where prior.buyer_id = p_buyer_id
             and prior.id <> p_order_id
             and prior.payment_status = 'paid'
         ) then
        v_affiliate_rate := v_settings.affiliate_commission_percent;

        insert into public.affiliate_earnings (
          affiliate_id, order_id, order_item_id, product_id,
          sale_amount_ngn, commission_percent, amount_ngn, status
        )
        select v_affiliate_id, p_order_id, oi.id, oi.product_id,
               oi.unit_price_ngn * oi.quantity, v_affiliate_rate,
               pg_catalog.round(
                 (oi.unit_price_ngn * oi.quantity) * v_affiliate_rate / 100
               )::bigint,
               'pending'
        from public.order_items oi
        join public.products p on p.id = oi.product_id
        where oi.order_id = p_order_id
          and oi.product_id = v_click.product_id
          and oi.commission_percent >= 4
          and p.category not in ('Cars & Trucks', 'Real Estate')
        on conflict (order_item_id, earning_type) do nothing;

        get diagnostics v_earnings_count = row_count;

        if v_earnings_count > 0 then
          update public.order_items oi
            set affiliate_id = v_affiliate_id,
                affiliate_commission_ngn = pg_catalog.round(
                  (oi.unit_price_ngn * oi.quantity) * v_affiliate_rate / 100
                )::bigint
          from public.products p
          where oi.product_id = p.id
            and oi.order_id = p_order_id
            and oi.product_id = v_click.product_id
            and oi.commission_percent >= 4
            and p.category not in ('Cars & Trucks', 'Real Estate');

          update public.affiliate_clicks
            set converted_order_id = p_order_id
          where token = p_affiliate_click_token;
        end if;
      end if;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'discount_ngn', v_discount,
    'affiliate_earnings', v_earnings_count
  );
end;
$function$;

revoke all on function public.apply_order_incentives(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.apply_order_incentives(uuid,uuid,uuid) to service_role;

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
  v_fee_to_allocate numeric(14,2);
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
  -- A refunded payment must never return to the manual-review queue.
  if v_tx.status = 'refunded' then
    return false;
  end if;
  if v_tx.status = 'awaiting_verification' then
    return true;
  end if;

  v_fee_ngn := round(greatest(0,p_processing_fee_kobo)::numeric / 100, 2);

  -- A late successful Paystack charge must never resurrect a cancelled order
  -- or consume stock that has already been released. Record it for manual
  -- refund/reconciliation and acknowledge the provider event idempotently.
  if v_order.status in ('cancelled','refunded') then
    update public.payment_transactions
      set processing_fee_ngn = v_fee_ngn,
          status = 'awaiting_verification',
          verified_at = now()
    where id = v_tx.id;
    return true;
  end if;
  select least(v_fee_ngn, coalesce(sum(greatest(seller_net_ngn, 0)),0))
    into v_fee_to_allocate
  from public.order_items where order_id = v_order.id;

  with item_base as (
    select id, seller_net_ngn,
           sum(seller_net_ngn) over () as total_net,
           sum(seller_net_ngn) over (order by id rows unbounded preceding) as cumulative_net
    from public.order_items
    where order_id = v_order.id and seller_net_ngn > 0
  ), shares as (
    select id,
      (round(v_fee_to_allocate * cumulative_net / nullif(total_net,0), 2)
       - round(v_fee_to_allocate * (cumulative_net - seller_net_ngn) / nullif(total_net,0), 2))::numeric(14,2) as fee_share
    from item_base
  )
  update public.order_items oi
    set seller_processing_fee_ngn = shares.fee_share,
        seller_net_ngn = greatest(0, oi.seller_net_ngn - shares.fee_share)
  from shares where oi.id = shares.id;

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
    set status = 'void', amount_ngn = 0
  from public.order_items oi
  where ae.order_item_id = oi.id
    and ae.order_id = v_order.id
    and (oi.commission_amount_ngn - oi.buyer_discount_ngn - ae.amount_ngn) < 0;

  return true;
end;
$function$;

revoke all on function public.confirm_paystack_payment_with_fee(text,bigint,bigint) from public, anon, authenticated;
grant execute on function public.confirm_paystack_payment_with_fee(text,bigint,bigint) to service_role;

create or replace function public.refresh_affiliate_earnings_for_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_blocked boolean;
  v_void boolean;
  v_batch_ids uuid[];
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then return; end if;

  v_void := v_order.status in ('cancelled','refunded')
            or v_order.payment_status = 'refunded';

  select (
    exists (
      select 1 from public.refund_requests rr
      where rr.order_id = p_order_id
        and rr.status in ('submitted','under_review','approved')
    )
    or exists (
      select 1 from public.buyer_reports br
      where br.order_id = p_order_id
        and br.status in ('submitted','under_review','awaiting_seller')
    )
  ) into v_blocked;

  if v_void or v_blocked then
    select array_agg(distinct payout_request_id)
      into v_batch_ids
    from public.affiliate_earnings
    where order_id = p_order_id and payout_request_id is not null;

    if v_batch_ids is not null then
      update public.affiliate_payout_requests
        set status = 'rejected',
            admin_note = coalesce(
              admin_note,
              'Payout batch held because an associated order was cancelled, refunded or has an unresolved buyer report.'
            ),
            updated_at = now()
      where id = any(v_batch_ids)
        and status in ('pending','approved');

      update public.affiliate_earnings
        set status = case
              when order_id = p_order_id and v_void then 'void'
              when order_id = p_order_id then 'pending'
              else 'available'
            end,
            amount_ngn = case when order_id = p_order_id and v_void then 0 else amount_ngn end,
            available_at = case when order_id = p_order_id then null else available_at end,
            payout_request_id = null
      where payout_request_id = any(v_batch_ids)
        and status = 'requested';
    end if;

    update public.affiliate_earnings
      set status = case when v_void then 'void' else 'pending' end,
          amount_ngn = case when v_void then 0 else amount_ngn end,
          available_at = null,
          payout_request_id = null
    where order_id = p_order_id
      and status in ('available','pending','requested')
      and (payout_request_id is null or v_batch_ids is null);
  elsif v_order.payment_status = 'paid' and v_order.status = 'delivered' then
    update public.affiliate_earnings
      set status = 'available',
          available_at = coalesce(available_at, now())
    where order_id = p_order_id and status = 'pending';
  end if;
end;
$function$;

create or replace function public.handle_affiliate_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.refresh_affiliate_earnings_for_order(new.id);
  return new;
end;
$function$;

drop trigger if exists noble_affiliate_order_status on public.orders;
create trigger noble_affiliate_order_status
after update of status, payment_status on public.orders
for each row execute function public.handle_affiliate_order_status();

create or replace function public.handle_affiliate_refund_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.refresh_affiliate_earnings_for_order(new.order_id);
  return new;
end;
$function$;

drop trigger if exists noble_affiliate_refund_status on public.refund_requests;
create trigger noble_affiliate_refund_status
after insert or update of status on public.refund_requests
for each row execute function public.handle_affiliate_refund_status();

create or replace function public.request_affiliate_payout()
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_settings public.affiliate_settings%rowtype;
  v_available bigint;
  v_reserved bigint;
  v_request_amount bigint;
  v_request_id uuid;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  select * into v_settings from public.affiliate_settings where id = true;
  if not found or not v_settings.enabled then raise exception 'Affiliate payouts are currently unavailable.'; end if;
  if not exists (select 1 from public.affiliate_profiles where user_id = v_user and status = 'approved') then
    raise exception 'Your affiliate application must be approved before requesting a payout.';
  end if;
  select coalesce(sum(amount_ngn),0) into v_available
    from public.affiliate_earnings where affiliate_id = v_user and status = 'available';
  select coalesce(sum(amount_ngn),0) into v_reserved
    from public.affiliate_payout_requests
    where affiliate_id = v_user and status in ('pending','approved','processing');
  v_request_amount := v_available - v_reserved;
  if v_request_amount < v_settings.minimum_payout_ngn then
    raise exception 'Your available balance has not reached the minimum payout amount.';
  end if;
  insert into public.affiliate_payout_requests(affiliate_id,amount_ngn)
    values (v_user,v_request_amount) returning id into v_request_id;
  update public.affiliate_earnings
    set status = 'requested'
    where affiliate_id = v_user and status = 'available';
  return v_request_id;
end;
$function$;

revoke all on function public.request_affiliate_payout() from public, anon;
grant execute on function public.request_affiliate_payout() to authenticated;

-- Admins use the existing Noble admin identity table and is_noble_admin() guard.

create or replace function public.complete_affiliate_payout(
  p_request_id uuid,
  p_status text,
  p_reference text default null,
  p_note text default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.affiliate_payout_requests%rowtype;
begin
  if not (select public.is_noble_admin()) then
    raise exception 'Administrator access required.';
  end if;
  if p_status not in ('approved','processing','paid','rejected') then
    raise exception 'Invalid payout status.';
  end if;
  if p_status = 'paid' and nullif(pg_catalog.btrim(coalesce(p_reference,'')), '') is null then
    raise exception 'A payment reference is required before marking a payout paid.';
  end if;
  select * into v_request from public.affiliate_payout_requests
    where id = p_request_id for update;
  if not found then raise exception 'Payout request not found.'; end if;
  if v_request.status in ('paid','rejected') then
    raise exception 'This payout request has already been closed.';
  end if;
  update public.affiliate_payout_requests
    set status = p_status,
        payout_reference = coalesce(nullif(pg_catalog.btrim(p_reference),''), payout_reference),
        admin_note = coalesce(nullif(pg_catalog.btrim(p_note),''), admin_note),
        updated_at = now(),
        paid_at = case when p_status = 'paid' then now() else paid_at end
    where id = p_request_id;
  if p_status = 'paid' then
    update public.affiliate_earnings
      set status = 'paid', paid_at = now()
      where affiliate_id = v_request.affiliate_id and status = 'requested';
  elsif p_status = 'rejected' then
    update public.affiliate_earnings
      set status = 'available'
      where affiliate_id = v_request.affiliate_id and status = 'requested';
  end if;
  return true;
end;
$function$;

revoke all on function public.complete_affiliate_payout(uuid,text,text,text) from public, anon;
grant execute on function public.complete_affiliate_payout(uuid,text,text,text) to authenticated;

-- Seller acknowledgement of the processing-fee and settlement policy.
create table if not exists public.seller_fee_agreements (
  user_id uuid not null references auth.users(id) on delete cascade,
  terms_version text not null,
  accepted_at timestamptz not null default now(),
  primary key (user_id, terms_version)
);
alter table public.seller_fee_agreements enable row level security;
drop policy if exists "Sellers read their fee agreements" on public.seller_fee_agreements;
create policy "Sellers read their fee agreements"
  on public.seller_fee_agreements for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_noble_admin()));
drop policy if exists "Sellers can accept fee terms" on public.seller_fee_agreements;
-- Acceptance is recorded only through accept_seller_fee_terms(), which validates
-- the current version and the signed-in account. Browser clients are read-only.
revoke insert, update, delete on table public.seller_fee_agreements from anon, authenticated;
grant select on public.seller_fee_agreements to authenticated;
grant all on public.seller_fee_agreements to service_role;

create or replace function public.accept_seller_fee_terms(p_terms_version text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  if p_terms_version is distinct from '2026-12-04-v1' then raise exception 'The seller terms version is not valid.'; end if;
  if not exists (select 1 from public.profiles where id = v_user) then
    raise exception 'A Noble seller account is required.';
  end if;
  insert into public.seller_fee_agreements(user_id, terms_version)
    values (v_user, p_terms_version)
    on conflict (user_id, terms_version) do nothing;
  return true;
end;
$function$;
revoke all on function public.accept_seller_fee_terms(text) from public, anon;
grant execute on function public.accept_seller_fee_terms(text) to authenticated;

create or replace function public.require_seller_fee_terms_before_payout()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from public.seller_fee_agreements
    where user_id = new.seller_id and terms_version = '2026-12-04-v1'
  ) then
    raise exception 'Seller must accept the current Noble settlement terms before a payout can be recorded.';
  end if;
  return new;
end;
$function$;
drop trigger if exists noble_seller_fee_terms_before_payout on public.seller_payouts;
create trigger noble_seller_fee_terms_before_payout
before insert on public.seller_payouts
for each row execute function public.require_seller_fee_terms_before_payout();

-- Tie each requested earnings batch to its exact payout request to prevent cross-paying later earnings.
alter table public.affiliate_earnings
  add column if not exists payout_request_id uuid
  references public.affiliate_payout_requests(id) on delete set null;
create index if not exists affiliate_earnings_payout_request_idx
  on public.affiliate_earnings (payout_request_id);

create or replace function public.request_affiliate_payout()
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_profile public.affiliate_profiles%rowtype;
  v_settings public.affiliate_settings%rowtype;
  v_available bigint;
  v_reserved bigint;
  v_request_amount bigint;
  v_request_id uuid;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  select * into v_profile from public.affiliate_profiles
    where user_id = v_user for update;
  if not found or v_profile.status <> 'approved' then
    raise exception 'Your affiliate application must be approved before requesting a payout.';
  end if;
  select * into v_settings from public.affiliate_settings where id = true;
  if not found or not v_settings.enabled then raise exception 'Affiliate payouts are currently unavailable.'; end if;
  select coalesce(sum(amount_ngn),0) into v_available
    from public.affiliate_earnings where affiliate_id = v_user and status = 'available';
  select coalesce(sum(amount_ngn),0) into v_reserved
    from public.affiliate_payout_requests
    where affiliate_id = v_user and status in ('pending','approved','processing');
  v_request_amount := v_available - v_reserved;
  if v_request_amount < v_settings.minimum_payout_ngn then
    raise exception 'Your available balance has not reached the minimum payout amount.';
  end if;
  insert into public.affiliate_payout_requests(affiliate_id,amount_ngn)
    values (v_user,v_request_amount) returning id into v_request_id;
  update public.affiliate_earnings
    set status = 'requested', payout_request_id = v_request_id
    where affiliate_id = v_user and status = 'available';
  return v_request_id;
end;
$function$;

create or replace function public.complete_affiliate_payout(
  p_request_id uuid,
  p_status text,
  p_reference text default null,
  p_note text default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.affiliate_payout_requests%rowtype;
begin
  if not (select public.is_noble_admin()) then raise exception 'Administrator access required.'; end if;
  if p_status not in ('approved','processing','paid','rejected') then raise exception 'Invalid payout status.'; end if;
  if p_status = 'paid' and nullif(pg_catalog.btrim(coalesce(p_reference,'')), '') is null then
    raise exception 'A payment reference is required before marking a payout paid.';
  end if;
  select * into v_request from public.affiliate_payout_requests
    where id = p_request_id for update;
  if not found then raise exception 'Payout request not found.'; end if;
  if v_request.status in ('paid','rejected') then raise exception 'This payout request has already been closed.'; end if;
  update public.affiliate_payout_requests
    set status = p_status,
        payout_reference = coalesce(nullif(pg_catalog.btrim(p_reference),''), payout_reference),
        admin_note = coalesce(nullif(pg_catalog.btrim(p_note),''), admin_note),
        updated_at = now(),
        paid_at = case when p_status = 'paid' then now() else paid_at end
    where id = p_request_id;
  if p_status = 'paid' then
    update public.affiliate_earnings set status = 'paid', paid_at = now()
      where payout_request_id = p_request_id and status = 'requested';
  elsif p_status = 'rejected' then
    update public.affiliate_earnings set status = 'available', payout_request_id = null
      where payout_request_id = p_request_id and status = 'requested';
  end if;
  return true;
end;
$function$;

-- Generate affiliate codes on the server; never accept a code selected by the applicant.
create or replace function public.generate_affiliate_referral_code()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.referral_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  return new;
end;
$function$;
drop trigger if exists noble_generate_affiliate_code on public.affiliate_profiles;
create trigger noble_generate_affiliate_code
before insert on public.affiliate_profiles
for each row execute function public.generate_affiliate_referral_code();

-- If a refund/dispute hold appears before payment, release the payout batch and hold the affected earning.
create or replace function public.refresh_affiliate_earnings_for_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_blocked boolean;
  v_void boolean;
  v_batch_ids uuid[];
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then return; end if;

  v_void := v_order.status in ('cancelled','refunded')
            or v_order.payment_status = 'refunded';

  select (
    exists (
      select 1 from public.refund_requests rr
      where rr.order_id = p_order_id
        and rr.status in ('submitted','under_review','approved')
    )
    or exists (
      select 1 from public.buyer_reports br
      where br.order_id = p_order_id
        and br.status in ('submitted','under_review','awaiting_seller')
    )
  ) into v_blocked;

  if v_void or v_blocked then
    select array_agg(distinct payout_request_id)
      into v_batch_ids
    from public.affiliate_earnings
    where order_id = p_order_id and payout_request_id is not null;

    if v_batch_ids is not null then
      update public.affiliate_payout_requests
        set status = 'rejected',
            admin_note = coalesce(
              admin_note,
              'Payout batch held because an associated order was cancelled, refunded or has an unresolved buyer report.'
            ),
            updated_at = now()
      where id = any(v_batch_ids)
        and status in ('pending','approved');

      update public.affiliate_earnings
        set status = case
              when order_id = p_order_id and v_void then 'void'
              when order_id = p_order_id then 'pending'
              else 'available'
            end,
            amount_ngn = case when order_id = p_order_id and v_void then 0 else amount_ngn end,
            available_at = case when order_id = p_order_id then null else available_at end,
            payout_request_id = null
      where payout_request_id = any(v_batch_ids)
        and status = 'requested';
    end if;

    update public.affiliate_earnings
      set status = case when v_void then 'void' else 'pending' end,
          amount_ngn = case when v_void then 0 else amount_ngn end,
          available_at = null,
          payout_request_id = null
    where order_id = p_order_id
      and status in ('available','pending','requested')
      and (payout_request_id is null or v_batch_ids is null);
  elsif v_order.payment_status = 'paid' and v_order.status = 'delivered' then
    update public.affiliate_earnings
      set status = 'available',
          available_at = coalesce(available_at, now())
    where order_id = p_order_id and status = 'pending';
  end if;
end;
$function$;

create or replace function public.handle_affiliate_buyer_report_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.refresh_affiliate_earnings_for_order(new.order_id);
  return new;
end;
$function$;
drop trigger if exists noble_affiliate_buyer_report_status on public.buyer_reports;
create trigger noble_affiliate_buyer_report_status
after insert or update of status on public.buyer_reports
for each row execute function public.handle_affiliate_buyer_report_status();

create or replace function public.complete_affiliate_payout(
  p_request_id uuid,
  p_status text,
  p_reference text default null,
  p_note text default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.affiliate_payout_requests%rowtype;
  v_batch_total bigint;
begin
  if not (select public.is_noble_admin()) then raise exception 'Administrator access required.'; end if;
  if p_status not in ('approved','processing','paid','rejected') then raise exception 'Invalid payout status.'; end if;
  if p_status = 'paid' and nullif(pg_catalog.btrim(coalesce(p_reference,'')), '') is null then
    raise exception 'A payment reference is required before marking a payout paid.';
  end if;
  select * into v_request from public.affiliate_payout_requests
    where id = p_request_id for update;
  if not found then raise exception 'Payout request not found.'; end if;
  if v_request.status in ('paid','rejected') then raise exception 'This payout request has already been closed.'; end if;
  if p_status = 'paid' then
    select coalesce(sum(amount_ngn),0) into v_batch_total
      from public.affiliate_earnings
      where payout_request_id = p_request_id and status = 'requested';
    if v_batch_total <> v_request.amount_ngn or v_batch_total <= 0 then
      raise exception 'This payout batch has changed or is on hold. Review the affiliate earnings before marking it paid.';
    end if;
  end if;
  update public.affiliate_payout_requests
    set status = p_status,
        payout_reference = coalesce(nullif(pg_catalog.btrim(p_reference),''), payout_reference),
        admin_note = coalesce(nullif(pg_catalog.btrim(p_note),''), admin_note),
        updated_at = now(),
        paid_at = case when p_status = 'paid' then now() else paid_at end
    where id = p_request_id;
  if p_status = 'paid' then
    update public.affiliate_earnings set status = 'paid', paid_at = now()
      where payout_request_id = p_request_id and status = 'requested';
  elsif p_status = 'rejected' then
    update public.affiliate_earnings set status = 'available', payout_request_id = null
      where payout_request_id = p_request_id and status = 'requested';
  end if;
  return true;
end;
$function$;
revoke all on function public.complete_affiliate_payout(uuid,text,text,text) from public, anon;
grant execute on function public.complete_affiliate_payout(uuid,text,text,text) to authenticated;




revoke all on function public.refresh_affiliate_earnings_for_order(uuid) from public, anon, authenticated;
grant execute on function public.refresh_affiliate_earnings_for_order(uuid) to service_role;

revoke all on function public.require_seller_fee_terms_before_payout() from public, anon, authenticated;
grant execute on function public.require_seller_fee_terms_before_payout() to service_role;


revoke all on function public.handle_affiliate_order_status() from public, anon, authenticated;
revoke all on function public.handle_affiliate_refund_status() from public, anon, authenticated;
revoke all on function public.handle_affiliate_buyer_report_status() from public, anon, authenticated;

-- Enforce seller settlement acceptance at the database boundary as well as in
-- the Vendor Hub and checkout Edge Functions. This prevents direct API inserts
-- from bypassing the seller agreement requirement.
create or replace function public.require_seller_fee_terms_before_product_listing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1
    from public.seller_fee_agreements
    where user_id = new.seller_id
      and terms_version = '2026-12-04-v1'
  ) then
    raise exception 'Accept the current Noble seller settlement terms before submitting a product listing.';
  end if;
  return new;
end;
$function$;

revoke all on function public.require_seller_fee_terms_before_product_listing() from public, anon, authenticated;
grant execute on function public.require_seller_fee_terms_before_product_listing() to service_role;
drop trigger if exists noble_seller_fee_terms_before_product_listing on public.products;
create trigger noble_seller_fee_terms_before_product_listing
before insert on public.products
for each row execute function public.require_seller_fee_terms_before_product_listing();

 


-- Reserve product stock when an order is created, and return it if an unpaid order is cancelled.
create or replace function public.restore_unpaid_order_inventory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_item record;
begin
  if new.status = 'cancelled'
     and old.status is distinct from 'cancelled'
     and old.inventory_reserved
     and old.payment_status is distinct from 'paid' then
    for v_item in
      select oi.product_id, sum(oi.quantity)::integer as quantity
      from public.order_items oi
      where oi.order_id = new.id
      group by oi.product_id
      order by oi.product_id
    loop
      update public.products
      set stock = stock + v_item.quantity
      where id = v_item.product_id;
    end loop;

    update public.orders
    set inventory_reserved = false
    where id = new.id and inventory_reserved = true;

    -- A cancelled unpaid order must release the buyer's pending Paystack slot.
    update public.payment_transactions
    set status = 'failed'
    where order_id = new.id
      and provider = 'paystack'
      and status = 'pending';
  end if;
  return new;
end;
$function$;

revoke all on function public.restore_unpaid_order_inventory() from public, anon, authenticated;
grant execute on function public.restore_unpaid_order_inventory() to service_role;
drop trigger if exists noble_restore_unpaid_order_inventory on public.orders;
create trigger noble_restore_unpaid_order_inventory
after update of status on public.orders
for each row execute function public.restore_unpaid_order_inventory();

-- Keep kobo-level seller balances intact when preparing admin payout records.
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
revoke all on function public.admin_create_order_payouts(uuid) from public, anon;
grant execute on function public.admin_create_order_payouts(uuid) to authenticated;
 

-- Prevent seller payout approval or completion while a refund or buyer dispute is open.
create or replace function public.admin_update_seller_payout(
  p_payout_id uuid,
  p_status text,
  p_payout_reference text default null,
  p_admin_note text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_current_status text;
  v_order_id uuid;
  v_reference text;
  v_payment_status text;
  v_order_status text;
begin
  if not public.is_noble_admin() then
    raise exception 'Administrator access required';
  end if;

  if p_status not in ('pending','approved','processing','paid','rejected') then
    raise exception 'Invalid payout status';
  end if;

  -- Read the order ID first, then lock the order before locking the payout row.
  -- This uses the same lock order as refund decisions and avoids a refund/payout deadlock.
  select sp.order_id
    into v_order_id
  from public.seller_payouts sp
  where sp.id = p_payout_id;

  if not found then
    raise exception 'Seller payout not found';
  end if;

  select o.payment_status, o.status
    into v_payment_status, v_order_status
  from public.orders o
  where o.id = v_order_id
  for update;
  if not found then
    raise exception 'Payout order not found';
  end if;

  select sp.status, sp.order_id, sp.payout_reference
    into v_current_status, v_order_id, v_reference
  from public.seller_payouts sp
  where sp.id = p_payout_id
  for update;

  if not found then
    raise exception 'Seller payout not found';
  end if;

  if p_status <> v_current_status and not (
    (v_current_status = 'pending' and p_status in ('approved','rejected'))
    or (v_current_status = 'approved' and p_status in ('processing','rejected'))
    or (v_current_status = 'processing' and p_status in ('paid','rejected'))
  ) then
    raise exception 'Invalid payout status transition';
  end if;

  if p_status in ('approved','processing','paid') then
    if v_payment_status <> 'paid' or v_order_status <> 'delivered' then
      raise exception 'The order must be paid and delivered before seller payout approval or completion';
    end if;

    if exists (
      select 1 from public.refund_requests rr
      where rr.order_id = v_order_id
        and rr.status in ('submitted','under_review','approved')
    ) then
      raise exception 'Seller payout blocked by an open buyer refund request';
    end if;

    if exists (
      select 1 from public.buyer_reports br
      where br.order_id = v_order_id
        and br.status in ('submitted','under_review','awaiting_seller')
    ) then
      raise exception 'Seller payout blocked by an unresolved buyer report';
    end if;
  end if;

  if p_status = 'paid' then
    v_reference := coalesce(nullif(pg_catalog.btrim(p_payout_reference), ''), v_reference);
    if v_reference is null then
      raise exception 'A verified bank transfer reference is required before marking a payout as paid';
    end if;

    if v_payment_status <> 'paid' or v_order_status <> 'delivered' then
      raise exception 'The order must be paid and delivered before the seller payout can be completed';
    end if;

    if exists (
      select 1
      from public.shipment_feedback sf
      join public.order_shipments s on s.id = sf.shipment_id
      where s.order_id = v_order_id
        and sf.feedback_type = 'delivery_issue'
        and sf.status <> 'resolved'
    ) then
      raise exception 'An unresolved buyer delivery report blocks this payout';
    end if;

    if exists (
      select 1
      from public.order_items oi
      where oi.order_id = v_order_id
        and not exists (
          select 1 from public.order_shipments s
          where s.order_id = oi.order_id
            and s.seller_id = oi.seller_id
            and s.status = 'delivered'
        )
    ) then
      raise exception 'Every seller shipment must be marked delivered before this payout can be completed';
    end if;
  end if;

  update public.seller_payouts
  set status = p_status,
      payout_reference = coalesce(nullif(pg_catalog.btrim(p_payout_reference), ''), payout_reference),
      admin_note = coalesce(p_admin_note, admin_note),
      paid_at = case when p_status = 'paid' then coalesce(paid_at, pg_catalog.now()) else paid_at end
  where id = p_payout_id;
end;
$function$;
revoke all on function public.admin_update_seller_payout(uuid,text,text,text) from public, anon;
grant execute on function public.admin_update_seller_payout(uuid,text,text,text) to authenticated;

-- Serialize refund decisions against seller payout changes and keep order state consistent.
create or replace function public.admin_update_refund_request(
  p_request_id uuid,
  p_status text,
  p_admin_note text default null,
  p_refund_reference text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.refund_requests%rowtype;
  v_order public.orders%rowtype;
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

  select * into v_order
  from public.orders
  where id = v_request.order_id
  for update;
  if not found then
    raise exception 'Order not found';
  end if;

  if p_status = 'approved' and exists (
    select 1 from public.seller_payouts
    where order_id = v_request.order_id and status in ('processing','paid')
  ) then
    raise exception 'Approval is paused because a seller payout is processing or has already been paid. Review the payout before approving.';
  end if;

  if p_status in ('approved','refunded') and exists (
    select 1
    from public.affiliate_earnings ae
    join public.affiliate_payout_requests apr on apr.id = ae.payout_request_id
    where ae.order_id = v_request.order_id
      and apr.status in ('processing','paid')
  ) then
    raise exception 'Refund approval is paused because an affiliate payout for this order is processing or has already been paid. Reconcile that payout before continuing.';
  end if;

  if p_status = 'refunded' then
    if v_request.status <> 'approved' then
      raise exception 'Approve the refund request before marking it refunded';
    end if;
    if nullif(btrim(p_refund_reference),'') is null then
      raise exception 'Enter the successful refund or bank-transfer reference';
    end if;
    if v_order.payment_status <> 'paid' or v_order.status in ('cancelled','refunded') then
      raise exception 'Only a paid, non-refunded order can be marked refunded';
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
$function$;
revoke all on function public.admin_update_refund_request(uuid,text,text,text) from public, anon;
grant execute on function public.admin_update_refund_request(uuid,text,text,text) to authenticated;


-- Replace order creation so inventory is reserved atomically with the pending order.
CREATE OR REPLACE FUNCTION public.create_marketplace_order(p_buyer_id uuid, p_full_name text, p_phone text, p_address text, p_city text, p_state text, p_notes text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item jsonb;
  v_product public.products%rowtype;
  v_product_id uuid;
  v_quantity integer;
  v_order_id uuid;
  v_subtotal bigint := 0;
  v_line_total bigint;
  v_commission_percent numeric := 0;
  v_commission_amount bigint;
  v_item_count integer;
  v_distinct_count integer;
begin
  if p_buyer_id is null
     or nullif(pg_catalog.btrim(p_full_name), '') is null
     or nullif(pg_catalog.btrim(p_phone), '') is null
     or nullif(pg_catalog.btrim(p_address), '') is null
     or nullif(pg_catalog.btrim(p_city), '') is null
     or nullif(pg_catalog.btrim(p_state), '') is null then
    raise exception 'Please provide complete delivery information.';
  end if;

  if pg_catalog.jsonb_typeof(p_items) <> 'array'
     or pg_catalog.jsonb_array_length(p_items) < 1
     or pg_catalog.jsonb_array_length(p_items) > 20 then
    raise exception 'Your cart is empty or contains too many products.';
  end if;

  select count(*), count(distinct value->>'product_id')
    into v_item_count, v_distinct_count
  from pg_catalog.jsonb_array_elements(p_items);

  if v_item_count <> v_distinct_count then
    raise exception 'Your cart contains a duplicate product. Please refresh your cart.';
  end if;

  -- Validate and lock each active product before calculating the total.
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_items)
    order by value->>'product_id'
  loop
    begin
      v_product_id := (v_item->>'product_id')::uuid;
      v_quantity := (v_item->>'quantity')::integer;
    exception when others then
      raise exception 'Your cart contains an invalid product or quantity.';
    end;

    if v_quantity < 1 or v_quantity > 100 then
      raise exception 'A product quantity is invalid.';
    end if;

    select * into v_product
    from public.products
    where id = v_product_id and status = 'active'
    for update;

    if not found then
      raise exception 'A product in your cart is no longer available.';
    end if;

    if v_product.stock < v_quantity then
      raise exception 'Insufficient stock for: %', v_product.title;
    end if;

    v_subtotal := v_subtotal + (v_product.price_ngn * v_quantity);
  end loop;

  insert into public.orders (
    buyer_id, status, total_ngn, delivery_address,
    payment_status, delivery_full_name, delivery_phone,
    delivery_city, delivery_state, delivery_notes,
    subtotal_ngn, delivery_fee_ngn, inventory_reserved
  )
  values (
    p_buyer_id, 'pending', v_subtotal,
    pg_catalog.concat_ws(', ', pg_catalog.btrim(p_address), pg_catalog.btrim(p_city), pg_catalog.btrim(p_state)),
    'pending', pg_catalog.btrim(p_full_name), pg_catalog.btrim(p_phone),
    pg_catalog.btrim(p_city), pg_catalog.btrim(p_state),
    nullif(pg_catalog.btrim(coalesce(p_notes, '')), ''),
    v_subtotal, 0, true
  )
  returning id into v_order_id;

  -- Snapshot the server-verified price and seller for every order item.
  -- Stock was reserved atomically by decrementing it in this transaction.
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_items)
    order by value->>'product_id'
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;

    select * into v_product
    from public.products
    where id = v_product_id and status = 'active'
    for update;

    update public.products
      set stock = stock - v_quantity
      where id = v_product_id and stock >= v_quantity
      returning * into v_product;
    if not found then
      raise exception 'Insufficient stock for: %', v_product.title;
    end if;

    v_line_total := v_product.price_ngn * v_quantity;

    select coalesce(
      (select cr.commission_percent
       from public.commission_rates cr
       where cr.category = v_product.category),
      0
    ) into v_commission_percent;

    v_commission_amount := pg_catalog.round(v_line_total * v_commission_percent / 100)::bigint;

    insert into public.order_items (
      order_id, product_id, seller_id, quantity, unit_price_ngn,
      commission_percent, commission_amount_ngn, seller_net_ngn
    )
    values (
      v_order_id, v_product.id, v_product.seller_id, v_quantity,
      v_product.price_ngn, v_commission_percent, v_commission_amount,
      v_line_total - v_commission_amount
    );
  end loop;

  return pg_catalog.jsonb_build_object(
    'order_id', v_order_id,
    'status', 'pending',
    'payment_status', 'pending',
    'subtotal_ngn', v_subtotal,
    'delivery_fee_ngn', 0,
    'total_ngn', v_subtotal,
    'currency', 'NGN'
  );
end;
$function$;

revoke all on function public.create_marketplace_order(uuid,text,text,text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.create_marketplace_order(uuid,text,text,text,text,text,text,jsonb) to service_role;


-- Expire abandoned payment sessions as well as orders that never started payment.
-- This lets the inventory-restoration trigger release stock after the 24-hour hold.
create or replace function public.cancel_expired_unpaid_orders()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  update public.orders as o
  set status = 'cancelled',
      payment_status = case when o.payment_status = 'processing' then 'failed' else o.payment_status end,
      cancelled_at = now(),
      cancellation_reason = case
        when o.payment_status = 'processing'
          then 'Automatically cancelled after 24 hours without completed payment'
        else 'Automatically cancelled after 24 hours without payment'
      end,
      updated_at = now()
  where o.status = 'pending'
    and o.payment_status in ('pending','processing','failed')
    and o.auto_cancel_at is not null
    and o.auto_cancel_at <= now();

  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

revoke all on function public.cancel_expired_unpaid_orders() from public, anon, authenticated;
grant execute on function public.cancel_expired_unpaid_orders() to service_role;
