-- Verified-purchase product reviews with seller-service and delivery feedback.
-- A buyer can submit only after paying for, receiving and confirming the exact shipment.

alter table public.reviews
  add column if not exists order_item_id uuid,
  add column if not exists seller_id uuid,
  add column if not exists service_rating integer,
  add column if not exists delivery_rating integer,
  add column if not exists seller_comment text;

do $migration$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.reviews'::regclass and conname='reviews_order_item_id_fkey') then
    alter table public.reviews add constraint reviews_order_item_id_fkey
      foreign key (order_item_id) references public.order_items(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.reviews'::regclass and conname='reviews_seller_id_fkey') then
    alter table public.reviews add constraint reviews_seller_id_fkey
      foreign key (seller_id) references auth.users(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.reviews'::regclass and conname='reviews_service_rating_check') then
    alter table public.reviews add constraint reviews_service_rating_check
      check (service_rating is null or service_rating between 1 and 5);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.reviews'::regclass and conname='reviews_delivery_rating_check') then
    alter table public.reviews add constraint reviews_delivery_rating_check
      check (delivery_rating is null or delivery_rating between 1 and 5);
  end if;
end
$migration$;

create unique index if not exists reviews_order_item_id_unique
  on public.reviews(order_item_id) where order_item_id is not null;
create index if not exists reviews_product_verified_created_idx
  on public.reviews(product_id,created_at desc) where order_item_id is not null;

drop policy if exists "Buyers can create their own reviews" on public.reviews;
revoke insert on table public.reviews from public,anon,authenticated;
grant select on table public.reviews to anon,authenticated;
grant delete on table public.reviews to authenticated;

create or replace function noble_internal.submit_product_review(
  p_order_item_id uuid,p_rating integer,p_comment text,
  p_service_rating integer,p_delivery_rating integer,p_seller_comment text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_buyer_id uuid := auth.uid();
  v_order_id uuid;
  v_product_id uuid;
  v_seller_id uuid;
  v_order_status text;
  v_payment_status text;
  v_review_id uuid;
  v_product_comment text;
  v_seller_comment text;
begin
  if v_buyer_id is null then
    raise exception 'Please sign in with the account used to place the order.';
  end if;
  if p_order_item_id is null then
    raise exception 'Choose a valid purchased product.';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5
     or p_service_rating is null or p_service_rating < 1 or p_service_rating > 5
     or p_delivery_rating is null or p_delivery_rating < 1 or p_delivery_rating > 5 then
    raise exception 'Choose a 1 to 5 star rating for the product, seller service and delivery.';
  end if;

  v_product_comment := pg_catalog.btrim(coalesce(p_comment,''));
  v_seller_comment := nullif(pg_catalog.btrim(coalesce(p_seller_comment,'')),'');
  if pg_catalog.char_length(v_product_comment) < 10 or pg_catalog.char_length(v_product_comment) > 2000 then
    raise exception 'Your product review must contain between 10 and 2000 characters.';
  end if;
  if v_seller_comment is not null and pg_catalog.char_length(v_seller_comment) > 2000 then
    raise exception 'Your seller and delivery comment must not exceed 2000 characters.';
  end if;

  select oi.order_id,oi.product_id,oi.seller_id,o.status,o.payment_status
    into v_order_id,v_product_id,v_seller_id,v_order_status,v_payment_status
  from public.order_items oi
  join public.orders o on o.id=oi.order_id
  where oi.id=p_order_item_id and o.buyer_id=v_buyer_id
  for update of oi;

  if not found then raise exception 'This purchased product was not found in your account.'; end if;
  if v_payment_status <> 'paid' or v_order_status <> 'delivered' then
    raise exception 'You can review this product only after its order is paid and marked delivered.';
  end if;

  if not exists (
    select 1 from public.order_shipments s
    join public.shipment_feedback sf on sf.shipment_id=s.id
    where s.order_id=v_order_id and s.seller_id=v_seller_id
      and s.status='delivered' and sf.buyer_id=v_buyer_id
      and sf.feedback_type='delivery_confirmation'
  ) then
    raise exception 'Please confirm that you received this delivered shipment before submitting a review.';
  end if;

  if exists (select 1 from public.reviews r where r.buyer_id=v_buyer_id and r.product_id=v_product_id) then
    raise exception 'You have already reviewed this product.';
  end if;

  insert into public.reviews (
    buyer_id,product_id,order_item_id,seller_id,rating,comment,service_rating,delivery_rating,seller_comment
  ) values (
    v_buyer_id,v_product_id,p_order_item_id,v_seller_id,p_rating,v_product_comment,p_service_rating,p_delivery_rating,v_seller_comment
  ) returning id into v_review_id;

  return pg_catalog.jsonb_build_object(
    'success',true,'review_id',v_review_id,'product_id',v_product_id,
    'order_item_id',p_order_item_id,'verified_purchase',true
  );
exception when unique_violation then
  raise exception 'A review for this product or order item already exists.';
end;
$function$;

revoke all on function noble_internal.submit_product_review(uuid,integer,text,integer,integer,text) from public,anon,authenticated;
grant usage on schema noble_internal to authenticated;
grant execute on function noble_internal.submit_product_review(uuid,integer,text,integer,integer,text) to authenticated;

create or replace function public.submit_product_review(
  p_order_item_id uuid,p_rating integer,p_comment text,
  p_service_rating integer,p_delivery_rating integer,p_seller_comment text default null
)
returns jsonb language sql security invoker set search_path=''
as $function$
  select noble_internal.submit_product_review(
    p_order_item_id,p_rating,p_comment,p_service_rating,p_delivery_rating,p_seller_comment
  );
$function$;

revoke all on function public.submit_product_review(uuid,integer,text,integer,integer,text) from public,anon;
grant execute on function public.submit_product_review(uuid,integer,text,integer,integer,text) to authenticated;
