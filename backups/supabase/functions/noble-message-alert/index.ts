import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
const allowedOrigin = "https://noblemarketplace.github.io";
const vapidPublicKey = "BKs4o4H6TuRVRHPkiY1UPG5AcAH_NaMX1j3xOR6EpC00zJTq-4f7A_shxjUoscfgC1doIQlwz2Fwt3onRE7GRFs";
const corsHeaders = { "Access-Control-Allow-Origin": allowedOrigin, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
function respond(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }); }
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && origin !== allowedOrigin) return respond({ error: "Origin not allowed." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  try {
    const token = (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return respond({ error: "Sign in required." }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
    const resendKey = Deno.env.get("RESEND_API_KEY");
    const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "Noble Marketplace <onboarding@resend.dev>";
    const recipients = ["support@noblemarketplace.name.ng"];
    if (!url || !secretKeysRaw || !resendKey) return respond({ error: "Email alerts are not configured." }, 503);
    const secretKey = JSON.parse(secretKeysRaw).default;
    if (!secretKey) return respond({ error: "Notification service is not configured." }, 503);
    const admin = createClient(url, secretKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: auth, error: authError } = await admin.auth.getUser(token);
    if (authError || !auth.user) return respond({ error: "Your session has expired." }, 401);
    const payload = await req.json();
    const conversationId = String(payload?.conversation_id ?? "");
    const messageId = String(payload?.message_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(conversationId) || !/^[0-9a-f-]{36}$/i.test(messageId)) return respond({ error: "Invalid message reference." }, 400);
    const { data: conversation, error: conversationError } = await admin.from("noble_conversations").select("id, conversation_type, buyer_id, seller_id, subject").eq("id", conversationId).single();
    if (conversationError || conversation?.conversation_type !== "support" || (conversation.buyer_id !== auth.user.id && conversation.seller_id !== auth.user.id)) return respond({ error: "You are not allowed to send this alert." }, 403);
    const { data: message, error: messageError } = await admin.from("noble_messages").select("id, sender_id, body, created_at").eq("id", messageId).eq("conversation_id", conversationId).single();
    if (messageError || message?.sender_id !== auth.user.id) return respond({ error: "Message not found or not owned by you." }, 403);
    let pushSent = 0;
    let pushFailed = 0;
    if (vapidPrivateKey) {
      try {
        webpush.setVapidDetails("https://noblemarketplace.github.io/Noble-marketplace/", vapidPublicKey, vapidPrivateKey);
        const { data: admins } = await admin.from("noble_admins").select("user_id");
        const adminIds = (admins ?? []).map((row: { user_id: string }) => row.user_id);
        if (adminIds.length) {
          const { data: subscriptions } = await admin.from("noble_push_subscriptions").select("id, subscription").in("user_id", adminIds);
          for (const item of subscriptions ?? []) {
            try {
              await webpush.sendNotification(item.subscription, JSON.stringify({ title: "Noble Marketplace", body: "A new customer support message is waiting for your reply.", url: "admin.html", tag: "noble-support-" + conversationId }), { TTL: 3600, urgency: "high" });
              pushSent++;
            } catch (pushError) {
              pushFailed++;
              const statusCode = (pushError as { statusCode?: number })?.statusCode;
              if (statusCode === 404 || statusCode === 410) await admin.from("noble_push_subscriptions").delete().eq("id", item.id);
              console.warn("Noble push delivery failed:", statusCode ?? "unknown");
            }
          }
        }
      } catch (pushSetupError) { console.warn("Noble push service is not ready:", pushSetupError); }
    }
    const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));
    const snippet = String(message.body ?? "A customer attached an image.").trim().slice(0, 500);
    const subject = "New Noble Marketplace support message";
    const html = '<div style="font-family:Arial,sans-serif;line-height:1.6"><h2>New customer support message</h2><p>A buyer or seller has sent a message to Noble Marketplace Support.</p><p><strong>Subject:</strong> ' + escapeHtml(String(conversation.subject ?? "Customer Support")) + '</p><p><strong>Message:</strong><br>' + escapeHtml(snippet).replace(/\n/g, "<br>") + '</p><p>Sign in to your Noble Marketplace admin dashboard to reply.</p></div>';
    const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { "Authorization": "Bearer " + resendKey, "Content-Type": "application/json" }, body: JSON.stringify({ from: fromEmail, to: recipients, subject, html }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return respond({ error: "Resend could not send the alert.", details: result?.message ?? "Email provider error.", push_sent: pushSent }, 502);
    return respond({ success: true, email_id: result?.id ?? null, delivered_to: recipients[0], push_sent: pushSent, push_failed: pushFailed, push_configured: Boolean(vapidPrivateKey) });
  } catch (_error) { return respond({ error: "Unable to process the message alert." }, 500); }
});