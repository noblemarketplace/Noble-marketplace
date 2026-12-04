-- Let Noble Admin remove an approved seller from the seller side of the marketplace.
-- The login remains usable as a buyer. Listings and all transactional/audit records are preserved.

alter table noble_internal.seller_moderation_events
  drop constraint if exists seller_moderation_events_action_check;

alter table noble_internal.seller_moderation_events
  add constraint seller_moderation_events_action_check
  check (action in ('suspended','reinstated','removed'));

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

  if p_action is null or p_action not in ('suspend','reinstate','remove') then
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
    raise exception 'Seller account not found or seller access has already been removed.';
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
      raise exception 'This seller has no buyer reports recorded. Use Remove seller if you need to revoke an incorrectly approved seller.';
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

  if p_action = 'remove' then
    if v_status not in ('approved','suspended') then
      raise exception 'Only an approved or suspended seller account can be removed from the marketplace.';
    end if;

    -- Revoke seller privileges without deleting the person's buyer login.
    update public.profiles
      set role = 'buyer',
          seller_status = 'rejected'
    where id = p_seller_id
      and role = 'seller';

    update public.seller_applications
      set status = 'rejected'
    where user_id = p_seller_id
      and status <> 'rejected';

    update public.products
      set status = 'inactive'
    where seller_id = p_seller_id
      and status in ('active','pending');

    get diagnostics v_hidden_count = row_count;

    insert into noble_internal.seller_moderation_events (
      seller_id, admin_id, action, reason,
      buyer_report_count, hidden_listing_count
    ) values (
      p_seller_id, v_actor, 'removed', pg_catalog.btrim(p_reason),
      v_report_count, v_hidden_count
    );

    return pg_catalog.jsonb_build_object(
      'action','removed',
      'seller_role_revoked',true,
      'buyer_report_count',v_report_count,
      'hidden_listing_count',v_hidden_count,
      'buyer_login_preserved',true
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
