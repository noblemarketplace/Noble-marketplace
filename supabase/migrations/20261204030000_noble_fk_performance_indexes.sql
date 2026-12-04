-- Cover every foreign key introduced by Noble affiliate and conversation-safety features.
-- The single-column payout-details index is retained for predictable FK lookups
-- even though the unique (user_id, currency) key also begins with user_id.
create index if not exists affiliate_clicks_converted_order_id_idx
  on public.affiliate_clicks (converted_order_id)
  where converted_order_id is not null;
create index if not exists affiliate_clicks_product_id_idx
  on public.affiliate_clicks (product_id);
create index if not exists affiliate_earnings_buyer_id_idx
  on public.affiliate_earnings (buyer_id)
  where buyer_id is not null;
create index if not exists affiliate_earnings_product_id_idx
  on public.affiliate_earnings (product_id)
  where product_id is not null;
create index if not exists affiliate_payout_details_user_id_idx
  on public.affiliate_payout_details (user_id);
create index if not exists affiliate_profiles_invited_by_idx
  on public.affiliate_profiles (invited_by)
  where invited_by is not null;
create index if not exists noble_conversation_reports_reported_user_id_idx
  on public.noble_conversation_reports (reported_user_id);
create index if not exists noble_conversation_reports_reporter_id_idx
  on public.noble_conversation_reports (reporter_id);
