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
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && origin !== "https://noblemarketplace.github.io") return respond({ error: "Origin not allowed." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  try {
    const match = (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i);
    if (!match) return respond({ error: "Please sign in before placing an order." }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
    const secret = raw ? JSON.parse(raw).default : null;
    if (!url || !secret) return respond({ error: "Order service is not configured." }, 503);
    const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: auth, error: authError } = await admin.auth.getUser(match[1]);
    if (authError || !auth.user) return respond({ error: "Your sign-in session has expired. Please sign in again." }, 401);
    const payload = await req.json();
    const delivery = payload?.delivery;
    const items = payload?.items;
    if (!delivery || !Array.isArray(items) || items.length < 1 || items.length > 20) return respond({ error: "Your cart or delivery details are incomplete." }, 400);
    const clean = items.map((item: any) => ({ product_id: String(item?.product_id ?? ""), quantity: Number(item?.quantity) }));
    if (clean.some((item: any) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.product_id) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100)) {
      return respond({ error: "Your cart contains an invalid product or quantity." }, 400);
    }
    const digits = String(delivery.phone ?? "").replace(/[\s()+-]/g, "");
    const fullName = String(delivery.full_name ?? "").trim();
    const address = String(delivery.address ?? "").trim();
    const city = String(delivery.city ?? "").trim();
    const state = String(delivery.state ?? "").trim();
    const notes = String(delivery.notes ?? "").trim();
    if (!fullName || fullName.length > 100 || !/^(?:0\d{10}|234\d{10})$/.test(digits) || !address || address.length > 500 || !city || !state || notes.length > 300) {
      return respond({ error: "Please check your delivery information and phone number." }, 400);
    }
    const { data: order, error } = await admin.rpc("create_marketplace_order", {
      p_buyer_id: auth.user.id, p_full_name: fullName, p_phone: digits,
      p_address: address, p_city: city, p_state: state, p_notes: notes, p_items: clean
    });
    if (error || !order?.order_id) return respond({ error: error?.message || "We couldn't create your order." }, 400);

    const token = String(payload?.affiliate_click_token ?? "");
    const tokenUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token) ? token : null;
    const { data: incentives, error: incentiveError } = await admin.rpc("apply_order_incentives", {
      p_order_id: order.order_id, p_buyer_id: auth.user.id, p_affiliate_click_token: tokenUuid
    });
    if (incentiveError) {
      return respond({ success: true, order, incentive_warning: "Your order was created, but the new rewards could not be applied. Please contact Noble support before paying.", incentives_applied: false }, 201);
    }
    const { data: updatedOrder } = await admin.from("orders").select("id,total_ngn,subtotal_ngn,first_purchase_discount_ngn").eq("id", order.order_id).single();
    return respond({ success: true, order: { ...order, ...(updatedOrder || {}) }, incentives: incentives || {}, incentives_applied: true }, 201);
  } catch (_) {
    return respond({ error: "Something went wrong while creating your order." }, 500);
  }
});
