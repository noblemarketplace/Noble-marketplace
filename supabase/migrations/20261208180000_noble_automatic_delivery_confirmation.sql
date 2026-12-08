-- Automatically complete a shipment only after BOTH sides have supplied evidence:
-- seller uploads proof-of-handover and the actual buyer confirms receipt.
-- An unresolved delivery issue always blocks automatic completion.

create or replace function public.noble_try_auto_confirm_shipment_delivery(p_shipment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
begin
  select s.order_id
    into v_order_id
  from public.order_shipments s
  join public.orders o on o.id = s.order_id
  where s.id = p_shipment_id
    and o.payment_status = 'paid'
    and o.status not in ('cancelled', 'refunded')
    and nullif(btrim(s.delivery_photo_path), '') is not null
    and exists (
      select 1
      from public.shipment_feedback f
      where f.shipment_id = s.id
        and f.buyer_id = o.buyer_id
        and f.feedback_type = 'delivery_confirmation'
    )
    and not exists (
      select 1
      from public.shipment_feedback f
      where f.shipment_id = s.id
        and f.feedback_type = 'delivery_issue'
        and f.status <> 'resolved'
    )
  for update of s, o;

  if v_order_id is null then
    return;
  end if;

  update public.order_shipments
     set status = 'delivered',
         delivered_at = coalesce(delivered_at, now()),
         updated_at = now()
   where id = p_shipment_id
     and status <> 'delivered';

  -- For multi-seller orders, complete the order only when every shipment is delivered.
  if not exists (
    select 1
    from public.order_shipments s
    where s.order_id = v_order_id
      and s.status <> 'delivered'
  ) and exists (
    select 1 from public.order_shipments s
    where s.order_id = v_order_id
  ) then
    update public.orders
       set status = 'delivered',
           updated_at = now()
     where id = v_order_id
       and payment_status = 'paid'
       and status not in ('delivered', 'cancelled', 'refunded');
  end if;
end;
$$;

revoke all on function public.noble_try_auto_confirm_shipment_delivery(uuid) from public, anon, authenticated;

create or replace function public.noble_auto_confirm_after_buyer_receipt()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.feedback_type = 'delivery_confirmation' then
    perform public.noble_try_auto_confirm_shipment_delivery(new.shipment_id);
  end if;
  return new;
end;
$$;

create or replace function public.noble_auto_confirm_after_seller_delivery_proof()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.delivery_photo_path is distinct from old.delivery_photo_path
     and nullif(btrim(new.delivery_photo_path), '') is not null then
    perform public.noble_try_auto_confirm_shipment_delivery(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists noble_auto_confirm_after_buyer_receipt on public.shipment_feedback;
create trigger noble_auto_confirm_after_buyer_receipt
after insert on public.shipment_feedback
for each row
when (new.feedback_type = 'delivery_confirmation')
execute function public.noble_auto_confirm_after_buyer_receipt();

drop trigger if exists noble_auto_confirm_after_seller_delivery_proof on public.order_shipments;
create trigger noble_auto_confirm_after_seller_delivery_proof
after update of delivery_photo_path on public.order_shipments
for each row
when (new.delivery_photo_path is distinct from old.delivery_photo_path)
execute function public.noble_auto_confirm_after_seller_delivery_proof();
