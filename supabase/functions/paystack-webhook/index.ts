import { createClient } from "npm:@supabase/supabase-js@2";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function joinBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const output = new Uint8Array(first.length + second.length);
  output.set(first, 0);
  output.set(second, first.length);
  return output;
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
}

function safeHexEqual(left: string, right: string): boolean {
  if (!/^[0-9a-f]{128}$/i.test(left) || !/^[0-9a-f]{128}$/i.test(right)) return false;
  let difference = 0;
  for (let index = 0; index < 128; index += 1) {
    difference |= left.toLowerCase().charCodeAt(index) ^ right.toLowerCase().charCodeAt(index);
  }
  return difference === 0;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

async function hmacSha512(secret: string, message: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(encoder.encode(secret)),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, toArrayBuffer(message)));
}

async function verifyPaystackSignature(
  headers: Headers,
  rawBody: Uint8Array,
): Promise<boolean> {
  const currentSignature = headers.get("Paystack-Signature");
  const webhookSecret = Deno.env.get("PAYSTACK_WEBHOOK_SECRET");

  if (currentSignature && webhookSecret) {
    const parts = currentSignature.split(",").map((part) => part.trim());
    const timestamp = parts.find((part) => part.startsWith("t="))?.slice(2) ?? "";
    const signatures = parts
      .filter((part) => part.startsWith("v1="))
      .map((part) => part.slice(3).split(":").at(-1) ?? "")
      .filter((value) => /^[0-9a-f]{128}$/i.test(value));

    if (!/^\d{10}$/.test(timestamp) || signatures.length === 0) return false;
    const signedAt = Number(timestamp);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(signedAt) || Math.abs(now - signedAt) > 300) return false;

    const signedBody = joinBytes(encoder.encode(timestamp + "."), rawBody);
    const expected = await hmacSha512(webhookSecret, signedBody);
    return signatures.some((signature) => safeHexEqual(signature, expected));
  }

  // Compatibility path for Paystack's legacy X-Paystack-Signature header.
  const legacySignature = headers.get("x-paystack-signature");
  const secretKey = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!legacySignature || !secretKey) return false;
  const expected = await hmacSha512(secretKey, rawBody);
  return safeHexEqual(legacySignature, expected);
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);

  let rawBody: Uint8Array;
  try {
    rawBody = new Uint8Array(await req.arrayBuffer());
  } catch {
    return respond({ error: "Could not read webhook body." }, 400);
  }

  try {
    if (!(await verifyPaystackSignature(req.headers, rawBody))) {
      return respond({ error: "Invalid Paystack webhook signature." }, 401);
    }
  } catch (error) {
    console.error("Paystack webhook signature verification failed:", error);
    return respond({ error: "Webhook signature verification is temporarily unavailable." }, 503);
  }

  let event: any;
  try {
    event = JSON.parse(decoder.decode(rawBody));
  } catch {
    return respond({ error: "Invalid webhook JSON." }, 400);
  }

  if (event?.event !== "charge.success") {
    return respond({ received: true, ignored: true });
  }

  const reference = String(event?.data?.reference ?? "").trim();
  if (!/^NOBLE-[0-9a-f]{32}-[0-9a-f]{16}$/i.test(reference)) {
    console.error("Paystack success webhook contained an invalid Noble reference.");
    return respond({ received: true, ignored: true });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const rawKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!supabaseUrl || !rawKeys || !paystackSecret) {
    console.error("Paystack webhook is missing Supabase or Paystack configuration.");
    return respond({ error: "Payment confirmation is not configured." }, 503);
  }

  let serviceKey: string;
  try {
    serviceKey = JSON.parse(rawKeys).default;
  } catch {
    return respond({ error: "Supabase service configuration is invalid." }, 503);
  }
  if (!serviceKey) return respond({ error: "Supabase service configuration is missing." }, 503);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: transaction, error: transactionError } = await admin
    .from("payment_transactions")
    .select("id,order_id,buyer_id,amount_ngn,currency,status,provider_reference")
    .eq("provider", "paystack")
    .eq("provider_reference", reference)
    .maybeSingle();

  if (transactionError) {
    console.error("Could not load Noble payment transaction:", transactionError);
    return respond({ error: "Payment record lookup failed. Paystack should retry." }, 500);
  }
  if (!transaction) {
    console.error("Paystack webhook reference was not found in Noble:", reference);
    return respond({ received: true, ignored: true });
  }
  if (transaction.status === "successful") {
    return respond({ received: true, duplicate: true });
  }

  let verifyResponse: Response;
  try {
    verifyResponse = await fetch(
      "https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference),
      { headers: { Authorization: "Bearer " + paystackSecret } },
    );
  } catch (error) {
    console.error("Paystack transaction verification request failed:", error);
    return respond({ error: "Paystack verification is temporarily unavailable." }, 503);
  }

  const verifyResult = await verifyResponse.json().catch(() => null);
  const payment = verifyResult?.data;
  if (!verifyResponse.ok || !verifyResult?.status || !payment) {
    console.error("Paystack did not return a verifiable transaction:", verifyResult);
    return respond({ error: "Paystack verification is temporarily unavailable." }, 503);
  }

  const expectedKobo = Number(transaction.amount_ngn) * 100;
  if (payment.status !== "success") {
    console.error("Paystack reported a non-success status for a charge.success event:", payment.status);
    return respond({ error: "Paystack has not confirmed final success yet." }, 503);
  }
  if (
    payment.reference !== reference ||
    payment.currency !== "NGN" ||
    !Number.isSafeInteger(expectedKobo) ||
    Number(payment.amount) !== expectedKobo ||
    !Number.isSafeInteger(Number(payment.fees || 0)) ||
    Number(payment.fees || 0) < 0
  ) {
    console.error("Paystack webhook payment did not match Noble's expected transaction:", {
      reference,
      paymentStatus: payment.status,
      currency: payment.currency,
      amount: payment.amount,
      expectedKobo,
    });
    return respond({ received: true, needs_review: true });
  }

  const { data: confirmed, error: confirmError } = await admin.rpc(
    "confirm_paystack_payment_with_fee",
    {
      p_reference: reference,
      p_amount_kobo: Number(payment.amount),
      p_processing_fee_kobo: Number(payment.fees || 0),
    },
  );

  if (confirmError || confirmed !== true) {
    console.error("Noble could not confirm verified Paystack payment:", confirmError);
    return respond({ error: "Verified payment confirmation failed. Paystack should retry." }, 500);
  }

  return respond({ received: true, confirmed: true });
});
