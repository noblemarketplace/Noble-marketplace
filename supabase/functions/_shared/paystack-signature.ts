const encoder = new TextEncoder();

function joinBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const output = new Uint8Array(first.length + second.length);
  output.set(first, 0);
  output.set(second, first.length);
  return output;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
}

function safeHexEqual(left: string, right: string): boolean {
  if (!/^[0-9a-f]{128}$/i.test(left) || !/^[0-9a-f]{128}$/i.test(right)) return false;
  let difference = 0;
  const normalizedLeft = left.toLowerCase();
  const normalizedRight = right.toLowerCase();
  for (let index = 0; index < 128; index += 1) {
    difference |= normalizedLeft.charCodeAt(index) ^ normalizedRight.charCodeAt(index);
  }
  return difference === 0;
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

export async function verifyPaystackSignature(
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
