import { createClient } from "npm:@supabase/supabase-js@2";
const ALLOWED_ORIGINS = new Set([
  "https://noblemarketplace.name.ng",
  "https://www.noblemarketplace.name.ng",
  "https://noblemarketplace.github.io",
  "https://noble-marketplace-preview.vercel.app",
]);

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
  if (code === "SUPABASE_NOT_CONFIGURED") return respond(req, { error: "Payment verification is temporarily unavailable. Check My Orders or contact Noble support before trying to pay again." }, 503);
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
    if (!secret) return respond(req, { error: "Paystack is not configured yet. No payment can be verified." }, 503);
    const payload = await req.json();
    const reference = String(payload?.reference ?? "").trim();
    if (!/^NOBLE-[0-9a-f]{32}-[0-9a-f]{16}$/i.test(reference)) return respond(req, { error: "Invalid payment reference." }, 400);
    const { data: tx, error: txError } = await admin.from("payment_transactions")
      .select("id,order_id,buyer_id,amount_ngn,currency,status,provider_reference")
      .eq("provider", "paystack").eq("provider_reference", reference).eq("buyer_id", user.id).maybeSingle();
    if (txError || !tx) return respond(req, { error: "We couldn't find this payment in your account." }, 404);
    if (tx.status === "successful") return respond(req, { success: true, paid: true, order_id: tx.order_id });
    if (tx.status === "refunded") {
      return respond(req, { error: "This payment has already been refunded.", refunded: true, order_id: tx.order_id }, 409);
    }
    if (tx.status === "awaiting_verification") {
      return respond(req, { error: "This payment is under manual review because its order was already closed.", needs_review: true, order_id: tx.order_id }, 409);
    }
    const verifyResponse = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
      headers: { Authorization: "Bearer " + secret }
    });
    const result = await verifyResponse.json().catch(() => null);
    const payment = result?.data;
    if (!verifyResponse.ok || !result?.status || !payment) return respond(req, { error: "Paystack could not verify this payment yet. Please check your orders again shortly." }, 502);
    const expectedKobo = Number(tx.amount_ngn) * 100;
    if (payment.status !== "success") {
      if (payment.status === "failed" || payment.status === "abandoned") {
        await admin.from("payment_transactions").update({ status: "failed" }).eq("id", tx.id).eq("status", "pending");
        await admin.from("orders").update({
          payment_status: "pending", payment_method: null, payment_reference: null, updated_at: new Date().toISOString()
        }).eq("id", tx.order_id).eq("buyer_id", user.id).eq("status", "pending").eq("payment_status", "processing");
      }
      return respond(req, { error: "Payment has not been confirmed. Your order is still unpaid." }, 402);
    }
    if (
      payment.reference !== reference ||
      payment.currency !== "NGN" ||
      tx.currency !== "NGN" ||
      !Number.isSafeInteger(expectedKobo) ||
      Number(payment.amount) !== expectedKobo
    ) {
      return respond(req, {
        error: "Paystack's successful payment details do not match this order. Please contact Noble support with reference " + reference + "."
      }, 409);
    }
    const feeKobo = payment.fees === null || payment.fees === undefined ? Number.NaN : Number(payment.fees);
    if (!Number.isSafeInteger(feeKobo) || feeKobo < 0) {
      return respond(req, { error: "Paystack has not returned a valid processing fee yet. Please retry shortly." }, 503);
    }
    const { data: confirmed, error: confirmError } = await admin.rpc("confirm_paystack_payment_with_fee", {
      p_reference: reference,
      p_amount_kobo: expectedKobo,
      p_processing_fee_kobo: feeKobo
    });
    if (confirmError || confirmed !== true) return respond(req, { error: "Payment was received but order confirmation needs a retry. Please contact Noble support with reference " + reference + "." }, 500);
    const { data: finalOrder, error: finalOrderError } = await admin
      .from("orders").select("status,payment_status").eq("id", tx.order_id).maybeSingle();
    if (finalOrderError || !finalOrder) {
      return respond(req, { error: "Payment was received but Noble could not confirm the final order state. Please contact support with reference " + reference + "." }, 500);
    }
    if (finalOrder.status === "cancelled" || finalOrder.status === "refunded") {
      return respond(req, {
        success: false,
        paid: false,
        needs_review: true,
        error: "Paystack received this payment after the order had closed. Noble has recorded it for manual refund/reconciliation. Contact support with reference " + reference + "."
      }, 409);
    }
    if (finalOrder.payment_status === "paid") await notifySellersOfPaidOrder(tx.order_id, url!);
    return respond(req, { success: true, paid: true, order_id: tx.order_id });
  } catch (error) { return errorResponse(error, req); }
});