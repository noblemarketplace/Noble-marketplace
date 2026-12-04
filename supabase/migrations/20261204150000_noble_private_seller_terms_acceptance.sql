-- Move seller terms acceptance to the private schema; keep a SECURITY INVOKER API wrapper.
create or replace function noble_internal.accept_seller_fee_terms(p_terms_version text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Please sign in first.'; end if;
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

