import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !anon || !service) return reply({ error: "Seller security is not configured." }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return reply({ error: "Sign in to secure your account." }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await userClient.auth.getUser();
  if (error || !data.user) return reply({ error: "Your session could not be verified." }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ error: "Invalid request." }, 400); }
  if (body.action !== "emergency-freeze") return reply({ error: "Unsupported action." }, 400);

  const { error: freezeError } = await userClient.rpc("freeze_my_seller_payouts", {
    p_reason: "Emergency freeze requested by seller",
  });
  if (freezeError) return reply({ error: freezeError.message }, 403);

  const admin = createClient(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: revokeError } = await admin.auth.admin.signOut(data.user.id, "global");
  if (revokeError) {
    // The database freeze remains active even if session revocation fails.
    return reply({
      success: true,
      warning: "Payouts are frozen, but Noble could not revoke every active session. Contact Noble support immediately.",
    }, 207);
  }
  return reply({ success: true, message: "Payouts are frozen and all active sessions have been signed out. Sign in again only from a trusted device." });
});
