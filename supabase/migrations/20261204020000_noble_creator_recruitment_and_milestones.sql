-- NobleRewards expansion: verified creator tiers, creator-to-creator referrals,
-- capped recruitment rewards, first-order-only affiliate rewards and milestones.
-- Prepared for review only. This migration has NOT been applied to production.

alter table public.affiliate_settings
  add column if not exists creator_recruitment_enabled boolean not null default true,
  add column if not exists creator_recruitment_share_percent numeric(5,2) not null default 10
    check (creator_recruitment_share_percent between 0 and 25),
  add column if not exists creator_recruitment_window_days integer not null default 90
    check (creator_recruitment_window_days between 1 and 365),
  add column if not exists milestone_buyer_count integer not null default 200
    check (milestone_buyer_count between 1 and 100000),
  add column if not exists milestone_reward_ngn bigint not null default 20000
    check (milestone_reward_ngn >= 0),
  add column if not exists milestone_reward_usd numeric(12,2) not null default 25
    check (milestone_reward_usd >= 0),
  add column if not exists recruitment_reward_caps_ngn jsonb not null default
    '{"starter":1000,"bronze":2000,"silver":3000,"gold":5000,"platinum":8000,"diamond":12000,"elite":20000,"premium":30000,"ambassador":50000}'::jsonb;

alter table public.affiliate_profiles
  add column if not exists profile_url text,
  add column if not exists follower_count bigint not null default 0 check (follower_count >= 0),
  add column if not exists verified_follower_count bigint not null default 0 check (verified_follower_count >= 0),
  add column if not exists follower_tier text,
  add column if not exists invited_by_code text,
  add column if not exists invited_by uuid references public.affiliate_profiles(user_id) on delete set null,
  add column if not exists approved_at timestamptz;

alter table public.affiliate_earnings
  add column if not exists earning_type text not null default 'sales',
  add column if not exists buyer_id uuid references auth.users(id) on delete set null,
  add column if not exists recruited_creator_id uuid references public.affiliate_profiles(user_id) on delete set null,
  add column if not exists amount_usd numeric(12,2) not null default 0 check (amount_usd >= 0),
  add column if not exists currency text not null default 'NGN';

alter table public.affiliate_payout_requests
  add column if not exists amount_usd numeric(12,2) not null default 0 check (amount_usd >= 0),
  add column if not exists currency text not null default 'NGN';
alter table public.affiliate_payout_requests
  add column if not exists payout_details_snapshot jsonb;

alter table public.affiliate_earnings
  drop constraint if exists affiliate_earnings_order_item_id_key,
  drop constraint if exists affiliate_earnings_earning_type_check,
  add constraint affiliate_earnings_earning_type_check
    check (earning_type in ('sales','creator_recruitment','milestone')),
  drop constraint if exists affiliate_earnings_currency_check,
  add constraint affiliate_earnings_currency_check check (currency in ('NGN','USD'));

create unique index if not exists affiliate_earnings_item_type_uidx
  on public.affiliate_earnings(order_item_id, earning_type);
create index if not exists affiliate_earnings_buyer_type_idx
  on public.affiliate_earnings(affiliate_id, buyer_id, earning_type, status);
create index if not exists affiliate_earnings_recruited_creator_idx
  on public.affiliate_earnings(recruited_creator_id, earning_type, status);
create unique index if not exists affiliate_one_active_milestone_uidx
  on public.affiliate_earnings(affiliate_id)
  where earning_type = 'milestone' and status <> 'void';

alter table public.affiliate_payout_requests
  drop constraint if exists affiliate_payout_requests_amount_ngn_check,
  drop constraint if exists affiliate_payout_requests_currency_check,
  add constraint affiliate_payout_requests_currency_check
    check ((currency = 'NGN' and amount_ngn > 0 and amount_usd = 0)
        or (currency = 'USD' and amount_usd > 0 and amount_ngn = 0));

-- Affiliates securely save the bank account to receive each payout currency.
create table if not exists public.affiliate_payout_details (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.affiliate_profiles(user_id) on delete cascade,
  currency text not null check (currency in ('NGN','USD')),
  country text not null check (length(pg_catalog.btrim(country)) between 2 and 80),
  bank_name text not null check (length(pg_catalog.btrim(bank_name)) between 2 and 120),
  account_name text not null check (length(pg_catalog.btrim(account_name)) between 2 and 120),
  account_number text not null check (length(pg_catalog.btrim(account_number)) between 4 and 64),
  routing_code text,
  swift_bic text,
  updated_at timestamptz not null default now(),
  check (currency <> 'USD' or nullif(pg_catalog.btrim(routing_code),'') is not null or nullif(pg_catalog.btrim(swift_bic),'') is not null),
  check (swift_bic is null or length(pg_catalog.btrim(swift_bic)) in (8,11)),
  check (routing_code is null or length(pg_catalog.btrim(routing_code)) <= 64)
);

-- Exactly one saved payout destination per affiliate and payout currency.
-- The user_id-leading index also covers the affiliate_profiles foreign key.
create unique index if not exists affiliate_payout_details_user_currency_uidx
  on public.affiliate_payout_details (user_id, currency);

alter table public.affiliate_payout_details enable row level security;
drop policy if exists "Affiliates view own payout details" on public.affiliate_payout_details;
create policy "Affiliates view own payout details"
  on public.affiliate_payout_details for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_noble_admin()));
drop policy if exists "Approved affiliates add own payout details" on public.affiliate_payout_details;
create policy "Approved affiliates add own payout details"
  on public.affiliate_payout_details for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.affiliate_profiles ap
      where ap.user_id = (select auth.uid()) and ap.status = 'approved'
    )
  );
