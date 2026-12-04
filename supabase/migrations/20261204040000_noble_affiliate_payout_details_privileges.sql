-- Keep affiliate bank details private: only SELECT, INSERT and UPDATE are granted
-- to authenticated users, with RLS limiting those actions to the account owner.
revoke all on table public.affiliate_payout_details from public, anon, authenticated;
grant select, insert, update on table public.affiliate_payout_details to authenticated;
grant all on table public.affiliate_payout_details to service_role;
