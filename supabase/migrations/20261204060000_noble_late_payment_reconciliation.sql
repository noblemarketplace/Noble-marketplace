-- Track manual refunds for successful Paystack charges received after an order closed.
-- Noble does not initiate the refund here: an administrator records the reference only
-- after completing the refund through Paystack or the agreed bank process.

alter table public.payment_transactions
  add column if not exists refund_reference text,
  add column if not exists reconciled_at timestamptz,
  add column if not exists reconciled_by uuid references auth.users(id) on delete set null,
  add column if not exists reconciliation_note text;

create index if not exists payment_transactions_awaiting_verification_created_idx
  on public.payment_transactions (created_at desc)
  where status = 'awaiting_verification';

create schema if not exists noble_internal authorization postgres;
revoke all on schema noble_internal from public, anon;
grant usage on schema noble_internal to authenticated;

create or replace function noble_internal.admin_reconcile_late_paystack_payment_internal(
  p_transaction_id uuid,
  p_refund_reference text,
  p_admin_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_transaction public.payment_transactions%rowtype;
  v_order_status text;
  v_order_payment_status text;
  v_refund_reference text;
begin
  if not public.is_noble_admin() then
    raise exception 'Only Noble administrators can reconcile late Paystack payments.';
  end if;

  v_refund_reference := nullif(btrim(p_refund_reference), '');
  if v_refund_reference is null then
    raise exception 'A completed refund reference is required.';
  end if;
  if length(v_refund_reference) > 160 then
    raise exception 'Refund reference must be 160 characters or fewer.';
  end if;

  select *
    into v_transaction
    from public.payment_transactions
   where id = p_transaction_id
   for update;

  if not found then
    raise exception 'Payment transaction not found.';
  end if;

  if v_transaction.provider <> 'paystack' then
    raise exception 'Only Paystack transactions can use this reconciliation action.';
  end if;

  if v_transaction.status = 'refunded' then
    if v_transaction.refund_reference = v_refund_reference then
      return true;
    end if;
    raise exception 'This payment has already been reconciled with a different refund reference.';
  end if;

  if v_transaction.status <> 'awaiting_verification' then
    raise exception 'Only payments awaiting verification can be reconciled.';
  end if;

  select o.status, o.payment_status
    into v_order_status, v_order_payment_status
    from public.orders o
   where o.id = v_transaction.order_id
   for update;

  if not found then
    raise exception 'The payment order could not be found.';
  end if;

  if v_order_status not in ('cancelled', 'refunded')
     and v_order_payment_status not in ('failed', 'refunded') then
    raise exception 'This order is not closed; use the normal payment or refund workflow.';
  end if;

  update public.payment_transactions
     set status = 'refunded',
         refund_reference = v_refund_reference,
         reconciled_at = now(),
         reconciled_by = auth.uid(),
         reconciliation_note = left(nullif(btrim(p_admin_note), ''), 1000)
   where id = p_transaction_id;

  update public.orders
     set payment_status = 'refunded'
   where id = v_transaction.order_id
     and payment_status is distinct from 'refunded';

  return true;
end;
$function$;

revoke all on function noble_internal.admin_reconcile_late_paystack_payment_internal(uuid, text, text) from public, anon, authenticated;
grant execute on function noble_internal.admin_reconcile_late_paystack_payment_internal(uuid, text, text) to authenticated;

create or replace function public.admin_reconcile_late_paystack_payment(
  p_transaction_id uuid,
  p_refund_reference text,
  p_admin_note text default null
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select noble_internal.admin_reconcile_late_paystack_payment_internal(
    p_transaction_id,
    p_refund_reference,
    p_admin_note
  );
$function$;

revoke all on function public.admin_reconcile_late_paystack_payment(uuid, text, text) from public, anon;
grant execute on function public.admin_reconcile_late_paystack_payment(uuid, text, text) to authenticated;