drop policy if exists "Approved affiliates update own payout details" on public.affiliate_payout_details;
create policy "Approved affiliates update own payout details"
  on public.affiliate_payout_details for update to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.affiliate_profiles ap
      where ap.user_id = (select auth.uid()) and ap.status = 'approved'
    )
    and not exists (
      select 1 from public.affiliate_payout_requests apr
      where apr.affiliate_id = (select auth.uid())
        and apr.currency = public.affiliate_payout_details.currency
        and apr.status in ('pending','approved','processing')
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.affiliate_profiles ap
      where ap.user_id = (select auth.uid()) and ap.status = 'approved'
    )
    and not exists (
      select 1 from public.affiliate_payout_requests apr
      where apr.affiliate_id = (select auth.uid())
        and apr.currency = public.affiliate_payout_details.currency
        and apr.status in ('pending','approved','processing')
    )
  );
revoke all on table public.affiliate_payout_details from public, anon, authenticated;
grant select, insert, update on table public.affiliate_payout_details to authenticated;
grant all on table public.affiliate_payout_details to service_role;

create or replace function public.noble_affiliate_tier(p_platform text, p_followers bigint)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_followers < case when lower(coalesce(p_platform,'')) = 'tiktok' then 3000 else 1000 end then null
    when p_followers < 10000 then 'starter'
    when p_followers < 30000 then 'bronze'
    when p_followers < 50000 then 'silver'
    when p_followers < 100000 then 'gold'
    when p_followers < 200000 then 'platinum'
    when p_followers < 500000 then 'diamond'
    when p_followers < 1000000 then 'elite'
    when p_followers < 5000000 then 'premium'
    else 'ambassador'
  end
$function$;

create or replace function public.noble_set_affiliate_inviter()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_inviter uuid;
begin
  if nullif(pg_catalog.btrim(coalesce(new.invited_by_code,'')), '') is not null then
    select user_id into v_inviter
      from public.affiliate_profiles
      where referral_code = upper(pg_catalog.btrim(new.invited_by_code))
        and status = 'approved';
    if v_inviter is null then
      raise exception 'The creator invitation code is invalid or inactive.';
    end if;
    if v_inviter = new.user_id then
      raise exception 'You cannot invite yourself.';
    end if;
    new.invited_by := v_inviter;
  else
    new.invited_by := null;
  end if;
  new.invited_by_code := null;
  return new;
end;
$function$;

drop trigger if exists noble_set_affiliate_inviter on public.affiliate_profiles;
create trigger noble_set_affiliate_inviter
before insert on public.affiliate_profiles
for each row execute function public.noble_set_affiliate_inviter();

create or replace function public.noble_verify_affiliate_tier()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.status = 'approved' then
    new.follower_tier := public.noble_affiliate_tier(new.social_platform, new.verified_follower_count);
    if new.follower_tier is null then
      raise exception 'The verified audience does not meet the minimum for this platform (YouTube, Instagram and Facebook: 1,000; TikTok: 3,000).';
    end if;
    new.approved_at := coalesce(new.approved_at, now());
  elsif new.status in ('rejected','suspended') then
    new.approved_at := null;
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_verify_affiliate_tier on public.affiliate_profiles;
create trigger noble_verify_affiliate_tier
before update of status, verified_follower_count, social_platform on public.affiliate_profiles
for each row execute function public.noble_verify_affiliate_tier();

create or replace function public.noble_prepare_affiliate_earning()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_buyer uuid;
begin
  if new.earning_type = 'sales' then
    select buyer_id into v_buyer from public.orders where id = new.order_id;
    new.buyer_id := coalesce(new.buyer_id, v_buyer);
    if v_buyer is not null and exists (
      select 1 from public.orders prior
      where prior.buyer_id = v_buyer
        and prior.id <> new.order_id
        and prior.payment_status = 'paid'
    ) then
      new.status := 'void';
      new.amount_ngn := 0;
      new.amount_usd := 0;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_prepare_affiliate_earning on public.affiliate_earnings;
create trigger noble_prepare_affiliate_earning
before insert on public.affiliate_earnings
for each row execute function public.noble_prepare_affiliate_earning();

create or replace function public.noble_limit_affiliate_to_first_buyer_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_buyer uuid;
begin
  if new.affiliate_id is not null and new.affiliate_commission_ngn > 0 then
    select buyer_id into v_buyer from public.orders where id = new.order_id;
    if exists (
      select 1 from public.orders prior
      where prior.buyer_id = v_buyer
        and prior.id <> new.order_id
        and prior.payment_status = 'paid'
    ) then
      new.affiliate_id := null;
      new.affiliate_commission_ngn := 0;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_limit_affiliate_to_first_buyer_order on public.order_items;
create trigger noble_limit_affiliate_to_first_buyer_order
before update of affiliate_id, affiliate_commission_ngn on public.order_items
for each row execute function public.noble_limit_affiliate_to_first_buyer_order();

