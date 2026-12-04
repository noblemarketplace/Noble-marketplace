-- Keep the product-listing database gate aligned with the current seller agreement.
-- Version v2 replaced v1; accepted v2 must authorize listing submission.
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
      and terms_version = '2026-12-04-v2'
  ) then
    raise exception 'Accept the current Noble seller commission and settlement terms before submitting a product listing.';
  end if;
  return new;
end;
$function$;

revoke all on function public.require_seller_fee_terms_before_product_listing() from public, anon, authenticated;
grant execute on function public.require_seller_fee_terms_before_product_listing() to service_role;
