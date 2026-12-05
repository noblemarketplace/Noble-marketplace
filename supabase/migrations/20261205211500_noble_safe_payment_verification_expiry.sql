-- Protect Paystack attempts while provider verification is unresolved.
-- Ordinary unpaid orders retain the existing 30-minute automatic cancellation.
-- A processing Paystack attempt gets up to 24 hours from its latest attempt to
-- receive a verified result. Confirmed/awaiting-verification transactions are
-- never automatically cancelled; they require payment reconciliation instead.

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
      cancellation_reason = CASE
        WHEN o.payment_status = 'processing'
          THEN 'Automatically cancelled after Paystack payment verification remained unresolved for 24 hours'
        ELSE 'Automatically cancelled after 30 minutes without confirmed payment'
      END,
      updated_at = pg_catalog.now()
  WHERE o.status = 'pending'
    AND o.payment_status IS DISTINCT FROM 'paid'
    AND o.payment_status IS DISTINCT FROM 'refunded'
    AND o.auto_cancel_at IS NOT NULL
    AND o.auto_cancel_at <= pg_catalog.now()
    -- Do not cancel an order while its latest Paystack attempt is still inside
    -- the 24-hour verification window, or while a successful/charge-received
    -- transaction is awaiting reconciliation.
    AND (
      o.payment_status IS DISTINCT FROM 'processing'
      OR NOT EXISTS (
        SELECT 1
        FROM public.payment_transactions t
        WHERE t.order_id = o.id
          AND t.provider = 'paystack'
      )
      OR EXISTS (
        SELECT 1
        FROM public.payment_transactions latest
        WHERE latest.id = (
          SELECT t.id
          FROM public.payment_transactions t
          WHERE t.order_id = o.id
            AND t.provider = 'paystack'
          ORDER BY t.created_at DESC, t.id DESC
          LIMIT 1
        )
          AND (
            latest.status = 'failed'
            OR (
              latest.status = 'pending'
              AND latest.created_at <= pg_catalog.now() - interval '24 hours'
            )
          )
      )
    )
    -- A verified success or a charge needing manual reconciliation must never
    -- be cancelled by this expiry worker.
    AND NOT EXISTS (
      SELECT 1
      FROM public.payment_transactions latest
      WHERE latest.id = (
        SELECT t.id
        FROM public.payment_transactions t
        WHERE t.order_id = o.id
          AND t.provider = 'paystack'
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT 1
      )
        AND latest.status IN ('successful', 'awaiting_verification')
    );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