create or replace function public.noble_refresh_creator_rewards(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_settings public.affiliate_settings%rowtype;
  v_blocked boolean;
  v_item record;
  v_creator record;
  v_cap bigint;
  v_already bigint;
  v_net_commission bigint;
  v_reward bigint;
  v_buyers bigint;
  v_anchor record;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then return; end if;

  select * into v_settings from public.affiliate_settings where id = true;
  if not found then return; end if;

  select (
    exists (select 1 from public.refund_requests rr where rr.order_id = p_order_id
      and rr.status in ('submitted','under_review','approved'))
    or exists (select 1 from public.buyer_reports br where br.order_id = p_order_id
      and br.status in ('submitted','under_review','awaiting_seller'))
  ) into v_blocked;

  if v_order.status in ('cancelled','refunded') or v_order.payment_status = 'refunded' then
    update public.affiliate_earnings
      set status = 'void', amount_ngn = 0, amount_usd = 0
      where order_id = p_order_id and earning_type in ('creator_recruitment','milestone')
        and status <> 'paid';
    return;
  end if;

  if v_order.payment_status <> 'paid' or v_order.status <> 'delivered' or v_blocked then
    return;
  end if;

  update public.affiliate_earnings
    set status = 'available', available_at = coalesce(available_at, now())
    where order_id = p_order_id and earning_type = 'sales' and status = 'pending';

  if v_settings.creator_recruitment_enabled then
    for v_item in
      select oi.id, oi.product_id, oi.affiliate_id, oi.unit_price_ngn, oi.quantity,
             oi.commission_amount_ngn, oi.buyer_discount_ngn,
             oi.affiliate_commission_ngn
      from public.order_items oi
      join public.products p on p.id = oi.product_id
      where oi.order_id = p_order_id
        and oi.affiliate_id is not null
        and oi.commission_percent >= 4
        and p.category not in ('Cars & Trucks','Real Estate')
    loop
      select ap.user_id, ap.invited_by, ap.approved_at, ap.follower_tier
        into v_creator
        from public.affiliate_profiles ap
        where ap.user_id = v_item.affiliate_id
          and ap.status = 'approved'
          and ap.invited_by is not null
          and ap.approved_at is not null
          and exists (select 1 from public.affiliate_profiles parent where parent.user_id = ap.invited_by and parent.status = 'approved')
          and v_order.paid_at >= ap.approved_at
          and v_order.paid_at <= ap.approved_at + make_interval(days => v_settings.creator_recruitment_window_days)
        for update of ap;
      if not found then continue; end if;

      v_cap := coalesce((v_settings.recruitment_reward_caps_ngn ->> v_creator.follower_tier)::bigint, 0);
      select coalesce(sum(ae.amount_ngn),0) into v_already
        from public.affiliate_earnings ae
        where ae.earning_type = 'creator_recruitment'
          and ae.recruited_creator_id = v_creator.user_id
          and ae.status <> 'void';

      v_net_commission := greatest(0,
        v_item.commission_amount_ngn - v_item.buyer_discount_ngn
        - v_item.affiliate_commission_ngn);
      v_reward := least(
        floor(v_net_commission * v_settings.creator_recruitment_share_percent / 100)::bigint,
        greatest(0, v_cap - v_already)
      );

      if v_reward > 0 then
        insert into public.affiliate_earnings(
          affiliate_id, order_id, order_item_id, product_id, sale_amount_ngn,
          commission_percent, amount_ngn, amount_usd, currency, status,
          available_at, earning_type, buyer_id, recruited_creator_id
        )
        values (
          v_creator.invited_by, p_order_id, v_item.id, v_item.product_id,
          v_item.unit_price_ngn * v_item.quantity,
          v_settings.creator_recruitment_share_percent, v_reward, 0, 'NGN',
          'available', now(), 'creator_recruitment', v_order.buyer_id, v_creator.user_id
        )
        on conflict (order_item_id, earning_type) do nothing;
      end if;
    end loop;
  end if;

  for v_creator in
    select distinct ae.affiliate_id, ap.country
    from public.affiliate_earnings ae
    join public.affiliate_profiles ap on ap.user_id = ae.affiliate_id
    where ae.order_id = p_order_id and ae.earning_type = 'sales'
      and ae.status = 'available'
  loop
    select count(distinct ae.buyer_id) into v_buyers
      from public.affiliate_earnings ae
      where ae.affiliate_id = v_creator.affiliate_id
        and ae.earning_type = 'sales'
        and ae.status in ('available','requested','paid')
        and ae.buyer_id is not null;
    if v_buyers >= v_settings.milestone_buyer_count and not exists (
      select 1 from public.affiliate_earnings ae
      where ae.affiliate_id = v_creator.affiliate_id and ae.earning_type = 'milestone' and ae.status <> 'void'
    ) then
      select oi.id, oi.product_id into v_anchor
        from public.order_items oi
        join public.affiliate_earnings ae on ae.order_item_id = oi.id
        where ae.order_id = p_order_id and ae.affiliate_id = v_creator.affiliate_id
          and ae.earning_type = 'sales'
        limit 1;
      if found then
        if lower(coalesce(v_creator.country,'')) = 'nigeria' then
          insert into public.affiliate_earnings(
            affiliate_id, order_id, order_item_id, product_id, sale_amount_ngn,
            commission_percent, amount_ngn, amount_usd, currency, status,
            available_at, earning_type, buyer_id
          ) values (
            v_creator.affiliate_id, p_order_id, v_anchor.id, v_anchor.product_id, 0,
            0, v_settings.milestone_reward_ngn, 0, 'NGN', 'available', now(),
            'milestone', v_order.buyer_id
          ) on conflict do nothing;
        else
          insert into public.affiliate_earnings(
            affiliate_id, order_id, order_item_id, product_id, sale_amount_ngn,
            commission_percent, amount_ngn, amount_usd, currency, status,
            available_at, earning_type, buyer_id
          ) values (
            v_creator.affiliate_id, p_order_id, v_anchor.id, v_anchor.product_id, 0,
            0, 0, v_settings.milestone_reward_usd, 'USD', 'available', now(),
            'milestone', v_order.buyer_id
          ) on conflict do nothing;
        end if;
      end if;
    end if;
  end loop;
end;
$function$;

revoke all on function public.noble_refresh_creator_rewards(uuid) from public, anon, authenticated;
grant execute on function public.noble_refresh_creator_rewards(uuid) to service_role;

create or replace function public.noble_handle_creator_reward_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.noble_refresh_creator_rewards(new.id);
  return new;
end;
$function$;
drop trigger if exists noble_creator_reward_order_status on public.orders;
create trigger noble_creator_reward_order_status
after update of status, payment_status on public.orders
for each row execute function public.noble_handle_creator_reward_order();

create or replace function public.noble_handle_creator_reward_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.noble_refresh_creator_rewards(new.order_id);
  return new;
end;
$function$;
drop trigger if exists noble_creator_reward_refund_status on public.refund_requests;
create trigger noble_creator_reward_refund_status
after insert or update of status on public.refund_requests
for each row execute function public.noble_handle_creator_reward_report();
drop trigger if exists noble_creator_reward_buyer_report_status on public.buyer_reports;
create trigger noble_creator_reward_buyer_report_status
after insert or update of status on public.buyer_reports
for each row execute function public.noble_handle_creator_reward_report();

-- Currency-aware payout request. Existing no-argument RPC remains for backward compatibility.
create or replace function public.request_affiliate_payout(p_currency text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_profile public.affiliate_profiles%rowtype;
  v_settings public.affiliate_settings%rowtype;
  v_payout_details public.affiliate_payout_details%rowtype;
  v_currency text := upper(coalesce(p_currency,'NGN'));
  v_available_ngn bigint := 0;
  v_available_usd numeric(12,2) := 0;
  v_request_id uuid;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  if v_currency not in ('NGN','USD') then
    raise exception 'Unsupported payout currency.';
  end if;

  select * into v_profile
    from public.affiliate_profiles
    where user_id = v_user
    for update;
  if not found or v_profile.status <> 'approved' then
    raise exception 'Your affiliate application must be approved before requesting a payout.';
  end if;
  select * into v_payout_details
    from public.affiliate_payout_details
    where user_id = v_user and currency = v_currency
    for update;
  if not found then
    raise exception 'Save your bank payout details for this currency before requesting a payout.';
  end if;

  select * into v_settings from public.affiliate_settings where id = true;
  if not found or not v_settings.enabled then
    raise exception 'Affiliate payouts are currently unavailable.';
  end if;

  -- Reserved earnings already have status=requested, so only available rows are summed.
  if v_currency = 'USD' then
    select coalesce(sum(amount_usd),0) into v_available_usd
      from public.affiliate_earnings
      where affiliate_id = v_user and currency = 'USD' and status = 'available';
    if v_available_usd < 25 then
      raise exception 'USD available balance has not reached $25.';
    end if;
    insert into public.affiliate_payout_requests(affiliate_id,amount_ngn,amount_usd,currency,payout_details_snapshot)
      values (v_user,0,v_available_usd,'USD',pg_catalog.to_jsonb(v_payout_details))
      returning id into v_request_id;
  else
    select coalesce(sum(amount_ngn),0) into v_available_ngn
      from public.affiliate_earnings
      where affiliate_id = v_user and currency = 'NGN' and status = 'available';
    if v_available_ngn < v_settings.minimum_payout_ngn then
      raise exception 'Your available balance has not reached the minimum payout amount.';
    end if;
    insert into public.affiliate_payout_requests(affiliate_id,amount_ngn,amount_usd,currency,payout_details_snapshot)
      values (v_user,v_available_ngn,0,'NGN',pg_catalog.to_jsonb(v_payout_details))
      returning id into v_request_id;
  end if;

  update public.affiliate_earnings
    set status = 'requested', payout_request_id = v_request_id
    where affiliate_id = v_user
      and currency = v_currency
      and status = 'available';

  return v_request_id;
end;
$function$;
revoke all on function public.request_affiliate_payout(text) from public, anon;
grant execute on function public.request_affiliate_payout(text) to authenticated;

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
  v_batch_ngn bigint;
  v_batch_usd numeric(12,2);
begin
  if not (select public.is_noble_admin()) then raise exception 'Administrator access required.'; end if;
  if p_status not in ('approved','processing','paid','rejected') then raise exception 'Invalid payout status.'; end if;
  if p_status = 'paid' and nullif(pg_catalog.btrim(coalesce(p_reference,'')), '') is null then
    raise exception 'A payment reference is required before marking a payout paid.';
  end if;
  select * into v_request from public.affiliate_payout_requests where id = p_request_id for update;
  if not found then raise exception 'Payout request not found.'; end if;
  if v_request.status in ('paid','rejected') then raise exception 'This payout request has already been closed.'; end if;
  if p_status in ('approved','processing','paid') and (
    v_request.payout_details_snapshot is null
    or v_request.payout_details_snapshot->>'currency' is distinct from v_request.currency
  ) then
    raise exception 'This payout request has no valid saved payout account snapshot.';
  end if;
  if p_status in ('approved','processing','paid') and not exists (
    select 1 from public.affiliate_payout_details apd
    where apd.user_id = v_request.affiliate_id and apd.currency = v_request.currency
  ) then
    raise exception 'The affiliate has not saved payout details for this currency.';
  end if;

  if p_status in ('approved','processing','paid') then
    select coalesce(sum(amount_ngn),0), coalesce(sum(amount_usd),0)
      into v_batch_ngn, v_batch_usd
      from public.affiliate_earnings
      where payout_request_id = p_request_id and status = 'requested';
    if (v_request.currency = 'NGN' and (v_batch_ngn <> v_request.amount_ngn or v_batch_ngn <= 0))
       or (v_request.currency = 'USD' and (v_batch_usd <> v_request.amount_usd or v_batch_usd <= 0)) then
      raise exception 'This payout batch has changed or is on hold. Review the affiliate earnings before approving or paying it.';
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
    update public.affiliate_earnings
      set status = case when status = 'requested' then 'available' else status end,
          payout_request_id = null
      where payout_request_id = p_request_id
        and status in ('requested','pending','available','void');
  end if;
  return true;
end;
$function$;
revoke all on function public.complete_affiliate_payout(uuid,text,text,text) from public, anon;
grant execute on function public.complete_affiliate_payout(uuid,text,text,text) to authenticated;


revoke all on function public.noble_set_affiliate_inviter() from public, anon, authenticated;
revoke all on function public.noble_prepare_affiliate_earning() from public, anon, authenticated;
revoke all on function public.noble_limit_affiliate_to_first_buyer_order() from public, anon, authenticated;
revoke all on function public.noble_handle_creator_reward_order() from public, anon, authenticated;
revoke all on function public.noble_handle_creator_reward_report() from public, anon, authenticated;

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
            amount_usd = case when order_id = p_order_id and v_void then 0 else amount_usd end,
            available_at = case when order_id = p_order_id then null else available_at end,
            payout_request_id = case
              when exists (
                select 1 from public.affiliate_payout_requests apr
                where apr.id = public.affiliate_earnings.payout_request_id
                  and apr.status = 'processing'
              ) then public.affiliate_earnings.payout_request_id
              else null
            end
      where payout_request_id = any(v_batch_ids)
        and status = 'requested';
    end if;

    update public.affiliate_earnings
      set status = case when v_void then 'void' else 'pending' end,
          amount_ngn = case when v_void then 0 else amount_ngn end,
          amount_usd = case when v_void then 0 else amount_usd end,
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
create or replace function public.noble_enforce_first_paid_order_affiliate()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.payment_status = 'paid'
     and old.payment_status is distinct from 'paid' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(new.buyer_id::text, 0)
    );
    if exists (
      select 1 from public.orders prior
      where prior.buyer_id = new.buyer_id
        and prior.id <> new.id
        and prior.payment_status = 'paid'
    ) then
      update public.affiliate_earnings
        set status = 'void', amount_ngn = 0, amount_usd = 0
      where order_id = new.id
        and earning_type = 'sales'
        and status <> 'paid';

      update public.order_items
        set affiliate_id = null, affiliate_commission_ngn = 0
      where order_id = new.id;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_enforce_first_paid_order_affiliate on public.orders;
create trigger noble_enforce_first_paid_order_affiliate
before update of payment_status on public.orders
for each row execute function public.noble_enforce_first_paid_order_affiliate();

revoke all on function public.noble_enforce_first_paid_order_affiliate() from public, anon, authenticated;
grant execute on function public.noble_enforce_first_paid_order_affiliate() to service_role;


revoke all on function public.refresh_affiliate_earnings_for_order(uuid) from public, anon, authenticated;
grant execute on function public.refresh_affiliate_earnings_for_order(uuid) to service_role;


-- Preserve compatibility with the earlier NGN-only payout button/API.
create or replace function public.request_affiliate_payout()
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select public.request_affiliate_payout('NGN');
$function$;
revoke all on function public.request_affiliate_payout() from public, anon;
grant execute on function public.request_affiliate_payout() to authenticated;
alter table public.affiliate_payout_details enable row level security;
drop policy if exists "Affiliates view own payout details" on public.affiliate_payout_details;
create policy "Affiliates view own payout details"
  on public.affiliate_payout_details for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_noble_admin()));
