import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigin = "https://noblemarketplace.github.io";
const corsHeaders = {
  "Access-Control-Allow-Origin": allowedOrigin,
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

function guidedAnswer(message: string): string {
  const text = message.toLowerCase();

  if (/fake|counterfeit|original|genuine|authentic/.test(text)) {
    return "If the product you received may be fake or counterfeit, open My Orders and choose “Report a product problem” beside the item. Select “Fake or counterfeit product”, explain what differs from the listing, and upload clear photos of the item, packaging and labels. Keep the item and packaging until Noble Support gives you instructions. A report is an allegation for review, not an automatic finding against the seller.";
  }
  if (/refund|return|money back|replacement/.test(text)) {
    return "For an order problem, open My Orders and use the refund or product-report option attached to the relevant order item. Include the reason and any evidence. Noble Support reviews the request; this bot cannot approve a refund or promise a payment date.";
  }
  if (/order|track|tracking|delivery|shipment|dispatch/.test(text)) {
    return "To check a specific purchase, open My Orders while signed in. Your order page is the source of truth for its current status and delivery details. If the status looks wrong or delivery is delayed, start a separate Noble Support conversation so the team can check your account securely.";
  }
  if (/payment|paystack|transfer|bank|otp|pin/.test(text)) {
    return "Please complete payments only through the secure payment options shown at Noble checkout. Never send your password, OTP, card PIN or bank PIN in a chat. For a payment deduction or payment-status problem, contact Noble Support with your order reference; do not post full card or bank details.";
  }
  if (/seller|vendor|store|product listing|upload product/.test(text)) {
    return "Sellers can manage their shop and product listings through the Noble Vendor Hub. Keep product titles, condition, photos, stock and descriptions accurate. If you need help with seller registration or a listing, open a separate Noble Support conversation.";
  }
  if (/support|human|agent|admin|complaint|help/.test(text)) {
    return "You can contact the Noble team separately from this buyer–seller conversation: open Messages and use “Contact Noble Support”. This creates a private support case for the Noble team.";
  }
  if (/hello|hi\b|hey\b|good morning|good afternoon/.test(text)) {
    return "Hello! I’m Noble Bot, the marketplace helper. I can guide you on orders, delivery, payments, refunds, seller tools and reporting a suspected counterfeit product. What would you like help with?";
  }

  return "I’m Noble Bot, Noble Marketplace’s guided assistant. I can help with orders, delivery, payments, refunds, seller tools and suspected counterfeit products. I’m currently using guided answers while the paid AI service is paused. For account-specific checks or a human decision, please open a separate Noble Support conversation.";
}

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
    if (!url || !secretKeysRaw) return respond({ error: "Noble Bot is not configured." }, 503);
    const serviceKey = JSON.parse(secretKeysRaw).default;
    if (!serviceKey) return respond({ error: "Noble Bot is not configured." }, 503);

    const admin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: auth, error: authError } = await admin.auth.getUser(token);
    if (authError || !auth.user) return respond({ error: "Your session has expired. Sign in again." }, 401);

    const payload = await req.json();
    const conversationId = String(payload?.conversation_id ?? "");
    const prompt = typeof payload?.prompt === "string" ? payload.prompt.trim() : "";
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return respond({ error: "Invalid conversation." }, 400);
    if (!prompt || prompt.length > 1200) return respond({ error: "Enter a question of up to 1,200 characters." }, 400);

    const { data: conversation, error: conversationError } = await admin
      .from("noble_conversations")
      .select("id,conversation_type,buyer_id,seller_id,status")
      .eq("id", conversationId)
      .single();

    if (conversationError || !conversation ||
      (conversation.buyer_id !== auth.user.id && conversation.seller_id !== auth.user.id)) {
      return respond({ error: "You are not a participant in this conversation." }, 403);
    }
    if (conversation.status === "closed") return respond({ error: "This conversation is closed." }, 409);

    const since = new Date(Date.now() - 60_000).toISOString();
    const { data: recentBotMessages, error: rateError } = await admin
      .from("noble_messages")
      .select("id")
      .eq("conversation_id", conversationId)
      .eq("sender_type", "noble_bot")
      .gte("created_at", since)
      .limit(5);
    if (rateError) return respond({ error: "Could not check the assistant limit. Please try again." }, 503);
    if ((recentBotMessages ?? []).length >= 5) return respond({ error: "Please wait a minute before asking Noble Bot again." }, 429);

    const answer = guidedAnswer(prompt);
    const { data: botMessage, error: insertError } = await admin
      .from("noble_messages")
      .insert({
        conversation_id: conversationId,
        sender_id: null,
        sender_type: "noble_bot",
        body: answer,
      })
      .select("id,conversation_id,sender_type,body,created_at")
      .single();

    if (insertError) {
      console.error("Noble Bot message insert failed:", insertError.message);
      return respond({ error: "Noble Bot could not send a reply. Please try again." }, 500);
    }
    return respond({ success: true, message: botMessage, mode: "guided" });
  } catch (error) {
    console.error("Noble Bot request failed:", error);
    return respond({ error: "Noble Bot is temporarily unavailable." }, 500);
  }
});
