const encoder = new TextEncoder();
export const GDC_API_BASE = (Deno.env.get("GDC_API_BASE_URL") || "https://neo-sandbox-api.gdc.co.id/snap").replace(/\/$/, "");

export interface GdcCredentials {
  clientKey: string;
  clientSecret: string;
  privateKeyPem: string;
  partnerId: string;
  /** Optional for non-MPM endpoints; MPM requests deliberately omit this header. */
  channelId?: string;
  /** Optional for non-MPM endpoints; MPM requests deliberately omit this header. */
  deviceId?: string;
}

export interface GdcBalanceInfo {
  balanceType?: string;
  amount?: { currency?: string; amount?: string; value?: string };
  availableBalance?: { currency?: string; amount?: string; value?: string } | string;
  holdAmount?: { currency?: string; amount?: string; value?: string } | string;
  floatAmount?: { currency?: string; amount?: string; value?: string } | string;
}

export interface GdcResponse {
  responseCode?: string;
  responseMessage?: string;
  accessToken?: string;
  expiresIn?: string;
  refreshToken?: string;
  accessTokenExpiryTime?: string;
  refreshTokenExpiryTime?: string;
  partnerReferenceNo?: string;
  referenceNo?: string;
  qrContent?: string;
  originalReferenceNo?: string;
  originalPartnerReferenceNo?: string;
  originalExternalId?: string;
  serviceCode?: string;
  latestTransactionStatus?: string;
  transactionStatusDesc?: string;
  paidTime?: string;
  amount?: { value?: string; currency?: string };
  accountNo?: string;
  accountInfos?: GdcBalanceInfo[];
}

export class GdcSnapApiError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly responseCode: string | null,
    public readonly rejectionReason: string,
  ) {
    super("Layanan QRIS belum dapat memproses pembayaran.");
    this.name = "GdcSnapApiError";
  }
}

