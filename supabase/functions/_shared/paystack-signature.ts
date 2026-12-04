const encoder = new TextEncoder();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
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
  webhookSecrets: string | readonly string[] | null | undefined,
  secretKey: string | null | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const currentSignature = headers.get("Paystack-Signature");

  // When Paystack sends the new header, it must validate with a configured
  // signing secret. Never fall back to the deprecated header for a bad v1 event.
  if (currentSignature !== null) {
    const secrets = (typeof webhookSecrets === "string"
      ? [webhookSecrets]
      : webhookSecrets ?? [])
      .map((secret) => secret.trim())
      .filter((secret) => secret.length > 0);
    if (secrets.length === 0) return false;

    const parts = currentSignature.split(",").map((part) => part.trim());
    const timestamps = parts.filter((part) => part.startsWith("t="));
    const entries = parts
      .filter((part) => part.startsWith("v1="))
      .map((part) => {
        const value = part.slice(3);
        const separator = value.indexOf(":");
        return separator > 0
          ? { keyId: value.slice(0, separator), signature: value.slice(separator + 1) }
          : null;
      })
      .filter((entry): entry is { keyId: string; signature: string } =>
        entry !== null && entry.keyId.startsWith("whk_") && /^[0-9a-f]{128}$/i.test(entry.signature)
      );

    if (timestamps.length !== 1 || entries.length === 0) return false;
    const timestamp = timestamps[0].slice(2);
    if (!/^\d+$/.test(timestamp)) return false;
    const signedAt = Number(timestamp);
    if (!Number.isSafeInteger(signedAt) || Math.abs(nowSeconds - signedAt) > 300) return false;

    const signedBody = joinBytes(encoder.encode(timestamp + "."), rawBody);
    for (const secret of secrets) {
      const expected = await hmacSha512(secret, signedBody);
      if (entries.some((entry) => safeHexEqual(entry.signature, expected))) return true;
    }
    return false;
  }

  // Compatibility path for Paystack's deprecated X-Paystack-Signature header.
  const legacySignature = headers.get("x-paystack-signature");
  if (!legacySignature || !secretKey) return false;
  const expected = await hmacSha512(secretKey, rawBody);
  return safeHexEqual(legacySignature, expected);
}
