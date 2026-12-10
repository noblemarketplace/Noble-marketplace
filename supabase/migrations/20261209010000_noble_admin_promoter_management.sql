-- Admin-issued promoter codes and first-party buyer/seller attribution.
-- Apply only after review; this migration is not deployed automatically.
-- Requires PR #9's noble_internal schema and security-invoker public RPC pattern.

create schema if not exists noble_internal;
grant usage on schema noble_internal to authenticated, service_role;

create table if not exists public.noble_promoter_codes (
  id uuid primary key default gen_random_uuid(),
  referral_code text not null unique
    check (referral_code ~ '^NOB[A-F0-9]{8}$'),
  promoter_name text not null check (length(btrim(promoter_name)) between 2 and 120),
  contact text,
  social_platform text not null default 'Other'
    check (social_platform in ('TikTok','YouTube','Facebook','Instagram','WhatsApp','X','Other')),
  status text not null default 'active' check (status in ('active','paused')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.noble_promoter_referrals (
  id uuid primary key default gen_random_uuid(),
  promoter_code_id uuid not null references public.noble_promoter_codes(id) on delete restrict,
  referred_user_id uuid not null unique references auth.users(id) on delete cascade,
  account_type text not null check (account_type in ('buyer','seller')),
  registered_at timestamptz not null default now(),
  first_purchase_at timestamptz,
  seller_approved_at timestamptz,
  first_listing_at timestamptz
);

create index if not exists noble_promoter_referrals_code_idx
  on public.noble_promoter_referrals(promoter_code_id, registered_at desc);

alter table public.noble_promoter_codes enable row level security;
alter table public.noble_promoter_referrals enable row level security;

drop policy if exists "Noble admins read promoter codes" on public.noble_promoter_codes;
create policy "Noble admins read promoter codes" on public.noble_promoter_codes
  for select to authenticated using ((select public.is_noble_admin()));

drop policy if exists "Noble admins read promoter referrals" on public.noble_promoter_referrals;
create policy "Noble admins read promoter referrals" on public.noble_promoter_referrals
  for select to authenticated using ((select public.is_noble_admin()));

revoke all on public.noble_promoter_codes, public.noble_promoter_referrals from anon, authenticated;
grant select on public.noble_promoter_codes, public.noble_promoter_referrals to authenticated;
grant all on public.noble_promoter_codes, public.noble_promoter_referrals to service_role;

create or replace function noble_internal.admin_create_noble_promoter(
  p_promoter_name text,
  p_contact text default null,
  p_social_platform text default 'Other'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_code text;
  v_id uuid;
  v_platform text := coalesce(nullif(pg_catalog.btrim(p_social_platform),''),'Other');
begin
  if not coalesce(public.is_noble_admin(),false) then
    raise exception 'Noble administrator access required.';
  end if;
  if length(pg_catalog.btrim(coalesce(p_promoter_name,''))) not between 2 and 120 then
    raise exception 'Enter the promoter name (2–120 characters).';
  end if;
  if v_platform not in ('TikTok','YouTube','Facebook','Instagram','WhatsApp','X','Other') then
    raise exception 'Choose a valid social platform.';
  end if;
  loop
    v_code := 'NOB' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
    exit when not exists(select 1 from public.noble_promoter_codes where referral_code=v_code);
  end loop;
  insert into public.noble_promoter_codes(referral_code,promoter_name,contact,social_platform,created_by)
  values(v_code,pg_catalog.btrim(p_promoter_name),nullif(pg_catalog.btrim(p_contact),''),v_platform,auth.uid())
  returning id into v_id;
  return pg_catalog.jsonb_build_object('id',v_id,'referral_code',v_code);
end;
$function$;

create or replace function noble_internal.admin_set_noble_promoter_status(
  p_code_id uuid,
  p_status text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not coalesce(public.is_noble_admin(),false) then
    raise exception 'Noble administrator access required.';
  end if;
  if p_status not in ('active','paused') then
    raise exception 'Invalid promoter status.';
  end if;
  update public.noble_promoter_codes
    set status=p_status, updated_at=now()
    where id=p_code_id;
  if not found then raise exception 'Promoter code not found.'; end if;
  return true;
end;
$function$;

revoke all on function noble_internal.admin_create_noble_promoter(text,text,text) from public, anon;
grant execute on function noble_internal.admin_create_noble_promoter(text,text,text) to authenticated;
revoke all on function noble_internal.admin_set_noble_promoter_status(uuid,text) from public, anon;
grant execute on function noble_internal.admin_set_noble_promoter_status(uuid,text) to authenticated;

-- Keep admin RPC entry points in public as SECURITY INVOKER wrappers;
-- privileged implementations live in the non-exposed noble_internal schema.
create or replace function public.admin_create_noble_promoter(
  p_promoter_name text,
  p_contact text default null,
  p_social_platform text default 'Other'
) returns jsonb
language sql security invoker set search_path = ''
as $wrapper$ select noble_internal.admin_create_noble_promoter($1,$2,$3) $wrapper$;

create or replace function public.admin_set_noble_promoter_status(
  p_code_id uuid,
  p_status text
) returns boolean
language sql security invoker set search_path = ''
as $wrapper$ select noble_internal.admin_set_noble_promoter_status($1,$2) $wrapper$;

revoke all on function public.admin_create_noble_promoter(text,text,text) from public, anon;
grant execute on function public.admin_create_noble_promoter(text,text,text) to authenticated;
revoke all on function public.admin_set_noble_promoter_status(uuid,text) from public, anon;
grant execute on function public.admin_set_noble_promoter_status(uuid,text) to authenticated;

revoke all on function noble_internal.admin_create_noble_promoter(text,text,text) from public, anon;
grant execute on function noble_internal.admin_create_noble_promoter(text,text,text) to authenticated;
revoke all on function noble_internal.admin_set_noble_promoter_status(uuid,text) from public, anon;
grant execute on function noble_internal.admin_set_noble_promoter_status(uuid,text) to authenticated;
create or replace function noble_internal.noble_capture_promoter_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_code text;
  v_promoter_id uuid;
  v_type text;
begin
  v_code := upper(pg_catalog.btrim(coalesce(new.raw_user_meta_data->>'promoter_code','')));
  if v_code = '' then return new; end if;
  select id into v_promoter_id
    from public.noble_promoter_codes
    where referral_code=v_code and status='active';
  if v_promoter_id is null then return new; end if;
  v_type := case when lower(coalesce(new.raw_user_meta_data->>'account_type',''))='seller'
    then 'seller' else 'buyer' end;
  insert into public.noble_promoter_referrals(promoter_code_id,referred_user_id,account_type)
    values(v_promoter_id,new.id,v_type)
    on conflict(referred_user_id) do nothing;
  return new;
end;
$function$;

drop trigger if exists noble_capture_promoter_signup on auth.users;
create trigger noble_capture_promoter_signup
after insert on auth.users
for each row execute function noble_internal.noble_capture_promoter_signup();

create or replace function noble_internal.noble_mark_promoter_purchase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op='INSERT' then
    if new.payment_status='paid' then
      update public.noble_promoter_referrals
        set first_purchase_at=coalesce(first_purchase_at,now())
        where referred_user_id=new.buyer_id and account_type='buyer';
    end if;
  elsif new.payment_status='paid' and old.payment_status is distinct from 'paid' then
    update public.noble_promoter_referrals
      set first_purchase_at=coalesce(first_purchase_at,now())
      where referred_user_id=new.buyer_id and account_type='buyer';
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_mark_promoter_purchase on public.orders;
create trigger noble_mark_promoter_purchase
after insert or update of payment_status on public.orders
for each row execute function noble_internal.noble_mark_promoter_purchase();

create or replace function noble_internal.noble_mark_promoter_seller_approved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op='INSERT' then
    if new.status='approved' then
      update public.noble_promoter_referrals
        set seller_approved_at=coalesce(seller_approved_at,now())
        where referred_user_id=new.user_id and account_type='seller';
    end if;
  elsif new.status='approved' and old.status is distinct from 'approved' then
    update public.noble_promoter_referrals
      set seller_approved_at=coalesce(seller_approved_at,now())
      where referred_user_id=new.user_id and account_type='seller';
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_mark_promoter_seller_approved on public.seller_applications;
create trigger noble_mark_promoter_seller_approved
after insert or update of status on public.seller_applications
for each row execute function noble_internal.noble_mark_promoter_seller_approved();

create or replace function noble_internal.noble_mark_promoter_listing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status='active' then
    update public.noble_promoter_referrals
      set first_listing_at=coalesce(first_listing_at,now())
      where referred_user_id=new.seller_id and account_type='seller';
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_mark_promoter_listing on public.products;
create trigger noble_mark_promoter_listing
after insert or update of status on public.products
for each row execute function noble_internal.noble_mark_promoter_listing();
