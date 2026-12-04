import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

function normalizeName(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]/g, "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY") ?? "";
  if (!supabaseUrl || !anonKey || !serviceKey || !paystackSecret) {
    return json({ error: "Seller bank verification is not configured." }, 503);
  }

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Please sign in again." }, 401);

  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser();
  const user = authData?.user;
  if (authError || !user) return json({ error: "Your seller session could not be verified." }, 401);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: application, error: applicationError } = await admin
    .from("seller_applications")
    .select("full_name,status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (applicationError) return json({ error: "Could not verify your seller application." }, 500);
  if (!application || !["pending", "approved"].includes(application.status)) {
    return json({ error: "Submit a seller application before adding a payout account." }, 403);
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid request." }, 400); }
  const action = String(body.action ?? "");
  if (action === "banks") {
    const response = await fetch("https://api.paystack.co/bank?country=nigeria&currency=NGN&perPage=100");
    const payload = await response.json();
    if (!response.ok || !payload.status) return json({ error: "We could not load the bank list." }, 502);
    return json({ banks: (payload.data ?? []).map((b: any) => ({ name: b.name, code: b.code })) });
  }

  if (action !== "verify-and-save") return json({ error: "Unsupported action." }, 400);
  const { data: existingDestination, error: destinationLookupError } = await authClient.rpc("get_my_seller_payout_destination");
  if (destinationLookupError) return json({ error: "Could not check your existing payout bank details." }, 500);
  if (Array.isArray(existingDestination) && existingDestination.length > 0) {
    return json({ error: "A payout bank account is already saved. Contact Noble support for a bank-change security review." }, 409);
  }
  const bankCode = String(body.bank_code ?? "").trim();
  const accountNumber = String(body.account_number ?? "").replace(/\D/g, "");
  if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
    return json({ error: "Choose a bank and enter a valid 10-digit Nigerian account number." }, 400);
  }

  const resolveUrl = new URL("https://api.paystack.co/bank/resolve");
  resolveUrl.searchParams.set("account_number", accountNumber);
  resolveUrl.searchParams.set("bank_code", bankCode);
  const resolvedResponse = await fetch(resolveUrl, {
    headers: { Authorization: `Bearer ${paystackSecret}` },
  });
  const resolved = await resolvedResponse.json();
  if (!resolvedResponse.ok || !resolved.status || !resolved.data?.account_name) {
    return json({ error: "Paystack could not verify this account. Check the bank and account number." }, 422);
  }

  const registeredName = String(application.full_name ?? "");
  const verifiedName = String(resolved.data.account_name);
  if (!registeredName || normalizeName(registeredName) !== normalizeName(verifiedName)) {
    return json({
      error: "The bank account name does not match the personal full name on your Noble seller registration. Please use an account in your own registered name.",
      mismatch: true,
    }, 422);
  }

  const bankResponse = await fetch(`https://api.paystack.co/bank?country=nigeria&currency=NGN&perPage=100`);
  const bankPayload = await bankResponse.json();
  const bank = (bankPayload.data ?? []).find((item: any) => String(item.code) === bankCode);
  if (!bank) return json({ error: "The selected bank is not available for Nigerian payouts." }, 422);

  const recipientResponse = await fetch("https://api.paystack.co/transferrecipient", {
    method: "POST",
    headers: { Authorization: `Bearer ${paystackSecret}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "nuban",
      name: verifiedName,
      account_number: accountNumber,
      bank_code: bankCode,
      currency: "NGN",
      description: `Noble Marketplace seller ${user.id}`,
      metadata: { noble_seller_id: user.id },
    }),
  });
  const recipient = await recipientResponse.json();
  if (!recipientResponse.ok || !recipient.status || !recipient.data?.recipient_code) {
    return json({ error: "The bank account matched, but Paystack could not save it as a payout recipient. Please try again." }, 502);
  }

  const { error: saveError } = await admin.rpc("save_seller_payout_destination", {
    p_seller_id: user.id,
    p_bank_code: bankCode,
    p_bank_name: String(bank.name),
    p_account_name: verifiedName,
    p_account_number_last4: accountNumber.slice(-4),
    p_recipient_code: recipient.data.recipient_code,
  });
  if (saveError) return json({ error: "Bank verification succeeded, but Noble could not save the secure payout record. Please contact support." }, 500);

  return json({
    success: true,
    bank_name: String(bank.name),
    account_name: verifiedName,
    account_number_last4: accountNumber.slice(-4),
    message: "Your bank account has been verified and securely saved.",
  });
});