drop policy if exists "Approved affiliates add own payout details" on public.affiliate_payout_details;
create policy "Approved affiliates add own payout details"
  on public.affiliate_payout_details for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.affiliate_profiles ap
      where ap.user_id = (select auth.uid()) and ap.status = 'approved'
    )
  );
drop policy if exists "Approved affiliates update own payout details" on public.affiliate_payout_details;
create policy "Approved affiliates update own payout details"
  on public.affiliate_payout_details for update to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.affiliate_profiles ap
      where ap.user_id = (select auth.uid()) and ap.status = 'approved'
    )
    and not exists (
      select 1 from public.affiliate_payout_requests apr
      where apr.affiliate_id = (select auth.uid())
        and apr.currency = public.affiliate_payout_details.currency
        and apr.status in ('pending','approved','processing')
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.affiliate_profiles ap
      where ap.user_id = (select auth.uid()) and ap.status = 'approved'
    )
    and not exists (
      select 1 from public.affiliate_payout_requests apr
      where apr.affiliate_id = (select auth.uid())
        and apr.currency = public.affiliate_payout_details.currency
        and apr.status in ('pending','approved','processing')
    )
  );
revoke all on table public.affiliate_payout_details from public, anon;
grant select, insert, update on table public.affiliate_payout_details to authenticated;
grant all on table public.affiliate_payout_details to service_role;

