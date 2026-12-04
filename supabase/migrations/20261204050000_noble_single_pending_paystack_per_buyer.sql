-- Only one unpaid Paystack session may be active per buyer. This prevents
-- simultaneous orders from racing for first-purchase incentives or duplicate charges.
create unique index if not exists payment_transactions_one_pending_paystack_per_buyer_uidx
  on public.payment_transactions (buyer_id)
  where provider = 'paystack' and status = 'pending';
