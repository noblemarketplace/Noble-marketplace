-- Noble Delivery Verification and verified buyer review photos.
-- Private proof-of-delivery evidence; public buyer review photos with order-verified uploads.

alter table public.order_shipments
  add column if not exists dispatch_photo_path text,
  add column if not exists delivery_photo_path text,
  add column if not exists dispatch_photo_uploaded_at timestamptz,
  add column if not exists delivery_photo_uploaded_at timestamptz;

alter table public.reviews
  add column if not exists photo_paths text[] not null default '{}'::text[];

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('noble-delivery-evidence', 'noble-delivery-evidence', false, 5242880, array['image/jpeg','image/png','image/webp']),
  ('noble-review-photos', 'noble-review-photos', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "Noble sellers upload shipment evidence" on storage.objects;
create policy "Noble sellers upload shipment evidence" on storage.objects for insert to authenticated
with check (
  bucket_id='noble-delivery-evidence'
  and (storage.foldername(name))[3] in ('dispatch','delivery')
  and exists (
    select 1 from public.order_shipments s
    join public.profiles p on p.id=s.seller_id
    where s.id::text=(storage.foldername(name))[2]
      and s.order_id::text=(storage.foldername(name))[1]
      and s.seller_id=(select auth.uid())
      and p.role='seller' and p.seller_status='approved'
  )
);

drop policy if exists "Order participants and admins view shipment evidence" on storage.objects;
create policy "Order participants and admins view shipment evidence" on storage.objects for select to authenticated
using (
  bucket_id='noble-delivery-evidence'
  and exists (
    select 1 from public.order_shipments s
    join public.orders o on o.id=s.order_id
    where s.id::text=(storage.foldername(name))[2]
      and s.order_id::text=(storage.foldername(name))[1]
      and (s.seller_id=(select auth.uid()) or o.buyer_id=(select auth.uid()) or public.is_noble_admin())
  )
);

drop policy if exists "Buyers upload verified review photos" on storage.objects;
create policy "Buyers upload verified review photos" on storage.objects for insert to authenticated
with check (
  bucket_id='noble-review-photos'
  and (storage.foldername(name))[1]=(select auth.uid())::text
  and exists (
    select 1 from public.order_items oi
    join public.orders o on o.id=oi.order_id
    join public.order_shipments s on s.order_id=o.id and s.seller_id=oi.seller_id
    join public.shipment_feedback sf on sf.shipment_id=s.id
    where oi.id::text=(storage.foldername(name))[2]
      and o.buyer_id=(select auth.uid()) and o.payment_status='paid'
      and o.status='delivered' and s.status='delivered'
      and sf.buyer_id=(select auth.uid()) and sf.feedback_type='delivery_confirmation'
  )
);

drop policy if exists "Public can view Noble review photos" on storage.objects;
create policy "Public can view Noble review photos" on storage.objects for select to anon,authenticated
using (bucket_id='noble-review-photos');

drop policy if exists "Sellers can view feedback on their shipments" on public.shipment_feedback;
create policy "Sellers can view feedback on their shipments" on public.shipment_feedback for select to authenticated
using (exists (select 1 from public.order_shipments s where s.id=shipment_feedback.shipment_id and s.seller_id=(select auth.uid())));

drop function if exists public.submit_product_review(uuid,integer,text,integer,integer,text);
drop function if exists noble_internal.submit_product_review(uuid,integer,text,integer,integer,text);

create function noble_internal.submit_product_review(
  p_order_item_id uuid,p_rating integer,p_comment text,
  p_service_rating integer,p_delivery_rating integer,
  p_seller_comment text default null,p_photo_paths text[] default '{}'::text[]
)
returns jsonb language plpgsql security definer set search_path=''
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
  v_photo_paths text[] := coalesce(p_photo_paths,'{}'::text[]);
begin
  if v_buyer_id is null then raise exception 'Please sign in with the account used to place the order.'; end if;
  if p_order_item_id is null then raise exception 'Choose a valid purchased product.'; end if;
  if p_rating is null or p_rating not between 1 and 5
     or p_service_rating is null or p_service_rating not between 1 and 5
     or p_delivery_rating is null or p_delivery_rating not between 1 and 5 then
    raise exception 'Choose a 1 to 5 star rating for the product, seller service and delivery.';
  end if;
  if cardinality(v_photo_paths)>4 then raise exception 'You can upload a maximum of 4 product photos.'; end if;

  v_product_comment := pg_catalog.btrim(coalesce(p_comment,''));
  v_seller_comment := nullif(pg_catalog.btrim(coalesce(p_seller_comment,'')),'');
  if pg_catalog.char_length(v_product_comment)<10 or pg_catalog.char_length(v_product_comment)>2000 then
    raise exception 'Your product review must contain between 10 and 2000 characters.';
  end if;
  if v_seller_comment is not null and pg_catalog.char_length(v_seller_comment)>2000 then
    raise exception 'Your seller and delivery comment must not exceed 2000 characters.';
  end if;

  select oi.order_id,oi.product_id,oi.seller_id,o.status,o.payment_status
    into v_order_id,v_product_id,v_seller_id,v_order_status,v_payment_status
  from public.order_items oi join public.orders o on o.id=oi.order_id
  where oi.id=p_order_item_id and o.buyer_id=v_buyer_id for update of oi;
  if not found then raise exception 'This purchased product was not found in your account.'; end if;
  if v_payment_status<>'paid' or v_order_status<>'delivered' then
    raise exception 'You can review this product only after its order is paid and marked delivered.';
  end if;
  if not exists (
    select 1 from public.order_shipments s join public.shipment_feedback sf on sf.shipment_id=s.id
    where s.order_id=v_order_id and s.seller_id=v_seller_id and s.status='delivered'
      and sf.buyer_id=v_buyer_id and sf.feedback_type='delivery_confirmation'
  ) then raise exception 'Please confirm that you received this delivered shipment before submitting a review.'; end if;

  if exists (
    select 1 from pg_catalog.unnest(v_photo_paths) as photo(path)
    where photo.path is null or photo.path not like v_buyer_id::text||'/'||p_order_item_id::text||'/%'
  ) then raise exception 'One or more review photos do not belong to this verified purchase.'; end if;
  if exists (
    select 1 from pg_catalog.unnest(v_photo_paths) as photo(path)
    where not exists (select 1 from storage.objects so where so.bucket_id='noble-review-photos' and so.name=photo.path)
  ) then raise exception 'A review photo could not be verified. Please upload it again.'; end if;
  if exists (select 1 from public.reviews r where r.buyer_id=v_buyer_id and r.product_id=v_product_id) then
    raise exception 'You have already reviewed this product.';
  end if;

  insert into public.reviews (
    buyer_id,product_id,order_item_id,seller_id,rating,comment,
    service_rating,delivery_rating,seller_comment,photo_paths
  ) values (
    v_buyer_id,v_product_id,p_order_item_id,v_seller_id,p_rating,v_product_comment,
    p_service_rating,p_delivery_rating,v_seller_comment,v_photo_paths
  ) returning id into v_review_id;

  return pg_catalog.jsonb_build_object('success',true,'review_id',v_review_id,
    'product_id',v_product_id,'order_item_id',p_order_item_id,
    'verified_purchase',true,'photo_count',cardinality(v_photo_paths));
exception when unique_violation then
  raise exception 'A review for this product or order item already exists.';
end;
$function$;

revoke all on function noble_internal.submit_product_review(uuid,integer,text,integer,integer,text,text[]) from public,anon,authenticated;
grant usage on schema noble_internal to authenticated;
grant execute on function noble_internal.submit_product_review(uuid,integer,text,integer,integer,text,text[]) to authenticated;

create function public.submit_product_review(
  p_order_item_id uuid,p_rating integer,p_comment text,
  p_service_rating integer,p_delivery_rating integer,
  p_seller_comment text default null,p_photo_paths text[] default '{}'::text[]
)
returns jsonb language sql security invoker set search_path=''
as $function$
  select noble_internal.submit_product_review(
    p_order_item_id,p_rating,p_comment,p_service_rating,p_delivery_rating,p_seller_comment,p_photo_paths
  );
$function$;

revoke all on function public.submit_product_review(uuid,integer,text,integer,integer,text,text[]) from public,anon;
grant execute on function public.submit_product_review(uuid,integer,text,integer,integer,text,text[]) to authenticated;