create or replace function public.noble_affiliate_tier(p_platform text, p_followers bigint)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_followers < case when lower(coalesce(p_platform,'')) = 'tiktok' then 3000 else 1000 end then null
    when p_followers < 10000 then 'starter'
    when p_followers < 30000 then 'bronze'
    when p_followers < 50000 then 'silver'
    when p_followers < 100000 then 'gold'
    when p_followers < 200000 then 'platinum'
    when p_followers < 500000 then 'diamond'
    when p_followers < 1000000 then 'elite'
    when p_followers < 5000000 then 'premium'
    else 'ambassador'
  end
$function$;

create or replace function public.noble_set_affiliate_inviter()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_inviter uuid;
begin
  if nullif(pg_catalog.btrim(coalesce(new.invited_by_code,'')), '') is not null then
    select user_id into v_inviter
      from public.affiliate_profiles
      where referral_code = upper(pg_catalog.btrim(new.invited_by_code))
        and status = 'approved';
    if v_inviter is null then
      raise exception 'The creator invitation code is invalid or inactive.';
    end if;
    if v_inviter = new.user_id then
      raise exception 'You cannot invite yourself.';
    end if;
    new.invited_by := v_inviter;
  else
    new.invited_by := null;
  end if;
  new.invited_by_code := null;
  return new;
end;
$function$;

drop trigger if exists noble_set_affiliate_inviter on public.affiliate_profiles;
create trigger noble_set_affiliate_inviter
before insert on public.affiliate_profiles
for each row execute function public.noble_set_affiliate_inviter();

