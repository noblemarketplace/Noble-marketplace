
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS auto_cancel_at timestamptz;

CREATE OR REPLACE FUNCTION public.set_order_auto_cancel_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.auto_cancel_at := COALESCE(NEW.created_at, now()) + interval '24 hours';
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS set_order_auto_cancel_deadline ON public.orders;
CREATE TRIGGER set_order_auto_cancel_deadline
BEFORE INSERT ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.set_order_auto_cancel_deadline();

CREATE OR REPLACE FUNCTION public.cancel_expired_unpaid_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.orders AS o
  SET status = 'cancelled',
      cancelled_at = now(),
      cancellation_reason = 'Automatically cancelled after 24 hours without payment',
      updated_at = now()
  WHERE o.status = 'pending'
    AND o.payment_status <> 'paid'
    AND o.auto_cancel_at IS NOT NULL
    AND o.auto_cancel_at <= now();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_expired_unpaid_orders() FROM PUBLIC, anon, authenticated;
