import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
const esc = (value: string) => value.replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c)
);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !anon || !service) return reply({ error: "Seller email service is not configured." }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return reply({ error: "Administrator sign-in required." }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return reply({ error: "Your session could not be verified." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: adminRecord, error: adminError } = await admin
    .from("noble_admins").select("user_id").eq("user_id", authData.user.id).maybeSingle();
  if (adminError || !adminRecord) return reply({ error: "Noble administrator access required." }, 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ error: "Invalid request." }, 400); }

  if (body.action === "list") {
    const ids = Array.isArray(body.user_ids)
      ? body.user_ids.filter((id): id is string => typeof id === "string").slice(0, 100)
      : [];
    const emails: Record<string, string> = {};
    for (const id of ids) {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (!error && data?.user?.email) emails[id] = data.user.email;
    }
    return reply({ emails });
  }

  if (body.action === "send-approval") {
    const applicationId = typeof body.application_id === "string" ? body.application_id : "";
    if (!applicationId) return reply({ error: "Choose a valid seller application." }, 400);

    const { data: application, error: applicationError } = await admin
      .from("seller_applications")
      .select("id,user_id,full_name,business_name,status")
      .eq("id", applicationId).maybeSingle();
    if (applicationError || !application) return reply({ error: "Seller application not found." }, 404);
    if (application.status !== "approved") return reply({ error: "Only approved sellers can receive this email." }, 409);

    const { data: account, error: accountError } = await admin.auth.admin.getUserById(application.user_id);
    const email = account?.user?.email;
    if (accountError || !email) return reply({ error: "No email address is associated with this seller account." }, 404);

    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) return reply({ error: "Email service is not configured." }, 503);

    const name = esc(String(application.full_name || "Seller"));
    const business = esc(String(application.business_name || "your business"));
    const subject = "Your Noble Marketplace seller application has been approved";
    const html = `<div style="font-family:Arial,sans-serif;line-height:1.7;color:#24143b">
      <h2>Congratulations, ${name}!</h2>
      <p>Your seller application for <strong>${business}</strong> has been approved.</p>
      <p>Your Noble Marketplace seller account is now approved. You can sign in to your seller dashboard to complete your profile and submit your products for review.</p>
      <p><a href="https://noblemarketplace.name.ng/vendor-hub.html">Open your Noble Marketplace seller dashboard</a></p>
      <p>Thank you for choosing Noble Marketplace.</p>
      <p><strong>Noble Marketplace Support</strong><br>support@noblemarketplace.name.ng</p>
    </div>`;
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + resendKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: Deno.env.get("RESEND_FROM_EMAIL") || "Noble Marketplace <onboarding@resend.dev>",
        to: [email], subject, html,
        text: `Congratulations, ${application.full_name || "Seller"}! Your Noble Marketplace seller application has been approved. Open your seller dashboard: https://noblemarketplace.name.ng/vendor-hub.html. Support: support@noblemarketplace.name.ng`
      })
    });
    if (!sent.ok) {
      console.error("Seller approval email failed:", sent.status);
      return reply({ error: "Email provider could not send the approval email. Please try again later." }, 502);
    }
    return reply({ success: true });
  }

  return reply({ error: "Unsupported action." }, 400);
});