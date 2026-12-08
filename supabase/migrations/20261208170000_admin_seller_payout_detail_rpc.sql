create or replace function public.admin_get_seller_payout_details(p_payout_ids uuid[])
returns table (
  payout_id uuid,
  seller_name text,
  business_name text,
  order_total_ngn bigint,
  noble_commission_ngn bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_noble_admin() then
    raise exception 'Not authorized';
  end if;
  return query
  select sp.id,
    coalesce(p.full_name, sa.full_name, 'Seller details unavailable'),
    coalesce(sa.business_name, 'Business name unavailable'),
    o.total_ngn,
    coalesce((select sum(oi.commission_amount_ngn)::bigint
      from public.order_items oi
      where oi.order_id = sp.order_id and oi.seller_id = sp.seller_id), 0)::bigint
  from public.seller_payouts sp
  left join public.orders o on o.id = sp.order_id
  left join public.profiles p on p.id = sp.seller_id
  left join lateral (
    select s.full_name, s.business_name
    from public.seller_applications s
    where s.user_id = sp.seller_id
    order by s.created_at desc limit 1
  ) sa on true
  where sp.id = any(coalesce(p_payout_ids, array[]::uuid[]));
end;
$$;
revoke all on function public.admin_get_seller_payout_details(uuid[]) from public;
grant execute on function public.admin_get_seller_payout_details(uuid[]) to authenticated;
