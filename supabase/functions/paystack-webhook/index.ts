import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyPaystackSignature } from "./paystack-signature.ts";

const decoder = new TextDecoder();

async function notifySellersOfPaidOrder(orderId: string, supabaseUrl: string) {
  try {
    let serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!serviceKey) {
      try { serviceKey = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? ""; } catch { /* missing legacy key */ }
    }
    if (!serviceKey) return;
    const response = await fetch(supabaseUrl + "/functions/v1/noble-push-notify", {
      method: "POST",
      headers: { "Authorization": "Bearer " + serviceKey, "apikey": serviceKey, "Content-Type": "application/json" },
      body: JSON.stringify({ event_type: "order_paid", entity_id: orderId }),
    });
    if (!response.ok) console.warn("Seller order push notification returned:", response.status);
  } catch (error) {
    console.warn("Seller order push notification failed:", error);
  }
}


function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);

  let rawBody: Uint8Array;
  try {
    rawBody = new Uint8Array(await req.arrayBuffer());
  } catch {
    return respond({ error: "Could not read webhook body." }, 400);
  }

  try {
    if (!(await verifyPaystackSignature(
      req.headers,
      rawBody,
      [
        Deno.env.get("PAYSTACK_WEBHOOK_SECRET"),
        Deno.env.get("PAYSTACK_WEBHOOK_SECRET_PREVIOUS"),
      ].filter((secret): secret is string => Boolean(secret)),
      Deno.env.get("PAYSTACK_SECRET_KEY"),
    ))) {
      return respond({ error: "Invalid Paystack webhook signature." }, 401);
    }
  } catch (error) {
    console.error("Paystack webhook signature verification failed:", error);
    return respond({ error: "Webhook signature verification is temporarily unavailable." }, 503);
  }

  let event: any;
  try {
    event = JSON.parse(decoder.decode(rawBody));
  } catch {
    return respond({ error: "Invalid webhook JSON." }, 400);
  }

  if (event?.event !== "charge.success") {
    return respond({ received: true, ignored: true });
  }

  const reference = String(event?.data?.reference ?? "").trim();
  if (!/^NOBLE-[0-9a-f]{32}-[0-9a-f]{16}$/i.test(reference)) {
    console.error("Paystack success webhook contained an invalid Noble reference.");
    return respond({ received: true, ignored: true });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY");
  let serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  // Backward compatibility with Noble's earlier custom secret format.
  if (!serviceKey) {
    const rawKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (rawKeys) {
      try { serviceKey = JSON.parse(rawKeys).default ?? ""; } catch { /* invalid legacy secret */ }
    }
  }
  if (!supabaseUrl || !serviceKey || !paystackSecret) {
    console.error("Paystack webhook is missing Supabase or Paystack configuration.");
    return respond({ error: "Payment confirmation is not configured." }, 503);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: transaction, error: transactionError } = await admin
    .from("payment_transactions")
    .select("id,order_id,buyer_id,amount_ngn,currency,status,provider_reference")
    .eq("provider", "paystack")
    .eq("provider_reference", reference)
    .maybeSingle();

  if (transactionError) {
    console.error("Could not load Noble payment transaction:", transactionError);
    return respond({ error: "Payment record lookup failed. Paystack should retry." }, 500);
  }
  if (!transaction) {
    console.error("Paystack webhook reference was not found in Noble:", reference);
    return respond({ received: true, ignored: true });
  }
  if (transaction.status === "successful") {
    return respond({ received: true, duplicate: true });
  }
  if (transaction.status === "refunded") {
    return respond({ received: true, duplicate: true, already_refunded: true });
  }
  if (transaction.status === "awaiting_verification") {
    return respond({ received: true, duplicate: true, needs_review: true });
  }

  let verifyResponse: Response;
  try {
    verifyResponse = await fetch(
      "https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference),
      { headers: { Authorization: "Bearer " + paystackSecret } },
    );
  } catch (error) {
    console.error("Paystack transaction verification request failed:", error);
    return respond({ error: "Paystack verification is temporarily unavailable." }, 503);
  }

  const verifyResult = await verifyResponse.json().catch(() => null);
  const payment = verifyResult?.data;
  if (!verifyResponse.ok || !verifyResult?.status || !payment) {
    console.error("Paystack did not return a verifiable transaction:", verifyResult);
    return respond({ error: "Paystack verification is temporarily unavailable." }, 503);
  }

  const expectedKobo = Number(transaction.amount_ngn) * 100;
  if (payment.status !== "success") {
    console.error("Paystack reported a non-success status for a charge.success event:", payment.status);
    return respond({ error: "Paystack has not confirmed final success yet." }, 503);
  }
  if (
    payment.reference !== reference ||
    payment.currency !== "NGN" ||
    transaction.currency !== "NGN" ||
    !Number.isSafeInteger(expectedKobo) ||
    Number(payment.amount) !== expectedKobo
  ) {
    console.error("Paystack webhook payment did not match Noble's expected transaction:", {
      reference,
      paymentStatus: payment.status,
      currency: payment.currency,
      amount: payment.amount,
      expectedKobo,
    });
    return respond({ received: true, needs_review: true });
  }

  const feeKobo = payment.fees === null || payment.fees === undefined ? Number.NaN : Number(payment.fees);
  if (!Number.isSafeInteger(feeKobo) || feeKobo < 0) {
    console.error("Paystack verified the payment but did not return a valid processing fee:", reference);
    return respond({ error: "Paystack processing fee is not available yet. Paystack should retry." }, 503);
  }

  const { data: confirmed, error: confirmError } = await admin.rpc(
    "confirm_paystack_payment_with_fee",
    {
      p_reference: reference,
      p_amount_kobo: Number(payment.amount),
      p_processing_fee_kobo: feeKobo,
    },
  );

  if (confirmError || confirmed !== true) {
    console.error("Noble could not confirm verified Paystack payment:", confirmError);
    return respond({ error: "Verified payment confirmation failed. Paystack should retry." }, 500);
  }

  const { data: finalOrder, error: finalOrderError } = await admin
    .from("orders")
    .select("status,payment_status")
    .eq("id", transaction.order_id)
    .maybeSingle();
  if (finalOrderError || !finalOrder) {
    console.error("Could not confirm final Noble order state after Paystack verification:", finalOrderError);
    return respond({ error: "Order state confirmation failed. Paystack should retry." }, 500);
  }
  if (finalOrder.status === "cancelled" || finalOrder.status === "refunded") {
    console.error("Verified Paystack payment requires manual refund/reconciliation for a closed order:", reference);
    return respond({ received: true, needs_review: true, reason: "order_closed" });
  }
  if (finalOrder.payment_status !== "paid") {
    console.error("Verified Paystack payment requires manual stock/order review:", reference);
    return respond({ received: true, needs_review: true, reason: "inventory_or_fulfilment_review" });
  }

  await notifySellersOfPaidOrder(transaction.order_id, supabaseUrl);
  return respond({ received: true, confirmed: true });
});
