-- Record acceptance of the current Noble seller settlement terms.
-- This migration is intentionally limited to seller terms; it does not install affiliate,
-- creator, or unrelated marketplace features.

create schema if not exists noble_internal;
revoke all on schema noble_internal from public, anon;
grant usage on schema noble_internal to authenticated;

create table if not exists public.seller_fee_agreements (
  user_id uuid not null references auth.users(id) on delete cascade,
  terms_version text not null,
  accepted_at timestamptz not null default now(),
  primary key (user_id, terms_version)
);

alter table public.seller_fee_agreements enable row level security;
drop policy if exists "Sellers read their fee agreements" on public.seller_fee_agreements;
create policy "Sellers read their fee agreements"
  on public.seller_fee_agreements
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_noble_admin()));

revoke all on table public.seller_fee_agreements from anon, authenticated;
grant select on table public.seller_fee_agreements to authenticated;
grant all on table public.seller_fee_agreements to service_role;

create or replace function noble_internal.accept_seller_fee_terms(p_terms_version text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Please sign in first.';
  end if;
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
  if new.seller_id is not null and not exists (
    select 1
    from public.seller_fee_agreements
    where user_id = new.seller_id
      and terms_version = '2026-12-04-v2'
  ) then
    raise exception 'Accept the current Noble seller commission and settlement terms before submitting a product listing.';
  end if;
  return new;
end;
$function$;

revoke all on function public.require_seller_fee_terms_before_product_listing() from public, anon, authenticated;
grant execute on function public.require_seller_fee_terms_before_product_listing() to service_role;

drop trigger if exists noble_require_current_seller_terms on public.products;
create trigger noble_require_current_seller_terms
before insert or update of seller_id, status on public.products
for each row
execute function public.require_seller_fee_terms_before_product_listing();

create or replace function public.require_seller_fee_terms_before_payout()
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
      and terms_version = '2026-12-04-v2'
  ) then
    raise exception 'Seller must accept the current Noble settlement terms before a payout can be recorded.';
  end if;
  return new;
end;
$function$;

revoke all on function public.require_seller_fee_terms_before_payout() from public, anon, authenticated;
grant execute on function public.require_seller_fee_terms_before_payout() to service_role;

drop trigger if exists noble_seller_fee_terms_before_payout on public.seller_payouts;
create trigger noble_seller_fee_terms_before_payout
before insert on public.seller_payouts
for each row
execute function public.require_seller_fee_terms_before_payout();
