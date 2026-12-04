import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://noblemarketplace.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && origin !== "https://noblemarketplace.github.io") {
    return respond({ error: "Origin not allowed." }, 403);
  }
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) return respond({ error: "Please sign in before placing an order." }, 401);

    const url = Deno.env.get("SUPABASE_URL");
    const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!url || !secretKeysRaw) {
      return respond({ error: "Order service is not configured. Please try again later." }, 503);
    }

    const secretKeys = JSON.parse(secretKeysRaw);
    const secretKey = secretKeys.default;
    if (!secretKey) return respond({ error: "Order service is not configured." }, 503);

    const admin = createClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: authData, error: authError } = await admin.auth.getUser(tokenMatch[1]);
    if (authError || !authData.user) {
      return respond({ error: "Your sign-in session has expired. Please sign in again." }, 401);
    }

    const payload = await req.json();
    const delivery = payload?.delivery;
    const items = payload?.items;

    if (!delivery || !Array.isArray(items) || items.length < 1 || items.length > 20) {
      return respond({ error: "Your cart or delivery details are incomplete." }, 400);
    }

    const fullName = String(delivery.full_name ?? "").trim();
    const phone = String(delivery.phone ?? "").trim();
    const address = String(delivery.address ?? "").trim();
    const city = String(delivery.city ?? "").trim();
    const state = String(delivery.state ?? "").trim();
    const notes = String(delivery.notes ?? "").trim();

    const digits = phone.replace(/[\s()+-]/g, "");
    if (!fullName || fullName.length > 100 ||
        !/^(?:0\d{10}|234\d{10})$/.test(digits) ||
        !address || address.length > 500 ||
        !city || city.length > 80 || !state || state.length > 80 ||
        notes.length > 300) {
      return respond({ error: "Please check your delivery information and phone number." }, 400);
    }

    const cleanItems = items.map((item: any) => ({
      product_id: String(item?.product_id ?? ""),
      quantity: Number(item?.quantity),
    }));

    if (cleanItems.some((item: any) =>
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.product_id) ||
      !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100
    )) {
      return respond({ error: "Your cart contains an invalid product or quantity." }, 400);
    }

    const { data, error } = await admin.rpc("create_marketplace_order", {
      p_buyer_id: authData.user.id,
      p_full_name: fullName,
      p_phone: digits,
      p_address: address,
      p_city: city,
      p_state: state,
      p_notes: notes,
      p_items: cleanItems,
    });

    if (error) {
      const safeMessage = error.message.includes("Insufficient stock") ||
        error.message.includes("no longer available") ||
        error.message.includes("cart") ||
        error.message.includes("quantity") ||
        error.message.includes("delivery")
        ? error.message
        : "We couldn't create your order. Please try again.";
      return respond({ error: safeMessage }, 400);
    }

    const token = String(payload?.affiliate_click_token ?? "");
    const tokenUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token) ? token : null;
    const { data: incentives, error: incentiveError } = await admin.rpc("apply_order_incentives", {
      p_order_id: data.order_id,
      p_buyer_id: authData.user.id,
      p_affiliate_click_token: tokenUuid,
    });
    if (incentiveError) {
      // Never let checkout collect payment for an order when its promised first-order
      // discount or referral attribution could not be calculated.
      await admin.rpc("buyer_cancel_unpaid_order", {
        p_order_id: data.order_id,
        p_reason: "NobleRewards could not be applied before payment.",
      });
      return respond({
        success: false,
        error: "NobleRewards could not be applied, so payment has not been started. Please try again or contact Noble support.",
        order_id: data.order_id,
      }, 409);
    }
    const { data: updatedOrder } = await admin.from("orders")
      .select("id,total_ngn,subtotal_ngn,first_purchase_discount_ngn")
      .eq("id", data.order_id).single();
    return respond({
      success: true,
      order: { ...data, ...(updatedOrder || {}) },
      incentives: incentives || {},
      incentives_applied: true,
    }, 201);
  } catch (_error) {
    return respond({ error: "Something went wrong while creating your order." }, 500);
  }
});