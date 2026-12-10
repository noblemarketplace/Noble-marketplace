-- Publicly validate a promoter code without exposing promoter records.
-- The signup trigger remains the authoritative attribution writer.
create or replace function noble_internal.noble_validate_promoter_code(
  p_referral_code text
) returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.noble_promoter_codes
    where referral_code = upper(pg_catalog.btrim(coalesce(p_referral_code, '')))
      and status = 'active'
  );
$function$;

revoke all on function noble_internal.noble_validate_promoter_code(text) from public, anon;
grant usage on schema noble_internal to anon, authenticated;
grant execute on function noble_internal.noble_validate_promoter_code(text) to anon, authenticated;

create or replace function public.validate_noble_promoter_code(
  p_referral_code text
) returns boolean
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select noble_internal.noble_validate_promoter_code($1);
$wrapper$;

revoke all on function public.validate_noble_promoter_code(text) from public;
grant execute on function public.validate_noble_promoter_code(text) to anon, authenticated;
