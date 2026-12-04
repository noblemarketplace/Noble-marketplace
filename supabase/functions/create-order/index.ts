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

const allowedOrigins = new Set([
  "https://noblemarketplace.github.io",
  "https://noble-marketplace-preview-git-feature-8f1b6f-noble-marketplace.vercel.app",
  "https://noble-marketplace-preview.vercel.app",
]);
const handler = async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && !allowedOrigins.has(origin)) {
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

    // Only products belonging to sellers who accepted the current settlement
    // terms may enter checkout. The payment function repeats this check as a
    // second server-side safeguard immediately before starting Paystack.
    const { data: checkoutProducts, error: productCheckError } = await admin.from("products")
      .select("id,seller_id")
      .in("id", cleanItems.map((item: { product_id: string }) => item.product_id));
    if (productCheckError) {
      return respond({ error: "We couldn't verify seller eligibility for your cart. Please try again." }, 500);
    }
    if (!checkoutProducts || checkoutProducts.length !== new Set(cleanItems.map((item: { product_id: string }) => item.product_id)).size) {
      return respond({ error: "One or more products are no longer available. Please refresh your cart." }, 409);
    }
    const sellerIds = [...new Set(checkoutProducts.map((product: { seller_id: string | null }) => product.seller_id).filter((id): id is string => Boolean(id)))];
    if (!sellerIds.length || sellerIds.length !== new Set(checkoutProducts.map((product: { seller_id: string | null }) => product.seller_id)).size) {
      return respond({ error: "One or more sellers are not ready to receive orders yet. Please remove those products from your cart." }, 409);
    }
    const { data: acceptedAgreements, error: agreementError } = await admin.from("seller_fee_agreements")
      .select("user_id")
      .in("user_id", sellerIds)
      .eq("terms_version", "2026-12-04-v2");
    if (agreementError) {
      return respond({ error: "We couldn't verify seller settlement acceptance. Please try again." }, 500);
    }
    const acceptedSellerIds = new Set((acceptedAgreements || []).map((agreement: { user_id: string }) => agreement.user_id));
    if (sellerIds.some((sellerId) => !acceptedSellerIds.has(sellerId))) {
      return respond({
        error: "One or more sellers have not completed Noble's seller settlement agreement yet. Their products cannot be checked out until they accept it."
      }, 409);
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
      const { error: cancelError } = await admin.from("orders")
        .update({
          status: "cancelled",
          cancelled_at: new Date().toISOString(),
          cancellation_reason: "NobleRewards could not be applied before payment.",
          updated_at: new Date().toISOString(),
        })
        .eq("id", data.order_id)
        .eq("buyer_id", authData.user.id)
        .eq("payment_status", "pending")
        .eq("status", "pending");
      if (cancelError) {
        console.error("Could not cancel order after NobleRewards failure:", cancelError);
      }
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