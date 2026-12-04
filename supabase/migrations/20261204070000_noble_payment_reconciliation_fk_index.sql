-- Support foreign-key lookups when administrators reconcile payment transactions.
create index if not exists payment_transactions_reconciled_by_idx
  on public.payment_transactions (reconciled_by);
