create unique index if not exists payment_transactions_one_pending_paystack_per_order_idx on public.payment_transactions(order_id) where provider='paystack' and status='pending';
