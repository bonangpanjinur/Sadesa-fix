const encoder = new TextEncoder();

type JwtPayload = {
  iss: string;
  aud: string;
  sub: string;
  iat: number;
  exp: number;
};

function decodeBase64(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(normalized);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pemBytes(pem: string, kind: "PUBLIC" | "PRIVATE"): Uint8Array {
  const normalized = pem.replace(/\\n/g, "\n");
  const match = normalized.match(new RegExp(`-----BEGIN ${kind} KEY-----([\\s\\S]+?)-----END ${kind} KEY-----`));
  if (!match) throw new Error(`GDC ${kind.toLowerCase()} key must be PEM`);
  return decodeBase64(match[1].replace(/\s/g, ""));
}

async function importGdcPublicKey(publicKeyPem: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "spki",
    pemBytes(publicKeyPem, "PUBLIC"),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

async function verifyRsa(value: string, signatureBase64: string, publicKeyPem: string): Promise<boolean> {
  try {
    const key = await importGdcPublicKey(publicKeyPem);
    return crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      decodeBase64(signatureBase64),
      encoder.encode(value),
    );
  } catch {
    return false;
  }
}

async function hmacSha256(value: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

async function hmacSha512(value: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseJwt(token: string): { header: Record<string, unknown>; payload: JwtPayload; signingInput: string; signature: Uint8Array } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(decodeBase64(parts[0]))) as Record<string, unknown>;
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64(parts[1]))) as JwtPayload;
    return { header, payload, signingInput: `${parts[0]}.${parts[1]}`, signature: decodeBase64(parts[2]) };
  } catch {
    return null;
  }
}

export function callbackClientKey(): string {
  return (Deno.env.get("GDC_CALLBACK_CLIENT_KEY") || Deno.env.get("GDC_CLIENT_KEY") || "").trim();
}

export function callbackPublicKey(): string {
  return (Deno.env.get("GDC_PUBLIC_KEY_PEM") || "").trim();
}

export function callbackTokenSecret(): string {
  return (Deno.env.get("GDC_CALLBACK_TOKEN_SECRET") || "").trim();
}

/** Client secret used to verify GDC's SNAP transactional/API signatures. */
export function callbackApiSecret(): string {
  return (Deno.env.get("GDC_CALLBACK_CLIENT_SECRET") || Deno.env.get("GDC_CLIENT_SECRET") || "").trim();
}

export async function issueCallbackAccessToken(subject: string, secret: string, ttlSeconds = 900): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = encodeBase64Url(encoder.encode(JSON.stringify({ iss: "sadesa.id", aud: "gdc-callback", sub: subject, iat: now, exp: now + ttlSeconds })));
  const input = `${header}.${payload}`;
  return `${input}.${encodeBase64Url(await hmacSha256(input, secret))}`;
}

export async function verifyCallbackAccessToken(token: string, secret: string): Promise<boolean> {
  const parsed = parseJwt(token);
  if (!parsed || parsed.header.alg !== "HS256" || parsed.header.typ !== "JWT") return false;
  const expected = await hmacSha256(parsed.signingInput, secret);
  if (expected.length !== parsed.signature.length || expected.some((byte, index) => byte !== parsed.signature[index])) return false;
  return parsed.payload.iss === "sadesa.id" && parsed.payload.aud === "gdc-callback"
    && typeof parsed.payload.exp === "number" && parsed.payload.exp > Math.floor(Date.now() / 1000);
}

export async function verifyCallbackTokenRequest(clientKey: string, timestamp: string, signature: string, publicKey: string): Promise<boolean> {
  return verifyRsa(`${clientKey}|${timestamp}`, signature, publicKey);
}

export async function verifySnapCallbackRequest(req: Request, body: Uint8Array, clientSecret: string, tokenSecret: string): Promise<boolean> {
  const authorization = req.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!clientSecret || !/^Bearer\s+\S+$/i.test(authorization) || !await verifyCallbackAccessToken(token, tokenSecret)) return false;
  const signature = req.headers.get("X-Signature") || "";
  const timestamp = req.headers.get("X-TIMESTAMP") || "";
  if (!signature || !timestamp) return false;
  let compactBody: string;
  try {
    compactBody = JSON.stringify(JSON.parse(new TextDecoder().decode(body)));
  } catch {
    return false;
  }
  const payloadHash = await sha256Hex(compactBody);
  const pathname = new URL(req.url).pathname;
  // SNAP API signatures are symmetric HMAC-SHA512 over the method, full
  // request path, bearer token, minified-payload digest, and timestamp.
  const stringToSign = `${req.method}:${pathname}:${token}:${payloadHash}:${timestamp}`;
  const expected = await hmacSha512(stringToSign, clientSecret);
  let supplied: Uint8Array;
  try {
    supplied = decodeBase64(signature);
  } catch {
    return false;
  }
  if (supplied.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ supplied[index];
  return difference === 0;
}