create or replace function public.noble_verify_affiliate_tier()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.status = 'approved' then
    new.follower_tier := public.noble_affiliate_tier(new.social_platform, new.verified_follower_count);
    if new.follower_tier is null then
      raise exception 'The verified audience does not meet the minimum for this platform (YouTube, Instagram and Facebook: 1,000; TikTok: 3,000).';
    end if;
    new.approved_at := coalesce(new.approved_at, now());
  elsif new.status in ('rejected','suspended') then
    new.approved_at := null;
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_verify_affiliate_tier on public.affiliate_profiles;
create trigger noble_verify_affiliate_tier
before update of status, verified_follower_count, social_platform on public.affiliate_profiles
for each row execute function public.noble_verify_affiliate_tier();

create or replace function public.noble_prepare_affiliate_earning()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_buyer uuid;
begin
  if new.earning_type = 'sales' then
    select buyer_id into v_buyer from public.orders where id = new.order_id;
    new.buyer_id := coalesce(new.buyer_id, v_buyer);
    if v_buyer is not null and exists (
      select 1 from public.orders prior
      where prior.buyer_id = v_buyer
        and prior.id <> new.order_id
        and prior.payment_status = 'paid'
    ) then
      new.status := 'void';
      new.amount_ngn := 0;
      new.amount_usd := 0;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_prepare_affiliate_earning on public.affiliate_earnings;
create trigger noble_prepare_affiliate_earning
before insert on public.affiliate_earnings
for each row execute function public.noble_prepare_affiliate_earning();

create or replace function public.noble_limit_affiliate_to_first_buyer_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_buyer uuid;
begin
  if new.affiliate_id is not null and new.affiliate_commission_ngn > 0 then
    select buyer_id into v_buyer from public.orders where id = new.order_id;
    if exists (
      select 1 from public.orders prior
      where prior.buyer_id = v_buyer
        and prior.id <> new.order_id
        and prior.payment_status = 'paid'
    ) then
      new.affiliate_id := null;
      new.affiliate_commission_ngn := 0;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_limit_affiliate_to_first_buyer_order on public.order_items;
create trigger noble_limit_affiliate_to_first_buyer_order
before update of affiliate_id, affiliate_commission_ngn on public.order_items
for each row execute function public.noble_limit_affiliate_to_first_buyer_order();

