-- Keep privileged SECURITY DEFINER implementations out of the exposed public API schema.
-- Public RPC names remain available as SECURITY INVOKER wrappers. The original function
-- OIDs move into noble_internal, preserving references from existing policies and routines.
do $migration$
declare
  r record;
  v_call text;
  v_volatility text;
  v_body text;
  v_identity text;
begin
  if not exists (select 1 from pg_namespace where nspname='noble_internal') then
    raise exception 'Required noble_internal schema is missing';
  end if;

  for r in
    select p.oid,p.proname,p.proargtypes,p.pronargs,
           pg_catalog.pg_get_function_arguments(p.oid) as full_args,
           pg_catalog.pg_get_function_result(p.oid) as result_type,
           pg_catalog.oidvectortypes(p.proargtypes) as identity_types,
           p.provolatile
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public'
      and p.prokind='f'
      and p.prosecdef
      and p.proname in (
        'admin_cancel_unpaid_order',
        'admin_create_order_payouts',
        'admin_review_partner_application',
        'admin_set_partner_status',
        'admin_update_commission',
        'admin_update_order_status',
        'admin_update_refund_request',
        'admin_update_seller_application',
        'admin_update_seller_payout',
        'buyer_cancel_unpaid_order',
        'buyer_request_refund',
        'complete_affiliate_payout',
        'is_noble_admin',
        'request_affiliate_payout',
        'seller_can_view_order'
      )
  loop
    v_identity := r.identity_types;
    v_call := case when r.pronargs=0 then '' else
      (select string_agg('$'||g::text,',' order by g) from generate_series(1,r.pronargs) g)
    end;
    v_volatility := case r.provolatile when 'i' then 'IMMUTABLE' when 's' then 'STABLE' else 'VOLATILE' end;
    v_body := 'select noble_internal.'||quote_ident(r.proname)||'('||v_call||')';

    execute format(
      'alter function public.%I(%s) set schema noble_internal',
      r.proname,v_identity
    );

    execute format(
      'create function public.%I(%s) returns %s language sql %s security invoker set search_path = '''' as %L',
      r.proname,r.full_args,r.result_type,v_volatility,v_body
    );

    execute format(
      'revoke all on function public.%I(%s) from public, anon',
      r.proname,v_identity
    );
    execute format(
      'grant execute on function public.%I(%s) to authenticated, service_role',
      r.proname,v_identity
    );
  end loop;
end;
$migration$;

revoke all on schema noble_internal from public, anon;
grant usage on schema noble_internal to authenticated, service_role;
