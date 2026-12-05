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
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return respond(req, { error: "Origin not allowed." }, 403);
  }
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: makeCorsHeaders(origin) });
  }
  if (req.method !== "POST") return respond(req, { error: "Method not allowed." }, 405);

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) return respond(req, { error: "Please sign in before placing an order." }, 401);

    const url = Deno.env.get("SUPABASE_URL");
    const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!url || !secretKeysRaw) {
      return respond(req, { error: "Order service is not configured. Please try again later." }, 503);
    }

    const secretKeys = JSON.parse(secretKeysRaw);
    const secretKey = secretKeys.default;
    if (!secretKey) return respond(req, { error: "Order service is not configured." }, 503);

    const admin = createClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: authData, error: authError } = await admin.auth.getUser(tokenMatch[1]);
    if (authError || !authData.user) {
      return respond(req, { error: "Your sign-in session has expired. Please sign in again." }, 401);
    }

    const payload = await req.json();
    const delivery = payload?.delivery;
    const items = payload?.items;

    if (!delivery || !Array.isArray(items) || items.length < 1 || items.length > 20) {
      return respond(req, { error: "Your cart or delivery details are incomplete." }, 400);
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
      return respond(req, { error: "Please check your delivery information and phone number." }, 400);
    }

    const cleanItems = items.map((item: any) => ({
      product_id: String(item?.product_id ?? ""),
      quantity: Number(item?.quantity),
    }));

    if (cleanItems.some((item: any) =>
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.product_id) ||
      !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100
    )) {
      return respond(req, { error: "Your cart contains an invalid product or quantity." }, 400);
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
      return respond(req, { error: safeMessage }, 400);
    }

    return respond(req, { success: true, order: data }, 201);
  } catch (_error) {
    return respond(req, { error: "Something went wrong while creating your order." }, 500);
  }
});