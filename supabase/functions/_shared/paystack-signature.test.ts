import { verifyPaystackSignature } from "./paystack-signature.ts";

const encoder = new TextEncoder();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

async function sign(secret: string, message: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(encoder.encode(secret)),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, toArrayBuffer(message));
  return Array.from(new Uint8Array(signature), (value) => value.toString(16).padStart(2, "0")).join("");
}

Deno.test("Paystack webhook signatures validate current and legacy headers safely", async () => {
  const body = encoder.encode('{"event":"charge.success","data":{"reference":"NOBLE-test"}}');
  const currentSecret = "test-webhook-signing-secret-only";
  const legacySecret = "test-paystack-secret-only";
  Deno.env.set("PAYSTACK_WEBHOOK_SECRET", currentSecret);
  Deno.env.set("PAYSTACK_SECRET_KEY", legacySecret);

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const currentMessage = new Uint8Array(encoder.encode(timestamp + ".").length + body.length);
  currentMessage.set(encoder.encode(timestamp + "."), 0);
  currentMessage.set(body, encoder.encode(timestamp + ".").length);
  const currentSignature = await sign(currentSecret, currentMessage);

  const currentHeaders = new Headers({
    "Paystack-Signature": `t=${timestamp},v1=whk_test:${currentSignature}`,
  });
  if (!(await verifyPaystackSignature(currentHeaders, body))) {
    throw new Error("Current Paystack-Signature should validate.");
  }

  const invalidCurrentHeaders = new Headers({
    "Paystack-Signature": `t=${timestamp},v1=whk_test:${"0".repeat(128)}`,
    "x-paystack-signature": await sign(legacySecret, body),
  });
  if (await verifyPaystackSignature(invalidCurrentHeaders, body)) {
    throw new Error("An invalid current signature must not fall back to the legacy signature.");
  }

  const staleTimestamp = (Math.floor(Date.now() / 1000) - 600).toString();
  const staleMessage = new Uint8Array(encoder.encode(staleTimestamp + ".").length + body.length);
  staleMessage.set(encoder.encode(staleTimestamp + "."), 0);
  staleMessage.set(body, encoder.encode(staleTimestamp + ".").length);
  const staleSignature = await sign(currentSecret, staleMessage);
  const staleHeaders = new Headers({
    "Paystack-Signature": `t=${staleTimestamp},v1=whk_test:${staleSignature}`,
  });
  if (await verifyPaystackSignature(staleHeaders, body)) {
    throw new Error("A stale webhook signature must be rejected.");
  }

  Deno.env.delete("PAYSTACK_WEBHOOK_SECRET");
  const legacyHeaders = new Headers({
    "x-paystack-signature": await sign(legacySecret, body),
  });
  if (!(await verifyPaystackSignature(legacyHeaders, body))) {
    throw new Error("Legacy X-Paystack-Signature should validate while the secret key is active.");
  }

  Deno.env.delete("PAYSTACK_SECRET_KEY");
});