create or replace function public.noble_refresh_creator_rewards(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_settings public.affiliate_settings%rowtype;
  v_blocked boolean;
  v_item record;
  v_creator record;
  v_cap bigint;
  v_already bigint;
  v_net_commission bigint;
  v_reward bigint;
  v_buyers bigint;
  v_anchor record;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then return; end if;

  select * into v_settings from public.affiliate_settings where id = true;
  if not found then return; end if;

  select (
    exists (select 1 from public.refund_requests rr where rr.order_id = p_order_id
      and rr.status in ('submitted','under_review','approved'))
    or exists (select 1 from public.buyer_reports br where br.order_id = p_order_id
      and br.status in ('submitted','under_review','awaiting_seller'))
  ) into v_blocked;

  if v_order.status in ('cancelled','refunded') or v_order.payment_status = 'refunded' then
    update public.affiliate_earnings
      set status = 'void', amount_ngn = 0, amount_usd = 0
      where order_id = p_order_id and earning_type in ('creator_recruitment','milestone')
        and status <> 'paid';
    return;
  end if;

  if v_order.payment_status <> 'paid' or v_order.status <> 'delivered' or v_blocked then
    return;
  end if;

  update public.affiliate_earnings
    set status = 'available', available_at = coalesce(available_at, now())
    where order_id = p_order_id and earning_type = 'sales' and status = 'pending';

  if v_settings.creator_recruitment_enabled then
    for v_item in
      select oi.id, oi.product_id, oi.affiliate_id, oi.unit_price_ngn, oi.quantity,
             oi.commission_amount_ngn, oi.buyer_discount_ngn,
             oi.affiliate_commission_ngn
      from public.order_items oi
      join public.products p on p.id = oi.product_id
      where oi.order_id = p_order_id
        and oi.affiliate_id is not null
        and oi.commission_percent >= 4
        and p.category not in ('Cars & Trucks','Real Estate')
    loop
      select ap.user_id, ap.invited_by, ap.approved_at, ap.follower_tier
        into v_creator
        from public.affiliate_profiles ap
        where ap.user_id = v_item.affiliate_id
          and ap.status = 'approved'
          and ap.invited_by is not null
          and ap.approved_at is not null
          and exists (select 1 from public.affiliate_profiles parent where parent.user_id = ap.invited_by and parent.status = 'approved')
          and v_order.paid_at >= ap.approved_at
          and v_order.paid_at <= ap.approved_at + make_interval(days => v_settings.creator_recruitment_window_days)
        for update of ap;
      if not found then continue; end if;

      v_cap := coalesce((v_settings.recruitment_reward_caps_ngn ->> v_creator.follower_tier)::bigint, 0);
      select coalesce(sum(ae.amount_ngn),0) into v_already
        from public.affiliate_earnings ae
        where ae.earning_type = 'creator_recruitment'
          and ae.recruited_creator_id = v_creator.user_id
          and ae.status <> 'void';

      v_net_commission := greatest(0,
        v_item.commission_amount_ngn - v_item.buyer_discount_ngn
        - v_item.affiliate_commission_ngn);
      v_reward := least(
        floor(v_net_commission * v_settings.creator_recruitment_share_percent / 100)::bigint,
        greatest(0, v_cap - v_already)
      );

      if v_reward > 0 then
        insert into public.affiliate_earnings(
          affiliate_id, order_id, order_item_id, product_id, sale_amount_ngn,
          commission_percent, amount_ngn, amount_usd, currency, status,
          available_at, earning_type, buyer_id, recruited_creator_id
        )
        values (
          v_creator.invited_by, p_order_id, v_item.id, v_item.product_id,
          v_item.unit_price_ngn * v_item.quantity,
          v_settings.creator_recruitment_share_percent, v_reward, 0, 'NGN',
          'available', now(), 'creator_recruitment', v_order.buyer_id, v_creator.user_id
        )
        on conflict (order_item_id, earning_type) do nothing;
      end if;
    end loop;
  end if;

  for v_creator in
    select distinct ae.affiliate_id, ap.country
    from public.affiliate_earnings ae
    join public.affiliate_profiles ap on ap.user_id = ae.affiliate_id
    where ae.order_id = p_order_id and ae.earning_type = 'sales'
      and ae.status = 'available'
  loop
    select count(distinct ae.buyer_id) into v_buyers
      from public.affiliate_earnings ae
      where ae.affiliate_id = v_creator.affiliate_id
        and ae.earning_type = 'sales'
        and ae.status in ('available','requested','paid')
        and ae.buyer_id is not null;
    if v_buyers >= v_settings.milestone_buyer_count and not exists (
      select 1 from public.affiliate_earnings ae
      where ae.affiliate_id = v_creator.affiliate_id and ae.earning_type = 'milestone' and ae.status <> 'void'
    ) then
      select oi.id, oi.product_id into v_anchor
        from public.order_items oi
        join public.affiliate_earnings ae on ae.order_item_id = oi.id
        where ae.order_id = p_order_id and ae.affiliate_id = v_creator.affiliate_id
          and ae.earning_type = 'sales'
        limit 1;
      if found then
        if lower(coalesce(v_creator.country,'')) = 'nigeria' then
          insert into public.affiliate_earnings(
            affiliate_id, order_id, order_item_id, product_id, sale_amount_ngn,
            commission_percent, amount_ngn, amount_usd, currency, status,
            available_at, earning_type, buyer_id
          ) values (
            v_creator.affiliate_id, p_order_id, v_anchor.id, v_anchor.product_id, 0,
            0, v_settings.milestone_reward_ngn, 0, 'NGN', 'available', now(),
            'milestone', v_order.buyer_id
          ) on conflict do nothing;
        else
          insert into public.affiliate_earnings(
            affiliate_id, order_id, order_item_id, product_id, sale_amount_ngn,
            commission_percent, amount_ngn, amount_usd, currency, status,
            available_at, earning_type, buyer_id
          ) values (
            v_creator.affiliate_id, p_order_id, v_anchor.id, v_anchor.product_id, 0,
            0, 0, v_settings.milestone_reward_usd, 'USD', 'available', now(),
            'milestone', v_order.buyer_id
          ) on conflict do nothing;
        end if;
      end if;
    end if;
  end loop;
end;
$function$;

revoke all on function public.noble_refresh_creator_rewards(uuid) from public, anon, authenticated;
grant execute on function public.noble_refresh_creator_rewards(uuid) to service_role;

create or replace function public.noble_handle_creator_reward_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.noble_refresh_creator_rewards(new.id);
  return new;
end;
$function$;
drop trigger if exists noble_creator_reward_order_status on public.orders;
create trigger noble_creator_reward_order_status
after update of status, payment_status on public.orders
for each row execute function public.noble_handle_creator_reward_order();

create or replace function public.noble_handle_creator_reward_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.noble_refresh_creator_rewards(new.order_id);
  return new;
end;
$function$;
drop trigger if exists noble_creator_reward_refund_status on public.refund_requests;
create trigger noble_creator_reward_refund_status
after insert or update of status on public.refund_requests
for each row execute function public.noble_handle_creator_reward_report();
drop trigger if exists noble_creator_reward_buyer_report_status on public.buyer_reports;
create trigger noble_creator_reward_buyer_report_status
after insert or update of status on public.buyer_reports
for each row execute function public.noble_handle_creator_reward_report();

-- Currency-aware payout request. Existing no-argument RPC remains for backward compatibility.
create or replace function public.request_affiliate_payout(p_currency text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_profile public.affiliate_profiles%rowtype;
  v_settings public.affiliate_settings%rowtype;
  v_payout_details public.affiliate_payout_details%rowtype;
  v_currency text := upper(coalesce(p_currency,'NGN'));
  v_available_ngn bigint := 0;
  v_available_usd numeric(12,2) := 0;
  v_request_id uuid;
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
  if v_currency not in ('NGN','USD') then
    raise exception 'Unsupported payout currency.';
  end if;

  select * into v_profile
    from public.affiliate_profiles
    where user_id = v_user
    for update;
  if not found or v_profile.status <> 'approved' then
    raise exception 'Your affiliate application must be approved before requesting a payout.';
  end if;
  select * into v_payout_details
    from public.affiliate_payout_details
    where user_id = v_user and currency = v_currency
    for update;
  if not found then
    raise exception 'Save your bank payout details for this currency before requesting a payout.';
  end if;

  select * into v_settings from public.affiliate_settings where id = true;
  if not found or not v_settings.enabled then
    raise exception 'Affiliate payouts are currently unavailable.';
  end if;

  -- Reserved earnings already have status=requested, so only available rows are summed.
  if v_currency = 'USD' then
    select coalesce(sum(amount_usd),0) into v_available_usd
      from public.affiliate_earnings
      where affiliate_id = v_user and currency = 'USD' and status = 'available';
    if v_available_usd < 25 then
      raise exception 'USD available balance has not reached $25.';
    end if;
    insert into public.affiliate_payout_requests(affiliate_id,amount_ngn,amount_usd,currency,payout_details_snapshot)
      values (v_user,0,v_available_usd,'USD',pg_catalog.to_jsonb(v_payout_details))
      returning id into v_request_id;
  else
    select coalesce(sum(amount_ngn),0) into v_available_ngn
      from public.affiliate_earnings
      where affiliate_id = v_user and currency = 'NGN' and status = 'available';
    if v_available_ngn < v_settings.minimum_payout_ngn then
      raise exception 'Your available balance has not reached the minimum payout amount.';
    end if;
    insert into public.affiliate_payout_requests(affiliate_id,amount_ngn,amount_usd,currency,payout_details_snapshot)
      values (v_user,v_available_ngn,0,'NGN',pg_catalog.to_jsonb(v_payout_details))
      returning id into v_request_id;
  end if;

  update public.affiliate_earnings
    set status = 'requested', payout_request_id = v_request_id
    where affiliate_id = v_user
      and currency = v_currency
      and status = 'available';

  return v_request_id;
end;
$function$;
revoke all on function public.request_affiliate_payout(text) from public, anon;
grant execute on function public.request_affiliate_payout(text) to authenticated;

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
  v_batch_ngn bigint;
  v_batch_usd numeric(12,2);
begin
  if not (select public.is_noble_admin()) then raise exception 'Administrator access required.'; end if;
  if p_status not in ('approved','processing','paid','rejected') then raise exception 'Invalid payout status.'; end if;
  if p_status = 'paid' and nullif(pg_catalog.btrim(coalesce(p_reference,'')), '') is null then
    raise exception 'A payment reference is required before marking a payout paid.';
  end if;
  select * into v_request from public.affiliate_payout_requests where id = p_request_id for update;
  if not found then raise exception 'Payout request not found.'; end if;
  if v_request.status in ('paid','rejected') then raise exception 'This payout request has already been closed.'; end if;
  if p_status in ('approved','processing','paid') and (
    v_request.payout_details_snapshot is null
    or v_request.payout_details_snapshot->>'currency' is distinct from v_request.currency
  ) then
    raise exception 'This payout request has no valid saved payout account snapshot.';
  end if;
  if p_status in ('approved','processing','paid') and not exists (
    select 1 from public.affiliate_payout_details apd
    where apd.user_id = v_request.affiliate_id and apd.currency = v_request.currency
  ) then
    raise exception 'The affiliate has not saved payout details for this currency.';
  end if;

  if p_status in ('approved','processing','paid') then
    select coalesce(sum(amount_ngn),0), coalesce(sum(amount_usd),0)
      into v_batch_ngn, v_batch_usd
      from public.affiliate_earnings
      where payout_request_id = p_request_id and status = 'requested';
    if (v_request.currency = 'NGN' and (v_batch_ngn <> v_request.amount_ngn or v_batch_ngn <= 0))
       or (v_request.currency = 'USD' and (v_batch_usd <> v_request.amount_usd or v_batch_usd <= 0)) then
      raise exception 'This payout batch has changed or is on hold. Review the affiliate earnings before approving or paying it.';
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
    update public.affiliate_earnings
      set status = case when status = 'requested' then 'available' else status end,
          payout_request_id = null
      where payout_request_id = p_request_id
        and status in ('requested','pending','available','void');
  end if;
  return true;
end;
$function$;
revoke all on function public.complete_affiliate_payout(uuid,text,text,text) from public, anon;
grant execute on function public.complete_affiliate_payout(uuid,text,text,text) to authenticated;


revoke all on function public.noble_set_affiliate_inviter() from public, anon, authenticated;
revoke all on function public.noble_prepare_affiliate_earning() from public, anon, authenticated;
revoke all on function public.noble_limit_affiliate_to_first_buyer_order() from public, anon, authenticated;
revoke all on function public.noble_handle_creator_reward_order() from public, anon, authenticated;
revoke all on function public.noble_handle_creator_reward_report() from public, anon, authenticated;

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
            amount_usd = case when order_id = p_order_id and v_void then 0 else amount_usd end,
            available_at = case when order_id = p_order_id then null else available_at end,
            payout_request_id = case
              when exists (
                select 1 from public.affiliate_payout_requests apr
                where apr.id = public.affiliate_earnings.payout_request_id
                  and apr.status = 'processing'
              ) then public.affiliate_earnings.payout_request_id
              else null
            end
      where payout_request_id = any(v_batch_ids)
        and status = 'requested';
    end if;

    update public.affiliate_earnings
      set status = case when v_void then 'void' else 'pending' end,
          amount_ngn = case when v_void then 0 else amount_ngn end,
          amount_usd = case when v_void then 0 else amount_usd end,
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
create or replace function public.noble_enforce_first_paid_order_affiliate()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.payment_status = 'paid'
     and old.payment_status is distinct from 'paid' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(new.buyer_id::text, 0)
    );
    if exists (
      select 1 from public.orders prior
      where prior.buyer_id = new.buyer_id
        and prior.id <> new.id
        and prior.payment_status = 'paid'
    ) then
      update public.affiliate_earnings
        set status = 'void', amount_ngn = 0, amount_usd = 0
      where order_id = new.id
        and earning_type = 'sales'
        and status <> 'paid';

      update public.order_items
        set affiliate_id = null, affiliate_commission_ngn = 0
      where order_id = new.id;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_enforce_first_paid_order_affiliate on public.orders;
create trigger noble_enforce_first_paid_order_affiliate
before update of payment_status on public.orders
for each row execute function public.noble_enforce_first_paid_order_affiliate();

revoke all on function public.noble_enforce_first_paid_order_affiliate() from public, anon, authenticated;
grant execute on function public.noble_enforce_first_paid_order_affiliate() to service_role;


revoke all on function public.refresh_affiliate_earnings_for_order(uuid) from public, anon, authenticated;
grant execute on function public.refresh_affiliate_earnings_for_order(uuid) to service_role;


-- Preserve compatibility with the earlier NGN-only payout button/API.
create or replace function public.request_affiliate_payout()
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select public.request_affiliate_payout('NGN');
$function$;
revoke all on function public.request_affiliate_payout() from public, anon;
grant execute on function public.request_affiliate_payout() to authenticated;
