import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders = {
  "Access-Control-Allow-Origin": "https://noblemarketplace.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
async function getContext(req: Request) {
  const match = (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error("AUTH_REQUIRED");
  const url = Deno.env.get("SUPABASE_URL");
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (!url || !raw) throw new Error("SUPABASE_NOT_CONFIGURED");
  const keys = JSON.parse(raw);
  const key = keys.default;
  if (!key) throw new Error("SUPABASE_NOT_CONFIGURED");
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await admin.auth.getUser(match[1]);
  if (error || !data.user) throw new Error("AUTH_REQUIRED");
  return { admin, user: data.user };
}
function errorResponse(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "AUTH_REQUIRED") return respond({ error: "Please sign in again before continuing." }, 401);
  if (code === "SUPABASE_NOT_CONFIGURED") return respond({ error: "Payment service is not fully configured yet. Your order has not been charged." }, 503);
  return respond({ error: "We couldn't process this payment request. Please try again." }, 500);
}
const allowedOrigins = new Set([
  "https://noblemarketplace.github.io",
  "https://noble-marketplace-preview-git-feature-8f1b6f-noble-marketplace.vercel.app",
  "https://noble-marketplace-preview.vercel.app",
]);
const handler = async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && !allowedOrigins.has(origin)) return respond({ error: "Origin not allowed." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  try {
    const { admin, user } = await getContext(req);
    const secret = Deno.env.get("PAYSTACK_SECRET_KEY");
    if (!secret) return respond({ error: "Paystack is not configured yet. Your order remains unpaid; no money has been collected." }, 503);
    const payload = await req.json();
    const orderId = String(payload?.order_id ?? "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) return respond({ error: "Invalid order reference." }, 400);
    const { data: initialOrder, error: orderError } = await admin.from("orders").select("id,buyer_id,total_ngn,payment_status,status").eq("id", orderId).eq("buyer_id", user.id).maybeSingle();
    if (orderError || !initialOrder) return respond({ error: "We couldn't find this order in your account." }, 404);
    let order = initialOrder;
    if (order.status === "cancelled" || order.status === "refunded" || order.payment_status === "paid") return respond({ error: "This order cannot be paid again." }, 409);
    if (!user.email) return respond({ error: "Add and verify an email address to continue with Paystack." }, 400);

    const { data: existingTx, error: existingError } = await admin.from("payment_transactions")
      .select("id,provider_reference,amount_ngn,currency,status,authorization_url")
      .eq("order_id", order.id).eq("buyer_id", user.id).eq("provider", "paystack")
      .eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (existingError) return respond({ error: "We couldn't check your previous payment attempt. Please try again." }, 500);
    if (existingTx) {
      const priorResponse = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(existingTx.provider_reference), {
        headers: { Authorization: "Bearer " + secret }
      });
      const priorResult = await priorResponse.json().catch(() => null);
      const priorPayment = priorResult?.data;
      if (!priorResponse.ok || !priorResult?.status || !priorPayment) {
        return respond({ error: "We couldn't check your previous payment attempt. Please try again shortly." }, 502);
      }
      const expectedPriorKobo = Number(existingTx.amount_ngn) * 100;
      if (priorPayment.status === "success" && priorPayment.reference === existingTx.provider_reference &&
          priorPayment.currency === "NGN" && Number(priorPayment.amount) === expectedPriorKobo) {
        const priorFeeKobo = priorPayment.fees === null || priorPayment.fees === undefined
          ? Number.NaN
          : Number(priorPayment.fees);
        if (!Number.isSafeInteger(priorFeeKobo) || priorFeeKobo < 0) {
          return respond({ error: "Paystack has not returned a valid processing fee yet. Please retry shortly." }, 503);
        }
        const { error: confirmError } = await admin.rpc("confirm_paystack_payment_with_fee", {
          p_reference: existingTx.provider_reference,
          p_amount_kobo: expectedPriorKobo,
          p_processing_fee_kobo: priorFeeKobo
        });
        if (confirmError) return respond({ error: "Payment was received but order confirmation needs a retry. Contact Noble support with reference " + existingTx.provider_reference + "." }, 500);
        const { data: finalOrder, error: finalOrderError } = await admin
          .from("orders").select("status,payment_status").eq("id", order.id).maybeSingle();
        if (finalOrderError || !finalOrder) {
          return respond({ error: "Payment was received but Noble could not confirm the final order state. Contact support with reference " + existingTx.provider_reference + "." }, 500);
        }
        if (finalOrder.status === "cancelled" || finalOrder.status === "refunded") {
          return respond({
            success: false,
            paid: false,
            needs_review: true,
            error: "Paystack received this payment after the order had closed. Noble has recorded it for manual refund/reconciliation. Contact support with reference " + existingTx.provider_reference + "."
          }, 409);
        }
        return respond({ success: true, paid: true, order_id: order.id });
      }
      if (priorPayment.status === "pending" && existingTx.authorization_url) {
        return respond({ success: true, authorization_url: existingTx.authorization_url, reference: existingTx.provider_reference });
      }
      if (priorPayment.status === "failed" || priorPayment.status === "abandoned") {
        await admin.from("payment_transactions").update({ status: "failed" }).eq("id", existingTx.id);
        await admin.from("orders").update({
          payment_status: "pending", payment_method: null, payment_reference: null, updated_at: new Date().toISOString()
        }).eq("id", order.id).eq("buyer_id", user.id).eq("payment_status", "processing");
      } else {
        return respond({ error: "A previous payment is still being processed. Please wait and check My Orders again." }, 409);
      }
    }

    // Refresh the order state after recovering any failed prior attempt.
    const { data: currentOrder, error: currentOrderError } = await admin.from("orders")
      .select("id,buyer_id,total_ngn,payment_status,status")
      .eq("id", order.id).eq("buyer_id", user.id).maybeSingle();
    if (currentOrderError || !currentOrder) {
      return respond({ error: "We couldn't refresh this order before payment. Please try again." }, 500);
    }
    order = currentOrder;
    if (order.status !== "pending" || order.payment_status !== "pending") {
      return respond({ error: "This order is already being processed or has changed. Refresh My Orders before trying again." }, 409);
    }

    // A buyer may only have one live Paystack attempt across all orders.
    const { data: otherPendingTx, error: otherPendingError } = await admin.from("payment_transactions")
      .select("id,order_id")
      .eq("buyer_id", user.id).eq("provider", "paystack").eq("status", "pending")
      .neq("order_id", order.id).limit(1).maybeSingle();
    if (otherPendingError) {
      return respond({ error: "We couldn't check another payment in progress. Please try again." }, 500);
    }
    if (otherPendingTx) {
      return respond({ error: "Another Paystack payment is already in progress for your account. Complete or cancel it before paying for another order." }, 409);
    }

    // Recalculate the first-purchase discount immediately before payment. If another
    // order has already been paid, any discount reserved on this order is removed.
    const { error: incentiveError } = await admin.rpc("apply_order_incentives", {
      p_order_id: order.id,
      p_buyer_id: user.id,
      p_affiliate_click_token: null
    });
    if (incentiveError) {
      return respond({ error: "We couldn't recheck your first-purchase discount. No payment has been started; please try again." }, 409);
    }
    const { data: refreshedOrder, error: refreshedOrderError } = await admin.from("orders")
      .select("id,buyer_id,total_ngn,payment_status,status")
      .eq("id", order.id).eq("buyer_id", user.id).maybeSingle();
    if (refreshedOrderError || !refreshedOrder) {
      return respond({ error: "We couldn't refresh your order total before payment. Please try again." }, 500);
    }
    order = refreshedOrder;
    if (order.status !== "pending" || order.payment_status !== "pending") {
      return respond({ error: "This order changed before payment could start. No payment was started." }, 409);
    }
    const amountNgn = Number(order.total_ngn);
    if (!Number.isSafeInteger(amountNgn) || amountNgn <= 0) {
      return respond({ error: "This order has an invalid payment amount." }, 400);
    }

    // Re-check seller acceptance immediately before opening a new Paystack session.
    // Existing successful/in-flight attempts above are handled first so a buyer who
    // has already paid is never left without an order-confirmation attempt.
    const { data: orderItems, error: itemCheckError } = await admin.from("order_items")
      .select("seller_id")
      .eq("order_id", order.id);
    if (itemCheckError || !orderItems?.length) {
      return respond({ error: "We couldn't verify the sellers for this order. Please try again." }, 500);
    }
    const sellerIds = [...new Set(orderItems.map((item: { seller_id: string | null }) => item.seller_id).filter((id): id is string => Boolean(id)))];
    if (!sellerIds.length || sellerIds.length !== new Set(orderItems.map((item: { seller_id: string | null }) => item.seller_id)).size) {
      return respond({ error: "This order contains a seller account that is not ready to receive payments. Please contact Noble support." }, 409);
    }
    const { data: acceptedAgreements, error: agreementError } = await admin.from("seller_fee_agreements")
      .select("user_id")
      .in("user_id", sellerIds)
      .eq("terms_version", "2026-12-04-v1");
    if (agreementError) {
      return respond({ error: "We couldn't verify seller settlement acceptance. Please try again." }, 500);
    }
    const acceptedSellerIds = new Set((acceptedAgreements || []).map((agreement: { user_id: string }) => agreement.user_id));
    if (sellerIds.some((sellerId) => !acceptedSellerIds.has(sellerId))) {
      return respond({
        error: "One or more sellers have not completed Noble's seller settlement agreement yet. No new payment has been started. Please remove the affected item or contact Noble support."
      }, 409);
    }

    const reference = "NOBLE-" + order.id.replaceAll("-", "") + "-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const { data: transaction, error: insertError } = await admin.from("payment_transactions").insert({
      order_id: order.id, buyer_id: user.id, provider: "paystack", provider_reference: reference,
      amount_ngn: amountNgn, currency: "NGN", status: "pending"
    }).select("id").single();
    if (insertError || !transaction) {
      const { data: racedTx } = await admin.from("payment_transactions")
        .select("provider_reference,authorization_url")
        .eq("order_id", order.id).eq("buyer_id", user.id).eq("provider", "paystack")
        .eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (racedTx?.authorization_url) {
        return respond({ success: true, authorization_url: racedTx.authorization_url, reference: racedTx.provider_reference });
      }
      const { data: buyerRacedTx } = await admin.from("payment_transactions")
        .select("id,order_id")
        .eq("buyer_id", user.id).eq("provider", "paystack").eq("status", "pending")
        .neq("order_id", order.id).limit(1).maybeSingle();
      if (buyerRacedTx) {
        return respond({ error: "Another Paystack payment is already in progress for your account. Complete or cancel it before paying for another order." }, 409);
      }
      return respond({ error: "A payment attempt is already being prepared. Please wait a moment and try again." }, 409);
    }
    const callbackUrl = "https://noblemarketplace.github.io/Noble-marketplace/payment-callback.html";
    const paystackResponse = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email, amount: amountNgn * 100, currency: "NGN", reference, callback_url: callbackUrl, metadata: { order_id: order.id, buyer_id: user.id, platform: "Noble Marketplace" } })
    });
    const result = await paystackResponse.json().catch(() => null);
    if (!paystackResponse.ok || !result?.status || !result?.data?.authorization_url) {
      await admin.from("payment_transactions").update({ status: "failed" }).eq("provider", "paystack").eq("provider_reference", reference);
      return respond({ error: "Paystack could not start the payment. Your order remains unpaid." }, 502);
    }
    const { error: urlError } = await admin.from("payment_transactions")
      .update({ authorization_url: result.data.authorization_url })
      .eq("id", transaction.id);
    if (urlError) {
      await admin.from("payment_transactions").update({ status: "failed" }).eq("id", transaction.id);
      return respond({ error: "We couldn't save your secure payment link. Please try again." }, 500);
    }
    const { data: processingOrder, error: processingError } = await admin.from("orders")
      .update({
        payment_method: "paystack",
        payment_reference: reference,
        payment_status: "processing",
        updated_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .eq("buyer_id", user.id)
      .eq("status", "pending")
      .eq("payment_status", "pending")
      .select("id")
      .maybeSingle();
    if (processingError || !processingOrder) {
      await admin.from("payment_transactions")
        .update({ status: "failed" })
        .eq("id", transaction.id)
        .eq("status", "pending");
      return respond({
        error: "This order changed before payment could start. No payment link was issued. Please refresh your orders and try again."
      }, 409);
    }
    return respond({ success: true, authorization_url: result.data.authorization_url, reference });
  } catch (error) { return errorResponse(error); }
};
Deno.serve(async (req: Request) => {
  const response = await handler(req);
  const origin = req.headers.get("Origin") ?? "";
  const headers = new Headers(response.headers);
  if (allowedOrigins.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
});