import { createClient } from "npm:@supabase/supabase-js@2";
const ALLOWED_ORIGINS = new Set([
  "https://noblemarketplace.github.io",
  "https://noble-marketplace-preview.vercel.app",
]);

function makeCorsHeaders(origin: string) {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function respond(req: Request, body: unknown, status = 200) {
  const origin = req.headers.get("Origin") ?? "";
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...makeCorsHeaders(origin), "Content-Type": "application/json" },
  });
}
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
async function getContext(req: Request) {
  const match = (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error("AUTH_REQUIRED");
  const url = Deno.env.get("SUPABASE_URL");
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  // Backward compatibility with Noble's earlier custom secret format.
  if (!key) {
    const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (raw) {
      try { key = JSON.parse(raw).default ?? ""; } catch { /* invalid legacy secret */ }
    }
  }
  if (!url || !key) throw new Error("SUPABASE_NOT_CONFIGURED");
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await admin.auth.getUser(match[1]);
  if (error || !data.user) throw new Error("AUTH_REQUIRED");
  return { admin, user: data.user };
}
function errorResponse(error: unknown, req: Request) {
  const code = error instanceof Error ? error.message : "";
  if (code === "AUTH_REQUIRED") return respond(req, { error: "Please sign in again before continuing." }, 401);
  if (code === "SUPABASE_NOT_CONFIGURED") return respond(req, { error: "Payment service is not fully configured yet. Your order has not been charged." }, 503);
  return respond(req, { error: "We couldn't process this payment request. Please try again." }, 500);
}
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && !ALLOWED_ORIGINS.has(origin)) return respond(req, { error: "Origin not allowed." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: makeCorsHeaders(origin) });
  if (req.method !== "POST") return respond(req, { error: "Method not allowed." }, 405);
  try {
    const { admin, user } = await getContext(req);
    const secret = Deno.env.get("PAYSTACK_SECRET_KEY");
    if (!secret) return respond(req, { error: "Paystack is not configured yet. Your order remains unpaid; no money has been collected." }, 503);
    const payload = await req.json();
    const orderId = String(payload?.order_id ?? "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) return respond(req, { error: "Invalid order reference." }, 400);
    const { data: order, error: orderError } = await admin.from("orders").select("id,buyer_id,total_ngn,payment_status,status").eq("id", orderId).eq("buyer_id", user.id).maybeSingle();
    if (orderError || !order) return respond(req, { error: "We couldn't find this order in your account." }, 404);
    if (order.status === "cancelled" || order.status === "refunded" || order.payment_status === "paid") return respond(req, { error: "This order cannot be paid again." }, 409);

    const { data: reviewTx, error: reviewTxError } = await admin.from("payment_transactions")
      .select("provider_reference")
      .eq("order_id", order.id)
      .eq("buyer_id", user.id)
      .eq("provider", "paystack")
      .eq("status", "awaiting_verification")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (reviewTxError) return respond(req, { error: "We couldn't check the previous payment status. Please contact Noble support before trying again." }, 500);
    if (reviewTx) return respond(req, {
      error: "Paystack recorded a payment that needs manual review. Do not pay again. Contact Noble support with reference " + reviewTx.provider_reference + ".",
      needs_review: true,
      reference: reviewTx.provider_reference,
    }, 409);
    const amountNgn = Number(order.total_ngn);
    if (!Number.isSafeInteger(amountNgn) || amountNgn <= 0) return respond(req, { error: "This order has an invalid payment amount." }, 400);
    if (!user.email) return respond(req, { error: "Add and verify an email address to continue with Paystack." }, 400);

    const { data: existingTx, error: existingError } = await admin.from("payment_transactions")
      .select("id,provider_reference,amount_ngn,currency,status,authorization_url")
      .eq("order_id", order.id).eq("buyer_id", user.id).eq("provider", "paystack")
      .eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (existingError) return respond(req, { error: "We couldn't check your previous payment attempt. Please try again." }, 500);
    if (existingTx) {
      const priorResponse = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(existingTx.provider_reference), {
        headers: { Authorization: "Bearer " + secret }
      });
      const priorResult = await priorResponse.json().catch(() => null);
      const priorPayment = priorResult?.data;
      if (!priorResponse.ok || !priorResult?.status || !priorPayment) {
        return respond(req, { error: "We couldn't check your previous payment attempt. Please try again shortly." }, 502);
      }
      const expectedPriorKobo = Number(existingTx.amount_ngn) * 100;
      if (priorPayment.status === "success" && priorPayment.reference === existingTx.provider_reference &&
          priorPayment.currency === "NGN" && Number(priorPayment.amount) === expectedPriorKobo) {
        const { error: confirmError } = await admin.rpc("confirm_paystack_payment", {
          p_reference: existingTx.provider_reference, p_amount_kobo: expectedPriorKobo
        });
        if (confirmError) return respond(req, { error: "Payment was received but order confirmation needs a retry. Contact Noble support with reference " + existingTx.provider_reference + "." }, 500);
        return respond(req, { success: true, paid: true, order_id: order.id });
      }
      if (priorPayment.status === "pending" && existingTx.authorization_url) {
        return respond(req, { success: true, authorization_url: existingTx.authorization_url, reference: existingTx.provider_reference });
      }
      if (priorPayment.status === "failed" || priorPayment.status === "abandoned") {
        await admin.from("payment_transactions").update({ status: "failed" }).eq("id", existingTx.id);
        await admin.from("orders").update({
          payment_status: "pending", payment_method: null, payment_reference: null, updated_at: new Date().toISOString()
        }).eq("id", order.id).eq("buyer_id", user.id).eq("payment_status", "processing");
      } else {
        return respond(req, { error: "A previous payment is still being processed. Please wait and check My Orders again." }, 409);
      }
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
        return respond(req, { success: true, authorization_url: racedTx.authorization_url, reference: racedTx.provider_reference });
      }
      return respond(req, { error: "A payment attempt is already being prepared. Please wait a moment and try again." }, 409);
    }
    const callbackOrigin = ALLOWED_ORIGINS.has(origin)
      ? origin
      : "https://noble-marketplace-preview.vercel.app";
    const callbackPath = callbackOrigin === "https://noblemarketplace.github.io"
      ? "/Noble-marketplace/payment-callback.html"
      : "/payment-callback.html";
    const callbackUrl = callbackOrigin + callbackPath;
    const paystackResponse = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email, amount: amountNgn * 100, currency: "NGN", reference, callback_url: callbackUrl, metadata: { order_id: order.id, buyer_id: user.id, platform: "Noble Marketplace" } })
    });
    const result = await paystackResponse.json().catch(() => null);
    if (!paystackResponse.ok || !result?.status || !result?.data?.authorization_url) {
      await admin.from("payment_transactions").update({ status: "failed" }).eq("provider", "paystack").eq("provider_reference", reference);
      return respond(req, { error: "Paystack could not start the payment. Your order remains unpaid." }, 502);
    }
    const { error: urlError } = await admin.from("payment_transactions")
      .update({ authorization_url: result.data.authorization_url })
      .eq("id", transaction.id);
    if (urlError) {
      await admin.from("payment_transactions").update({ status: "failed" }).eq("id", transaction.id);
      return respond(req, { error: "We couldn't save your secure payment link. Please try again." }, 500);
    }
    await admin.from("orders").update({ payment_method: "paystack", payment_reference: reference, payment_status: "processing", updated_at: new Date().toISOString() }).eq("id", order.id).eq("buyer_id", user.id);
    return respond(req, { success: true, authorization_url: result.data.authorization_url, reference });
  } catch (error) { return errorResponse(error, req); }
});