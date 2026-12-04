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
    const body = await req.json();
    const code = String(body?.code ?? "").trim().toUpperCase();
    const productId = String(body?.product_id ?? "");
    const token = String(body?.token ?? "");
    if (!/^[A-Z0-9]{6,12}$/.test(code) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)) {
      return respond({ error: "This affiliate link is invalid." }, 400);
    }
    const url = Deno.env.get("SUPABASE_URL");
    const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
    const secret = raw ? JSON.parse(raw).default : null;
    if (!url || !secret) return respond({ error: "Affiliate tracking is temporarily unavailable." }, 503);
    const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
    const [{ data: affiliate, error: affiliateError }, { data: product, error: productError }] = await Promise.all([
      admin.from("affiliate_profiles").select("user_id").eq("referral_code", code).eq("status", "approved").maybeSingle(),
      admin.from("products").select("id").eq("id", productId).eq("status", "active").maybeSingle()
    ]);
    if (affiliateError || productError || !affiliate || !product) return respond({ error: "This affiliate link is no longer active." }, 404);
    const { data: settings } = await admin.from("affiliate_settings").select("attribution_days,enabled").eq("id", true).maybeSingle();
    if (!settings?.enabled) return respond({ error: "The affiliate programme is not currently accepting referrals." }, 409);
    const clickedAt = new Date();
    const expiresAt = new Date(clickedAt.getTime() + Number(settings.attribution_days || 30) * 86400000);
    const { error } = await admin.from("affiliate_clicks").insert({
      token, affiliate_id: affiliate.user_id, product_id: product.id,
      clicked_at: clickedAt.toISOString(), expires_at: expiresAt.toISOString()
    });
    if (error) {
      if (error.code === "23505") return respond({ success: true, expires_at: expiresAt.toISOString() });
      return respond({ error: "We couldn't record this affiliate visit." }, 500);
    }
    return respond({ success: true, expires_at: expiresAt.toISOString() });
  } catch (_) {
    return respond({ error: "We couldn't record this affiliate visit." }, 500);
  }
});
