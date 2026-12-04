-- Make affiliate payout completion validate the requested currency.
-- USD payout batches must be reconciled against amount_usd, not amount_ngn.

CREATE OR REPLACE FUNCTION public.complete_affiliate_payout(
  p_request_id uuid,
  p_status text,
  p_reference text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_request public.affiliate_payout_requests%rowtype;
  v_batch_total_ngn bigint;
  v_batch_total_usd numeric(12,2);
  v_batch_count bigint;
  v_mismatched_currency_count bigint;
BEGIN
  IF NOT (SELECT public.is_noble_admin()) THEN
    RAISE EXCEPTION 'Administrator access required.';
  END IF;

  IF p_status NOT IN ('approved','processing','paid','rejected') THEN
    RAISE EXCEPTION 'Invalid payout status.';
  END IF;

  IF p_status = 'paid'
     AND NULLIF(pg_catalog.btrim(COALESCE(p_reference,'')), '') IS NULL THEN
    RAISE EXCEPTION 'A payment reference is required before marking a payout paid.';
  END IF;

  SELECT *
    INTO v_request
    FROM public.affiliate_payout_requests
   WHERE id = p_request_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payout request not found.';
  END IF;

  IF v_request.status IN ('paid','rejected') THEN
    RAISE EXCEPTION 'This payout request has already been closed.';
  END IF;

  IF p_status = 'paid' THEN
    SELECT
      count(*),
      count(*) FILTER (WHERE currency IS DISTINCT FROM v_request.currency),
      COALESCE(sum(amount_ngn),0),
      COALESCE(sum(amount_usd),0)
    INTO
      v_batch_count,
      v_mismatched_currency_count,
      v_batch_total_ngn,
      v_batch_total_usd
    FROM public.affiliate_earnings
    WHERE payout_request_id = p_request_id
      AND status = 'requested';

    IF v_batch_count = 0 OR v_mismatched_currency_count > 0 THEN
      RAISE EXCEPTION 'This payout batch is empty or contains earnings in a different currency.';
    END IF;

    IF v_request.currency = 'USD' THEN
      IF v_batch_total_usd <> v_request.amount_usd OR v_batch_total_usd <= 0 THEN
        RAISE EXCEPTION 'This USD payout batch has changed or is on hold. Review the affiliate earnings before marking it paid.';
      END IF;
    ELSIF v_request.currency = 'NGN' THEN
      IF v_batch_total_ngn <> v_request.amount_ngn OR v_batch_total_ngn <= 0 THEN
        RAISE EXCEPTION 'This NGN payout batch has changed or is on hold. Review the affiliate earnings before marking it paid.';
      END IF;
    ELSE
      RAISE EXCEPTION 'This payout request has an unsupported currency.';
    END IF;
  END IF;

  UPDATE public.affiliate_payout_requests
     SET status = p_status,
         payout_reference = COALESCE(NULLIF(pg_catalog.btrim(p_reference),''), payout_reference),
         admin_note = COALESCE(NULLIF(pg_catalog.btrim(p_note),''), admin_note),
         updated_at = now(),
         paid_at = CASE WHEN p_status = 'paid' THEN now() ELSE paid_at END
   WHERE id = p_request_id;

  IF p_status = 'paid' THEN
    UPDATE public.affiliate_earnings
       SET status = 'paid',
           paid_at = now()
     WHERE payout_request_id = p_request_id
       AND status = 'requested';
  ELSIF p_status = 'rejected' THEN
    UPDATE public.affiliate_earnings
       SET status = 'available',
           payout_request_id = NULL
     WHERE payout_request_id = p_request_id
       AND status = 'requested';
  END IF;

  RETURN true;
END;
$function$;
