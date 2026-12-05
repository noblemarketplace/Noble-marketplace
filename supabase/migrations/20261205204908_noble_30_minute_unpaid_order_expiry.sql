-- Noble Marketplace: expire unpaid checkout orders after 30 minutes.
-- Inventory is deducted only after a Paystack payment is confirmed, so unpaid
-- cancellations must not add stock back (that would double-count inventory).

CREATE OR REPLACE FUNCTION public.set_order_auto_cancel_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  NEW.auto_cancel_at := COALESCE(NEW.created_at, pg_catalog.now()) + interval '30 minutes';
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_expired_unpaid_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.orders AS o
  SET status = 'cancelled',
      cancelled_at = pg_catalog.now(),
      cancellation_reason = 'Automatically cancelled after 30 minutes without confirmed payment',
      updated_at = pg_catalog.now()
  WHERE o.status = 'pending'
    AND o.payment_status IS DISTINCT FROM 'paid'
    AND o.payment_status IS DISTINCT FROM 'refunded'
    AND o.auto_cancel_at IS NOT NULL
    AND o.auto_cancel_at <= pg_catalog.now();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

-- Give already-open unpaid orders a fresh 30-minute grace period from rollout.
UPDATE public.orders
SET auto_cancel_at = pg_catalog.now() + interval '30 minutes',
    updated_at = pg_catalog.now()
WHERE status = 'pending'
  AND payment_status IS DISTINCT FROM 'paid'
  AND payment_status IS DISTINCT FROM 'refunded'
  AND auto_cancel_at IS NOT NULL;
