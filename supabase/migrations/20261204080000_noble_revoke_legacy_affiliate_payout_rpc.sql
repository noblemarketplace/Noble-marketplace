-- Disable the obsolete payout RPC that bypasses saved payout-account snapshots.
-- The active storefront uses request_affiliate_payout(p_currency text), which
-- requires the affiliate's saved NGN/USD payout details and snapshots them.
-- Keep the legacy no-argument overload available only to trusted service_role
-- code so authenticated clients cannot create payout requests without details.

REVOKE ALL ON FUNCTION public.request_affiliate_payout()
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.request_affiliate_payout()
  TO service_role;
