-- Allow Noble Admins to suspend sellers following buyer reports.
-- Suspension is reversible and preserves the seller account, reports, and order history.

alter table public.profiles
  drop constraint if exists profiles_seller_status_check;

alter table public.profiles
  add constraint profiles_seller_status_check
  check (seller_status = any (array[
    'not_applied'::text,
    'pending'::text,
    'approved'::text,
    'rejected'::text,
    'suspended'::text
  ]));

create table if not exists noble_internal.seller_moderation_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete restrict,
  admin_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check (action in ('suspended','reinstated')),
  reason text not null check (
    char_length(pg_catalog.btrim(reason)) >= 10
    and char_length(pg_catalog.btrim(reason)) <= 1000
  ),
  buyer_report_count integer not null default 0 check (buyer_report_count >= 0),
  hidden_listing_count integer not null default 0 check (hidden_listing_count >= 0),
  created_at timestamptz not null default now()
);

alter table noble_internal.seller_moderation_events enable row level security;
revoke all on table noble_internal.seller_moderation_events from public, anon, authenticated;
grant all on table noble_internal.seller_moderation_events to service_role;

-- Seller-term enforcement must not prevent an administrator from hiding a
-- listing as part of moderation or from a seller voluntarily hiding a listing.
create or replace function public.require_seller_fee_terms_before_product_listing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.seller_id is not null
     and new.status in ('active','pending')
     and not exists (
       select 1
       from public.seller_fee_agreements
       where user_id = new.seller_id
         and terms_version = '2026-12-04-v2'
     ) then
    raise exception 'Accept the current Noble seller commission and settlement terms before submitting or activating a product listing.';
  end if;
  return new;
end;
$function$;

revoke all on function public.require_seller_fee_terms_before_product_listing() from public, anon, authenticated;
grant execute on function public.require_seller_fee_terms_before_product_listing() to service_role;

create or replace function noble_internal.admin_set_seller_moderation(
  p_seller_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_status text;
  v_report_count integer := 0;
  v_hidden_count integer := 0;
begin
  if v_actor is null or not coalesce(public.is_noble_admin(), false) then
    raise exception 'Administrator access required.';
  end if;

  if p_seller_id is null then
    raise exception 'Choose a valid seller account.';
  end if;

  if p_action is null or p_action not in ('suspend','reinstate') then
    raise exception 'Invalid seller moderation action.';
  end if;

  if p_reason is null
     or char_length(pg_catalog.btrim(p_reason)) < 10
     or char_length(pg_catalog.btrim(p_reason)) > 1000 then
    raise exception 'Enter a moderation reason between 10 and 1000 characters.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_seller_id::text, 0)
  );

  select role, seller_status
    into v_role, v_status
  from public.profiles
  where id = p_seller_id
  for update;

  if not found or v_role <> 'seller' then
    raise exception 'Seller account not found.';
  end if;

  select count(*)::integer
    into v_report_count
  from public.buyer_reports
  where seller_id = p_seller_id;

  if p_action = 'suspend' then
    if v_status <> 'approved' then
      raise exception 'This seller is not currently approved or may already be suspended.';
    end if;

    if v_report_count = 0 then
      raise exception 'This seller has no buyer reports recorded. Review the report record before suspending.';
    end if;

    update public.profiles
      set seller_status = 'suspended'
    where id = p_seller_id
      and role = 'seller';

    update public.products
      set status = 'inactive'
    where seller_id = p_seller_id
      and status in ('active','pending');

    get diagnostics v_hidden_count = row_count;

    insert into noble_internal.seller_moderation_events (
      seller_id, admin_id, action, reason,
      buyer_report_count, hidden_listing_count
    ) values (
      p_seller_id, v_actor, 'suspended', pg_catalog.btrim(p_reason),
      v_report_count, v_hidden_count
    );

    return pg_catalog.jsonb_build_object(
      'action','suspended',
      'buyer_report_count',v_report_count,
      'hidden_listing_count',v_hidden_count
    );
  end if;

  if v_status <> 'suspended' then
    raise exception 'This seller is not suspended.';
  end if;

  update public.profiles
    set seller_status = 'approved'
  where id = p_seller_id
    and role = 'seller';

  insert into noble_internal.seller_moderation_events (
    seller_id, admin_id, action, reason,
    buyer_report_count, hidden_listing_count
  ) values (
    p_seller_id, v_actor, 'reinstated', pg_catalog.btrim(p_reason),
    v_report_count, 0
  );

  return pg_catalog.jsonb_build_object(
    'action','reinstated',
    'buyer_report_count',v_report_count,
    'hidden_listing_count',0,
    'listings_require_review',true
  );
end;
$function$;

revoke all on function noble_internal.admin_set_seller_moderation(uuid,text,text) from public, anon, authenticated;
grant execute on function noble_internal.admin_set_seller_moderation(uuid,text,text) to authenticated;

create or replace function public.admin_set_seller_moderation(
  p_seller_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select noble_internal.admin_set_seller_moderation(p_seller_id,p_action,p_reason);
$function$;

revoke all on function public.admin_set_seller_moderation(uuid,text,text) from public, anon;
grant execute on function public.admin_set_seller_moderation(uuid,text,text) to authenticated;
