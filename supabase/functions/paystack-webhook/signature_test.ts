import { verifyPaystackSignature } from "../_shared/paystack-signature.ts";

const encoder = new TextEncoder();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function joinBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const result = new Uint8Array(first.length + second.length);
  result.set(first);
  result.set(second, first.length);
  return result;
}

async function sign(secret: string, body: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(encoder.encode(secret)),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, toArrayBuffer(body));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

Deno.test("accepts a valid timestamped Paystack signing-secret signature", async () => {
  const now = 1760000000;
  const secret = "whsec_test_noble_marketplace";
  const body = encoder.encode('{"event":"charge.success","data":{"reference":"NOBLE-TEST"}}');
  const timestamp = String(now);
  const signature = await sign(secret, joinBytes(encoder.encode(timestamp + "."), body));
  const headers = new Headers({ "Paystack-Signature": `t=${timestamp},v1=whk_test:${signature}` });
  if (!(await verifyPaystackSignature(headers, body, secret, "sk_test_legacy", now))) {
    throw new Error("Valid timestamped signature was rejected");
  }
});

Deno.test("accepts both signing secrets during a real secret rotation", async () => {
  const now = 1760000000;
  const oldSecret = "whsec_previous_test_secret";
  const newSecret = "whsec_current_test_secret";
  const body = encoder.encode('{"event":"charge.success"}');
  const timestamp = String(now);
  const signedBody = joinBytes(encoder.encode(timestamp + "."), body);
  const oldSignature = await sign(oldSecret, signedBody);
  const newSignature = await sign(newSecret, signedBody);
  const headers = new Headers({
    "Paystack-Signature": `t=${timestamp},v1=whk_old:${oldSignature},v1=whk_new:${newSignature}`,
  });
  if (!(await verifyPaystackSignature(headers, body, [oldSecret, newSecret], null, now))) {
    throw new Error("A valid signature from the overlapping rotation secrets was rejected");
  }
});

Deno.test("accepts the matching current secret among multiple v1 signatures", async () => {
  const now = 1760000000;
  const currentSecret = "whsec_current_test_secret";
  const body = encoder.encode('{"event":"charge.success"}');
  const timestamp = String(now);
  const signature = await sign(currentSecret, joinBytes(encoder.encode(timestamp + "."), body));
  const headers = new Headers({
    "Paystack-Signature": `t=${timestamp},v1=whk_previous:${"0".repeat(128)},v1=whk_current:${signature}`,
  });
  if (!(await verifyPaystackSignature(headers, body, currentSecret, null, now))) {
    throw new Error("Matching current v1 signature was rejected");
  }
});

Deno.test("rejects timestamped signatures outside the five-minute replay window", async () => {
  const now = 1760000000;
  const secret = "whsec_test_noble_marketplace";
  const body = encoder.encode('{"event":"charge.success"}');
  const timestamp = String(now - 301);
  const signature = await sign(secret, joinBytes(encoder.encode(timestamp + "."), body));
  const headers = new Headers({ "Paystack-Signature": `t=${timestamp},v1=whk_test:${signature}` });
  if (await verifyPaystackSignature(headers, body, secret, null, now)) {
    throw new Error("Stale webhook signature was accepted");
  }
});

Deno.test("rejects a tampered raw body", async () => {
  const now = 1760000000;
  const secret = "whsec_test_noble_marketplace";
  const body = encoder.encode('{"event":"charge.success"}');
  const signature = await sign(secret, joinBytes(encoder.encode(String(now) + "."), body));
  const headers = new Headers({ "Paystack-Signature": `t=${now},v1=whk_test:${signature}` });
  if (await verifyPaystackSignature(headers, encoder.encode('{"event":"charge.failed"}'), secret, null, now)) {
    throw new Error("Tampered webhook body was accepted");
  }
});

Deno.test("supports the legacy X-Paystack-Signature header when no new header exists", async () => {
  const secret = "sk_test_noble_legacy";
  const body = encoder.encode('{"event":"charge.success"}');
  const signature = await sign(secret, body);
  const headers = new Headers({ "x-paystack-signature": signature });
  if (!(await verifyPaystackSignature(headers, body, null, secret, 1760000000))) {
    throw new Error("Valid legacy signature was rejected");
  }
});

Deno.test("does not fall back to legacy when a present new header is invalid", async () => {
  const now = 1760000000;
  const webhookSecret = "whsec_test_noble_marketplace";
  const legacySecret = "sk_test_noble_legacy";
  const body = encoder.encode('{"event":"charge.success"}');
  const legacy = await sign(legacySecret, body);
  const headers = new Headers({
    "Paystack-Signature": `t=${now},v1=whk_test:${"0".repeat(128)}`,
    "x-paystack-signature": legacy,
  });
  if (await verifyPaystackSignature(headers, body, webhookSecret, legacySecret, now)) {
    throw new Error("Invalid active signing-secret header incorrectly fell back to legacy");
  }
});

Deno.test("does not accept legacy when the new header is present but no signing secret is configured", async () => {
  const legacySecret = "sk_test_noble_legacy";
  const body = encoder.encode('{"event":"charge.success"}');
  const legacy = await sign(legacySecret, body);
  const headers = new Headers({
    "Paystack-Signature": "t=1760000000,v1=whk_test:" + "0".repeat(128),
    "x-paystack-signature": legacy,
  });
  if (await verifyPaystackSignature(headers, body, null, legacySecret, 1760000000)) {
    throw new Error("Legacy signature was accepted despite a present new-format header");
  }
});
