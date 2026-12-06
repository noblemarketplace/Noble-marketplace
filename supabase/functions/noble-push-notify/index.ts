import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const origins = new Set([
  "https://noblemarketplace.name.ng",
  "https://www.noblemarketplace.name.ng",
  "https://noblemarketplace.github.io",
  "https://noble-marketplace-preview.vercel.app",
]);
const publicKey = "BKs4o4H6TuRVRHPkiY1UPG5AcAH_NaMX1j3xOR6EpC00zJTq-4f7A_shxjUoscfgC1doIQlwz2Fwt3onRE7GRFs";
const cors = (origin: string) => ({
  "Access-Control-Allow-Origin": origins.has(origin) ? origin : "https://noblemarketplace.name.ng",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
  "Content-Type": "application/json",
});
const reply = (origin: string, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors(origin) });

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && !origins.has(origin)) return reply(origin, { error: "Origin not allowed." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(origin, { error: "Method not allowed." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
    (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default || ""; } catch { return ""; } })();
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!url || !serviceKey) return reply(origin, { error: "Notification service is not configured." }, 503);

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.match(/^Bearer\s+(.+)$/i)?.[1] || "";
  if (!token) return reply(origin, { error: "Sign in required." }, 401);
  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const internal = token === serviceKey;
  let actorId: string | null = null;
  if (!internal) {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return reply(origin, { error: "Your session has expired." }, 401);
    actorId = data.user.id;
  }

  let payload: any;
  try { payload = await req.json(); } catch { return reply(origin, { error: "Invalid request." }, 400); }
  const type = String(payload?.event_type || "");
  const id = String(payload?.entity_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return reply(origin, { error: "Invalid notification reference." }, 400);

  const recipientIds = new Set<string>();
  let title = "Noble Marketplace";
  let body = "You have a new marketplace update.";
  let target = "vendor-hub.html";

  if (type === "order_paid") {
    const { data: order, error } = await admin.from("orders").select("id,buyer_id,payment_status,status").eq("id", id).maybeSingle();
    if (error || !order || order.payment_status !== "paid" || ["cancelled", "refunded"].includes(order.status)) {
      return reply(origin, { error: "Paid order not found." }, 404);
    }
    if (!internal && actorId !== order.buyer_id) return reply(origin, { error: "Not allowed." }, 403);
    const { data: items } = await admin.from("order_items").select("seller_id").eq("order_id", id);
    for (const item of items || []) if (item.seller_id) recipientIds.add(item.seller_id);
    title = "New paid order";
    body = "A customer has placed an order for your product. Open your seller dashboard to review it.";
  } else if (type === "product_review") {
    if (!actorId) return reply(origin, { error: "Admin sign-in required." }, 401);
    const { data: adminRow } = await admin.from("noble_admins").select("user_id").eq("user_id", actorId).maybeSingle();
    if (!adminRow) return reply(origin, { error: "Admin access required." }, 403);
    const { data: product, error } = await admin.from("products").select("id,seller_id,title,status").eq("id", id).maybeSingle();
    if (error || !product || !["active", "rejected"].includes(product.status)) return reply(origin, { error: "Product review not found." }, 404);
    if (product.seller_id) recipientIds.add(product.seller_id);
    title = product.status === "active" ? "Product approved" : "Product not approved";
    body = product.status === "active"
      ? "Your product listing has been approved and is now active."
      : "Your product listing was not approved. Open your seller dashboard for its status.";
    target = "vendor-hub.html#sellerProductsSection";
  } else if (type === "new_message") {
    if (!actorId) return reply(origin, { error: "Sign-in required." }, 401);
    const { data: message, error: messageError } = await admin.from("noble_messages").select("id,conversation_id,sender_id").eq("id", id).maybeSingle();
    if (messageError || !message || message.sender_id !== actorId) return reply(origin, { error: "Message not found." }, 404);
    const { data: conversation, error: convoError } = await admin.from("noble_conversations").select("id,conversation_type,buyer_id,seller_id,subject").eq("id", message.conversation_id).maybeSingle();
    if (convoError || !conversation || (conversation.buyer_id !== actorId && conversation.seller_id !== actorId)) return reply(origin, { error: "Conversation access denied." }, 403);
    if (conversation.conversation_type === "support") {
      const { data: admins } = await admin.from("noble_admins").select("user_id");
      for (const row of admins || []) if (row.user_id !== actorId) recipientIds.add(row.user_id);
      title = "New support message";
      body = "A customer has sent Noble Support a new message.";
      target = "admin.html";
    } else {
      const recipient = conversation.buyer_id === actorId ? conversation.seller_id : conversation.buyer_id;
      if (recipient) recipientIds.add(recipient);
      title = "New buyer/seller message";
      body = "You have a new message about a marketplace listing.";
      target = "messages.html";
    }
  } else {
    return reply(origin, { error: "Unknown notification type." }, 400);
  }

  if (!privateKey) return reply(origin, { success: false, sent: 0, configured: false, error: "Push delivery key is missing." }, 503);
  if (!recipientIds.size) return reply(origin, { success: true, sent: 0, configured: true });

  webpush.setVapidDetails("mailto:support@noblemarketplace.name.ng", publicKey, privateKey);
  const { data: subscriptions, error: subError } = await admin.from("noble_push_subscriptions")
    .select("id,user_id,subscription").in("user_id", [...recipientIds]);
  if (subError) return reply(origin, { error: "Could not load notification subscriptions." }, 500);

  let sent = 0, failed = 0;
  for (const sub of subscriptions || []) {
    try {
      await webpush.sendNotification(sub.subscription, JSON.stringify({
        title, body, url: target, tag: type + "-" + id,
      }), { TTL: 3600, urgency: "high" });
      sent++;
    } catch (error) {
      failed++;
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) await admin.from("noble_push_subscriptions").delete().eq("id", sub.id);
      console.warn("Push delivery failed:", status || "unknown");
    }
  }
  return reply(origin, { success: true, sent, failed, configured: true });
});