let tokenCache: { token: string; expiresAt: number } | null = null;
function base64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function pemBytes(pem: string) {
  const normalized = pem.replace(/\\n/g, "\n");
  const match = normalized.match(/-----BEGIN PRIVATE[\s]KEY-----([\s\S]+?)-----END PRIVATE[\s]KEY-----/);
  if (!match) throw new Error("GDC private key must be PKCS#8 PEM");
  const binary = atob(match[1].replace(/\s/g, ""));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function timestamp() { return new Date().toISOString().replace(/\.\d{3}Z$/, "Z"); }
async function timedJson(input: string, init: RequestInit, timeoutMs = 12_000): Promise<{ response: Response; data: GdcResponse }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    const data = await response.json().catch(() => ({})) as GdcResponse;
    return { response, data };
  } finally {
    clearTimeout(timer);
  }
}
export function getGdcCredentials(): GdcCredentials {
  const credentials = {
    clientKey: Deno.env.get("GDC_CLIENT_KEY") || "",
    clientSecret: Deno.env.get("GDC_CLIENT_SECRET") || "",
    privateKeyPem: Deno.env.get("GDC_PRIVATE_KEY_PEM") || "",
    partnerId: Deno.env.get("GDC_PARTNER_ID") || "",
    channelId: Deno.env.get("GDC_CHANNEL_ID")?.trim() || undefined,
    deviceId: Deno.env.get("GDC_DEVICE_ID")?.trim() || undefined,
  };
  if ([credentials.clientKey, credentials.clientSecret, credentials.privateKeyPem, credentials.partnerId].some((value) => !value)) {
    throw new Error("Konfigurasi pembayaran GDC belum lengkap.");
  }
  if (!credentials.channelId) {
    throw new Error("GDC_CHANNEL_ID belum dikonfigurasi.");
  }
  if (!/^[0-9a-f-]{36}$/i.test(credentials.partnerId)) throw new Error("Konfigurasi partner GDC tidak valid.");
  if (!GDC_API_BASE.startsWith("https://")) throw new Error("Base URL GDC harus menggunakan HTTPS.");
  return credentials;
}
async function getAccessToken(credentials: GdcCredentials) {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 30_000) return tokenCache.token;
  const now = timestamp();
  const keyBytes = pemBytes(credentials.privateKeyPem);
  const keyBuffer = new ArrayBuffer(keyBytes.byteLength);
  new Uint8Array(keyBuffer).set(keyBytes);
  const key = await crypto.subtle.importKey("pkcs8", keyBuffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(`${credentials.clientKey}|${now}`));
  const { response: result, data } = await timedJson(`${GDC_API_BASE}/v1.0/access-token/b2b`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Timestamp": now, "Client-Key": credentials.clientKey, "X-Signature": base64(new Uint8Array(signature)) },
    body: JSON.stringify({ grantType: "client_credentials" }),
  });
  if (!result.ok || data.responseCode !== "2007300" || !data.accessToken) {
    const providerMessage = (data.responseMessage || "").toLowerCase();
    const rejectionReason = providerMessage.includes("signature") ? "signature_rejected"
      : providerMessage.includes("timestamp") ? "timestamp_rejected"
      : providerMessage.includes("unknown client") || providerMessage.includes("client") ? "client_rejected"
      : "unclassified";
    console.warn("GDC access-token B2B request rejected", {
      httpStatus: result.status,
      responseCode: data.responseCode || null,
      rejectionReason,
      hasAccessToken: Boolean(data.accessToken),
    });
    throw new Error("Gagal menghubungkan ke layanan QRIS.");
  }
  tokenCache = { token: data.accessToken, expiresAt: Date.now() + Math.max(60, Number(data.expiresIn || 900)) * 1000 };
  return data.accessToken;
}
export async function gdcAccessTokenPost(
  credentials: GdcCredentials,
  path: string,
  body: Record<string, unknown>,
  externalId?: string,
  timeoutMs = 12_000,
): Promise<GdcResponse> {
  const b2bToken = await getAccessToken(credentials);
  const now = timestamp();
  const keyBytes = pemBytes(credentials.privateKeyPem);
  const keyBuffer = new ArrayBuffer(keyBytes.byteLength);
  new Uint8Array(keyBuffer).set(keyBytes);
  const key = await crypto.subtle.importKey("pkcs8", keyBuffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(`${credentials.clientKey}|${now}`));
  const headers: Record<string, string> = {
    Authorization: `Bearer ${b2bToken}`,
    "Client-Key": credentials.clientKey,
    "Content-Type": "application/json",
    "X-TIMESTAMP": now,
    "X-PARTNER-ID": credentials.partnerId,
    "X-EXTERNAL-ID": externalId || crypto.randomUUID(),
    "X-Signature": base64(new Uint8Array(signature)),
  };
  if (credentials.channelId) headers["CHANNEL-ID"] = credentials.channelId;
  if (credentials.deviceId) headers["X-DEVICE-ID"] = credentials.deviceId;
  const { response, data } = await timedJson(`${GDC_API_BASE}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  }, timeoutMs);
  if (!response.ok) {
    const responseCode = typeof data.responseCode === "string" && /^[A-Z0-9-]{1,32}$/i.test(data.responseCode)
      ? data.responseCode
      : null;
    console.warn("GDC access-token endpoint rejected", { path, httpStatus: response.status, responseCode });
    throw new Error("GDC access-token request failed");
  }
  return data;
}
export async function gdcPost(
  credentials: GdcCredentials,
  path: string,
  body: Record<string, unknown>,
  externalId?: string,
  timeoutMs = 12_000,
  options: { includeChannelDeviceHeaders?: boolean; customerAccessToken?: string } = {},
): Promise<GdcResponse> {
  const token = await getAccessToken(credentials);
  const now = timestamp();
  const payloadHash = await sha256(JSON.stringify(body));
  const signingKey = await crypto.subtle.importKey("raw", encoder.encode(credentials.clientSecret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", signingKey, encoder.encode(`POST:${path}:${token}:${payloadHash}:${now}`));
  const { response: result, data } = await timedJson(`${GDC_API_BASE}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.customerAccessToken ? { "Authorization-Customer": `Bearer ${options.customerAccessToken}` } : {}),
      "Content-Type": "application/json",
      "X-TIMESTAMP": now,
      "X-PARTNER-ID": credentials.partnerId,
      "X-EXTERNAL-ID": externalId || crypto.randomUUID(),
      ...(options.includeChannelDeviceHeaders !== false && credentials.deviceId ? { "X-DEVICE-ID": credentials.deviceId } : {}),
      ...(options.includeChannelDeviceHeaders !== false && credentials.channelId ? { "CHANNEL-ID": credentials.channelId } : {}),
      "X-Signature": base64(new Uint8Array(signature)),
    },
    body: JSON.stringify(body),
  }, timeoutMs);
  if (!result.ok) {
    const responseCode = typeof data.responseCode === "string" && /^[A-Z0-9-]{1,32}$/i.test(data.responseCode)
      ? data.responseCode
      : null;
    const providerMessage = (data.responseMessage || "").toLowerCase();
    const safeProviderMessage = typeof data.responseMessage === "string"
      ? data.responseMessage.replace(/[\r\n\t]+/g, " ").slice(0, 160)
      : null;
    const rejectionReason = providerMessage.includes("signature") ? "signature_rejected"
      : providerMessage.includes("timestamp") ? "timestamp_rejected"
      : providerMessage.includes("channel") ? "channel_rejected"
      : providerMessage.includes("merchant") ? "merchant_rejected"
      : providerMessage.includes("account") ? "account_rejected"
      : providerMessage.includes("partner") ? "partner_rejected"
      : providerMessage.includes("external") || providerMessage.includes("duplicate") ? "external_id_or_duplicate_rejected"
      : "unclassified";
    console.warn("GDC SNAP API request rejected", { path, httpStatus: result.status, responseCode, rejectionReason, providerMessage: safeProviderMessage });
    throw new GdcSnapApiError(result.status, responseCode, rejectionReason);
  }
  return data;
}

