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
      cancellation_reason = 'Automatically cancelled after 24 hours without confirmed payment',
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
