import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { gdcGet, gdcPost, getGdcCredentials, type GdcResponse } from "../_shared/gdcSnap.ts";

const API = {
  getAuthCode: "/v1.0/get-auth-code",
  accountBinding: "/v1.0/registration-account-binding",
  accessTokenB2b2c: "/v1.0/access-token/b2b2c",
} as const;
const DEFAULT_ORIGIN = "https://staging.sadesa.id";
const CORS_HEADERS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Vary": "Origin",
};
type AdminClient = SupabaseClient;
type Binding = {
  id: string;
  mobile_number: string;
  device_id: string;
  state_hash: string;
  state_expires_at: string;
  auth_code_ciphertext: string | null;
  refresh_token_ciphertext: string | null;
  status: string;
};
type BindingResponse = GdcResponse & {
  nextAction?: string;
  authCode?: string;
  state?: string;
  refreshToken?: string;
  accessToken?: string;
  accessTokenExpiryTime?: string;
  refreshTokenExpiryTime?: string;
};

function allowedOrigin(req: Request): string {
  const origin = req.headers.get("origin") || "";
  return origin === DEFAULT_ORIGIN || origin === "https://sadesa.id" || origin === "https://www.sadesa.id" ? origin : DEFAULT_ORIGIN;
}
function response(req: Request, payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { ...CORS_HEADERS, "Access-Control-Allow-Origin": allowedOrigin(req), "Content-Type": "application/json" } });
}
function html(message: string, status = 200): Response {
  const safe = message.replace(/[&<>"']/g, (value) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[value] || value);
  return new Response(`<!doctype html><meta charset="utf-8"><title>GDC binding</title><p>${safe}</p>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
function sha256(value: string): Promise<string> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)).then((digest) => [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(""));
}
function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function bytesFromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
async function vaultKey(): Promise<CryptoKey> {
  const raw = Deno.env.get("GDC_PAYOUT_AUTH_ENCRYPTION_KEY")?.trim() || "";
  if (!raw) throw new Error("GDC_PAYOUT_AUTH_ENCRYPTION_KEY is missing");
  const bytes = bytesFromBase64(raw);
  if (bytes.byteLength !== 32) throw new Error("GDC_PAYOUT_AUTH_ENCRYPTION_KEY must decode to 32 bytes");
  const buffer = new ArrayBuffer(bytes.byteLength); new Uint8Array(buffer).set(bytes);
  return crypto.subtle.importKey("raw", buffer, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function encryptSecret(value: string): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, await vaultKey(), new TextEncoder().encode(value));
  return `${base64(nonce)}.${base64(new Uint8Array(encrypted))}`;
}
async function decryptSecret(value: string): Promise<string> {
  const [noncePart, payloadPart] = value.split(".");
  if (!noncePart || !payloadPart) throw new Error("Encrypted token format is invalid");
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytesFromBase64(noncePart) }, await vaultKey(), bytesFromBase64(payloadPart));
  return new TextDecoder().decode(plaintext);
}
function mobileNumber(value: unknown): string {
  const normalized = typeof value === "string" ? value.replace(/[\s+()-]/g, "") : "";
  if (!/^628\d{8,13}$/.test(normalized)) throw new Error("GDC mobile number must use Indonesian 628... format");
  return normalized;
}
function deviceId(value: unknown): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) throw new Error("GDC deviceId must be UUIDv4");
  return normalized;
}
function redirectUrl(): string {
  return (Deno.env.get("GDC_B2B2C_REDIRECT_URL") || "https://oinpwkiztwthtefsrvdo.supabase.co/functions/v1/gdc-b2b2c-binding/callback").trim();
}
function serviceClient(): AdminClient {
  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !serviceRoleKey) throw new Error("Supabase service configuration is incomplete");
  return createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
}
function supabaseClients(req: Request): { user: AdminClient; admin: AdminClient; userId: string } | Response {
  const url = Deno.env.get("SUPABASE_URL") || ""; const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || ""; const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || ""; const authorization = req.headers.get("authorization") || "";
  if (!url || !serviceRoleKey || !anonKey) return response(req, { error: "Supabase function configuration is incomplete." }, 500);
  if (!/^Bearer\s+\S+$/i.test(authorization)) return response(req, { error: "Login is required." }, 401);
  const token = authorization.replace(/^Bearer\s+/, "");
  const user = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: authorization } } });
  return { user, admin: createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }), userId: token };
}
async function requireAdmin(req: Request): Promise<{ admin: AdminClient; userId: string } | Response> {
  const context = supabaseClients(req); if (context instanceof Response) return context;
  const token = req.headers.get("authorization")!.replace(/^Bearer\s+/i, "");
  const { data, error } = await context.user.auth.getUser(token);
  if (error || !data.user) return response(req, { error: "Login session is invalid or expired." }, 401);
  const { data: isAdmin, error: adminError } = await context.user.rpc("is_admin");
  if (adminError || isAdmin !== true) return response(req, { error: "Finance administrator access is required." }, 403);
  return { admin: context.admin, userId: data.user.id };
}
async function startBinding(req: Request, input: Record<string, unknown>): Promise<Response> {
  const context = await requireAdmin(req); if (context instanceof Response) return context;
  const mobile = mobileNumber(input.mobile_number || Deno.env.get("GDC_B2B2C_MOBILE_NUMBER") || "6281234567890");
  const device = deviceId(input.device_id || Deno.env.get("GDC_B2B2C_DEVICE_ID") || "9df6463d-955c-440b-a446-59c53c56cb2d");
  const state = crypto.randomUUID();
  const stateHash = await sha256(state);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const { error: insertError } = await context.admin.from("gdc_b2b2c_bindings").insert({ mobile_number: mobile, device_id: device, state_hash: stateHash, state_expires_at: expiresAt, status: "STARTED" });
  if (insertError) throw new Error("Unable to create GDC binding state");
  const credentials = getGdcCredentials();
  const query = new URLSearchParams({ state, redirectUrl: redirectUrl(), scopes: "LINKAGE", mobileNumber: mobile, deviceId: device });
  const authResult = await gdcGet(credentials, `${API.getAuthCode}?${query.toString()}`, crypto.randomUUID(), 12_000, { extraHeaders: { "X-DEVICE-ID": device, Origin: DEFAULT_ORIGIN } }) as BindingResponse;
  if (authResult.responseCode !== "2001300" || !authResult.authCode || (authResult.state && authResult.state !== state)) throw new Error("GDC did not return a valid auth code state");
  const merchantId = (Deno.env.get("GDC_B2B2C_MERCHANT_ID") || "").trim();
  const bindingUserId = (Deno.env.get("GDC_B2B2C_USER_ID") || "Sadesa Finance").trim();
  if (!merchantId) throw new Error("GDC_B2B2C_MERCHANT_ID is missing");
  const additionalData: Record<string, string> = { userId: bindingUserId };
  const bindingEmail = (Deno.env.get("GDC_B2B2C_EMAIL") || "").trim();
  if (bindingEmail) additionalData.email = bindingEmail;
  const result = await gdcPost(credentials, API.accountBinding, { partnerReferenceNo: crypto.randomUUID(), msisdn: mobile, merchantId, additionalData, additionalInfo: { deviceId: device } }, crypto.randomUUID()) as BindingResponse;
  const nextAction = typeof result.nextAction === "string" && /^https:\/\/neo-sandbox-partner\.gdc\.co\.id\/webview\/(account-binding|account-registration)\?token=/i.test(result.nextAction) ? result.nextAction : "";
  if (result.responseCode !== "2000700" || !nextAction) throw new Error("GDC did not return a valid binding nextAction");
  await context.admin.from("gdc_b2b2c_bindings").update({ auth_code_ciphertext: await encryptSecret(authResult.authCode), status: "CUSTOMER_ACTION_REQUIRED", updated_at: new Date().toISOString() }).eq("state_hash", stateHash);
  return response(req, { status: "CUSTOMER_ACTION_REQUIRED", next_action: nextAction, expires_at: expiresAt, mobile_number_masked: `${mobile.slice(0, 4)}••••${mobile.slice(-3)}`, device_id: device });
}
async function redeem(state: string, authCode: string, admin: AdminClient): Promise<void> {
  const stateHash = await sha256(state);
  const { data, error } = await admin.from("gdc_b2b2c_bindings").select("id,mobile_number,device_id,state_hash,state_expires_at,auth_code_ciphertext,refresh_token_ciphertext,status").eq("state_hash", stateHash).maybeSingle();
  if (error || !data) throw new Error("GDC binding state was not found");
  const binding = data as Binding;
  if (new Date(binding.state_expires_at).getTime() < Date.now()) { await admin.from("gdc_b2b2c_bindings").update({ status: "EXPIRED", updated_at: new Date().toISOString() }).eq("id", binding.id); throw new Error("GDC binding state expired"); }
  const storedAuthCode = binding.auth_code_ciphertext ? await decryptSecret(binding.auth_code_ciphertext) : "";
  if (authCode && storedAuthCode && authCode !== storedAuthCode) throw new Error("GDC auth code does not match binding state");
  const savedAuthCode = storedAuthCode || authCode;
  if (!savedAuthCode) throw new Error("GDC auth code is unavailable");
  const result = await gdcPost(getGdcCredentials(), API.accessTokenB2b2c, { grantType: "authorization_code", authCode: savedAuthCode, refreshToken: "", additionalInfo: { deviceId: binding.device_id } }, crypto.randomUUID()) as BindingResponse;
  if (result.responseCode !== "2007400" || !result.accessToken || !result.refreshToken || !result.accessTokenExpiryTime || !result.refreshTokenExpiryTime) throw new Error("GDC did not return a complete B2B2C token pair");
  await admin.from("gdc_b2b2c_bindings").update({ auth_code_hash: await sha256(savedAuthCode), auth_code_ciphertext: null, access_token_ciphertext: await encryptSecret(result.accessToken), refresh_token_ciphertext: await encryptSecret(result.refreshToken), access_token_expires_at: result.accessTokenExpiryTime, refresh_token_expires_at: result.refreshTokenExpiryTime, status: "BOUND", last_provider_code: result.responseCode, updated_at: new Date().toISOString() }).eq("id", binding.id);
}
async function callback(req: Request): Promise<Response> {
  const url = new URL(req.url); let state = url.searchParams.get("state") || ""; let authCode = url.searchParams.get("authCode") || url.searchParams.get("auth_code") || url.searchParams.get("code") || "";
  if (req.method === "POST") { const body = await req.json().catch(() => ({})) as Record<string, unknown>; state ||= typeof body.state === "string" ? body.state : ""; authCode ||= typeof body.authCode === "string" ? body.authCode : typeof body.auth_code === "string" ? body.auth_code : ""; }
  if (!state || state.length > 256 || authCode.length > 2048) return html("Binding GDC tidak lengkap.", 400);
  try { await redeem(state, authCode, serviceClient()); return html("Binding GDC berhasil. Sesi ini dapat ditutup."); } catch (error) { console.warn("GDC B2B2C callback failed", error instanceof Error ? error.name : "unknown"); return html("Binding GDC belum berhasil. Silakan ulangi dari Sadesa.", 502); }
}
async function refresh(req: Request): Promise<Response> {
  const context = await requireAdmin(req); if (context instanceof Response) return context;
  const { data, error } = await context.admin.from("gdc_b2b2c_bindings").select("id,device_id,refresh_token_ciphertext,status").eq("status", "BOUND").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error || !data?.refresh_token_ciphertext) return response(req, { error: "Belum ada binding GDC aktif." }, 409);
  const refreshToken = await decryptSecret(data.refresh_token_ciphertext);
  const result = await gdcPost(getGdcCredentials(), API.accessTokenB2b2c, { grantType: "refresh_token", authCode: "", refreshToken, additionalInfo: { deviceId: data.device_id } }, crypto.randomUUID()) as BindingResponse;
  if (result.responseCode !== "2007400" || !result.accessToken || !result.refreshToken) throw new Error("GDC token refresh failed");
  await context.admin.from("gdc_b2b2c_bindings").update({ access_token_ciphertext: await encryptSecret(result.accessToken), refresh_token_ciphertext: await encryptSecret(result.refreshToken), access_token_expires_at: result.accessTokenExpiryTime || null, refresh_token_expires_at: result.refreshTokenExpiryTime || null, last_provider_code: result.responseCode, updated_at: new Date().toISOString() }).eq("id", data.id);
  return response(req, { status: "B2B2C_TOKEN_REFRESHED", access_token_expires_at: result.accessTokenExpiryTime || null, refresh_token_expires_at: result.refreshTokenExpiryTime || null });
}
async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS_HEADERS, "Access-Control-Allow-Origin": allowedOrigin(req) } });
  const url = new URL(req.url);
  if (url.pathname.endsWith("/callback")) return callback(req);
  if (req.method !== "POST") return response(req, { error: "Method not allowed" }, 405);
  const input = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = typeof input.action === "string" ? input.action : "";
  if (action === "start_binding") return startBinding(req, input);
  if (action === "refresh_token") return refresh(req);
  if (action === "status") { const context = await requireAdmin(req); if (context instanceof Response) return context; const { data } = await context.admin.from("gdc_b2b2c_bindings").select("status,mobile_number,device_id,access_token_expires_at,refresh_token_expires_at,created_at,updated_at").order("created_at", { ascending: false }).limit(1).maybeSingle(); return response(req, { status: data?.status || "NOT_BOUND", mobile_number_masked: data?.mobile_number ? `${data.mobile_number.slice(0, 4)}••••${data.mobile_number.slice(-3)}` : null, device_id: data?.device_id || null, access_token_expires_at: data?.access_token_expires_at || null, refresh_token_expires_at: data?.refresh_token_expires_at || null }); }
  return response(req, { error: "Unknown binding action." }, 400);
}
serve((req) => handle(req).catch((error) => { console.warn("GDC B2B2C binding error", error instanceof Error ? error.name : "unknown"); return response(req, { error: "GDC B2B2C binding belum dapat diproses." }, 502); }));