export async function gdcGet(
  credentials: GdcCredentials,
  path: string,
  externalId?: string,
  timeoutMs = 12_000,
  options: { extraHeaders?: Record<string, string> } = {},
): Promise<GdcResponse> {
  const token = await getAccessToken(credentials);
  const now = timestamp();
  const payloadHash = await sha256("");
  const signingKey = await crypto.subtle.importKey("raw", encoder.encode(credentials.clientSecret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", signingKey, encoder.encode(`GET:${path}:${token}:${payloadHash}:${now}`));
  const { response: result, data } = await timedJson(`${GDC_API_BASE}${path}`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-TIMESTAMP": now,
      "X-PARTNER-ID": credentials.partnerId,
      "X-EXTERNAL-ID": externalId || crypto.randomUUID(),
      ...(credentials.deviceId ? { "X-DEVICE-ID": credentials.deviceId } : {}),
      ...(credentials.channelId ? { "CHANNEL-ID": credentials.channelId } : {}),
      ...(options.extraHeaders || {}),
      "X-Signature": base64(new Uint8Array(signature)),
    },
  }, timeoutMs);
  if (!result.ok) {
    const responseCode = typeof data.responseCode === "string" && /^[A-Z0-9-]{1,32}$/i.test(data.responseCode)
      ? data.responseCode
      : null;
    const providerMessage = (data.responseMessage || "").toLowerCase();
    const normalizedProviderMessage = providerMessage.replace(/[^a-z0-9]/g, "");
    const safeFields = [
      ["contenttype", "Content-Type"],
      ["authorization", "Authorization"],
      ["xtimestamp", "X-TIMESTAMP"],
      ["xpartnerid", "X-PARTNER-ID"],
      ["xexternalid", "X-EXTERNAL-ID"],
      ["xsignature", "X-Signature"],
      ["channelid", "CHANNEL-ID"],
    ] as const;
    const requiredField = safeFields.find(([key]) => normalizedProviderMessage.includes(key))?.[1] ?? null;
    const rejectionReason = result.status === 400 && responseCode === "400B002" ? "mandatory_field_invalid"
      : providerMessage.includes("signature") ? "signature_rejected"
      : providerMessage.includes("timestamp") ? "timestamp_rejected"
      : providerMessage.includes("channel") ? "channel_rejected"
      : providerMessage.includes("merchant") ? "merchant_rejected"
      : providerMessage.includes("partner") ? "partner_rejected"
      : providerMessage.includes("client") ? "client_rejected"
      : "unclassified";
    console.warn("GDC SNAP API GET request rejected", {
      path,
      httpStatus: result.status,
      responseCode,
      rejectionReason,
      requiredField,
      hasChannelId: Boolean(credentials.channelId),
    });
    throw new Error("Daftar bank GDC belum dapat dimuat.");
  }
  return data;
}
