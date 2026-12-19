import { gdcAccessTokenPost, getGdcCredentials, type GdcResponse } from "./gdcSnap.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";

const TABLE = "gdc_b2b2c_bindings";
const REFRESH_SKEW_MS = 45_000;
const WAIT_RETRIES = 25;
const WAIT_INTERVAL_MS = 200;

type AdminClient = SupabaseClient;
type BindingTokenRow = {
  id: string;
  mobile_number: string;
  device_id: string;
  status: string;
  access_token_ciphertext: string | null;
  refresh_token_ciphertext: string | null;
  access_token_expires_at: string | null;
  refresh_token_expires_at: string | null;
  refresh_lock_id: string | null;
  updated_at: string;
};
type B2b2cTokenResponse = GdcResponse & {
  refreshToken?: string;
  accessTokenExpiryTime?: string;
  refreshTokenExpiryTime?: string;
};
const GDC_MOBILE_NUMBER = /^628\d{8,13}$/;
const GDC_DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return crypto.subtle.importKey("raw", buffer, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function encryptGdcSecret(value: string): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    await vaultKey(),
    new TextEncoder().encode(value),
  );
  return `${base64(nonce)}.${base64(new Uint8Array(encrypted))}`;
}
export async function decryptGdcSecret(value: string): Promise<string> {
  const [noncePart, payloadPart] = value.split(".");
  if (!noncePart || !payloadPart) throw new Error("Encrypted token format is invalid");
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytesFromBase64(noncePart) },
    await vaultKey(),
    bytesFromBase64(payloadPart),
  );
  return new TextDecoder().decode(plaintext);
}

function tokenIsFresh(row: BindingTokenRow, now = Date.now()): boolean {
  const expiresAt = row.access_token_expires_at ? Date.parse(row.access_token_expires_at) : NaN;
  return Boolean(row.access_token_ciphertext) && Number.isFinite(expiresAt) && expiresAt > now + REFRESH_SKEW_MS;
}
function validateBindingIdentity(row: BindingTokenRow): void {
  if (!GDC_MOBILE_NUMBER.test(row.mobile_number)) {
    throw new Error("GDC B2B2C binding has an invalid customer mobile number");
  }
  if (!GDC_DEVICE_ID.test(row.device_id)) {
    throw new Error("GDC B2B2C binding has an invalid device UUID");
  }
}
function validateAccessToken(value: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("GDC B2B2C access token is unavailable; binding is required");
  }
  return value;
}
async function loadBinding(admin: AdminClient, id?: string): Promise<BindingTokenRow | null> {
  let query = admin.from(TABLE).select(
    "id,mobile_number,device_id,status,access_token_ciphertext,refresh_token_ciphertext,access_token_expires_at,refresh_token_expires_at,refresh_lock_id,updated_at",
  );
  if (id) query = query.eq("id", id);
  else query = query.eq("status", "BOUND").order("created_at", { ascending: false }).limit(1);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error("Unable to load GDC B2B2C token state");
  return data as BindingTokenRow | null;
}
async function claimRefreshLock(admin: AdminClient, id: string, lockId: string): Promise<boolean> {
  const { data, error } = await admin.rpc("gdc_b2b2c_claim_refresh_lock", {
    p_binding_id: id,
    p_lock_id: lockId,
  });
  if (error) throw new Error("Unable to coordinate GDC token refresh");
  return data === true;
}
async function releaseRefreshLock(admin: AdminClient, id: string, lockId: string): Promise<void> {
  const { error } = await admin.rpc("gdc_b2b2c_release_refresh_lock", {
    p_binding_id: id,
    p_lock_id: lockId,
  });
  if (error) console.warn("GDC B2B2C refresh lock release deferred to lease expiry");
}
function expiry(value: string | undefined): string | null {
  if (!value) return null;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && millis > Date.now() ? new Date(millis).toISOString() : null;
}

async function refreshBinding(
  admin: AdminClient,
  initial: BindingTokenRow,
  force: boolean,
): Promise<{ accessToken: string; accessTokenExpiryTime: string; refreshTokenExpiryTime: string }> {
  validateBindingIdentity(initial);
  const lockId = crypto.randomUUID();
  for (let attempt = 0; attempt < WAIT_RETRIES; attempt += 1) {
    const claimed = await claimRefreshLock(admin, initial.id, lockId);
    if (claimed) {
      try {
        const row = await loadBinding(admin, initial.id);
        if (!row || row.status !== "BOUND") throw new Error("GDC B2B2C binding is unavailable");
        validateBindingIdentity(row);
        // A concurrent refresh may have completed while this caller waited for the lock.
        if (row.updated_at !== initial.updated_at && tokenIsFresh(row)) {
          return {
            accessToken: validateAccessToken(await decryptGdcSecret(row.access_token_ciphertext!)),
            accessTokenExpiryTime: row.access_token_expires_at!,
            refreshTokenExpiryTime: row.refresh_token_expires_at || "",
          };
        }
        if (!force && tokenIsFresh(row)) {
          return {
            accessToken: validateAccessToken(await decryptGdcSecret(row.access_token_ciphertext!)),
            accessTokenExpiryTime: row.access_token_expires_at!,
            refreshTokenExpiryTime: row.refresh_token_expires_at || "",
          };
        }
        if (!row.refresh_token_ciphertext) throw new Error("GDC B2B2C refresh token is unavailable; binding is required");
        const refreshExpiry = row.refresh_token_expires_at ? Date.parse(row.refresh_token_expires_at) : NaN;
        if (!Number.isFinite(refreshExpiry) || refreshExpiry <= Date.now()) {
          await admin.from(TABLE).update({ status: "FAILED", last_provider_code: "REFRESH_TOKEN_EXPIRED" })
            .eq("id", row.id).eq("refresh_lock_id", lockId);
          throw new Error("GDC B2B2C refresh token expired; a new customer binding is required");
        }

        let response: B2b2cTokenResponse;
        try {
          const refreshToken = await decryptGdcSecret(row.refresh_token_ciphertext);
          response = await gdcAccessTokenPost(
            getGdcCredentials(),
            "/v1.0/access-token/b2b2c",
            {
              grantType: "refresh_token",
              authCode: "",
              refreshToken,
              additionalInfo: { deviceId: row.device_id },
            },
            crypto.randomUUID(),
          ) as B2b2cTokenResponse;
          const accessExpires = expiry(response.accessTokenExpiryTime);
          const refreshExpires = expiry(response.refreshTokenExpiryTime);
          if (response.responseCode !== "2007400" || !response.accessToken || !response.refreshToken || !accessExpires || !refreshExpires) {
            throw new Error("GDC returned an incomplete B2B2C token pair");
          }
          const [accessCiphertext, refreshCiphertext] = await Promise.all([
            encryptGdcSecret(response.accessToken),
            encryptGdcSecret(response.refreshToken),
          ]);
          const { data, error } = await admin.from(TABLE).update({
            access_token_ciphertext: accessCiphertext,
            refresh_token_ciphertext: refreshCiphertext,
            access_token_expires_at: accessExpires,
            refresh_token_expires_at: refreshExpires,
            last_provider_code: response.responseCode,
            updated_at: new Date().toISOString(),
          }).eq("id", row.id).eq("refresh_lock_id", lockId).select("id").maybeSingle();
          if (error || !data) throw new Error("Unable to persist rotated GDC B2B2C token pair");
          return {
            accessToken: response.accessToken,
            accessTokenExpiryTime: accessExpires,
            refreshTokenExpiryTime: refreshExpires,
          };
        } catch (error) {
          // A refresh request may rotate the provider token even if its response or our DB write fails.
          // Invalidate this binding locally rather than risk reusing a possibly consumed refresh token.
          await admin.from(TABLE).update({ status: "FAILED", last_provider_code: "TOKEN_REFRESH_UNCERTAIN" })
            .eq("id", row.id).eq("refresh_lock_id", lockId);
          throw error;
        }
      } finally {
        await releaseRefreshLock(admin, initial.id, lockId);
      }
    }

    const latest = await loadBinding(admin, initial.id);
    if (!latest || latest.status !== "BOUND") throw new Error("GDC B2B2C binding is unavailable");
    validateBindingIdentity(latest);
    if (tokenIsFresh(latest) && (!force || latest.updated_at !== initial.updated_at)) {
      return {
        accessToken: validateAccessToken(await decryptGdcSecret(latest.access_token_ciphertext!)),
        accessTokenExpiryTime: latest.access_token_expires_at!,
        refreshTokenExpiryTime: latest.refresh_token_expires_at || "",
      };
    }
    await new Promise((resolve) => setTimeout(resolve, WAIT_INTERVAL_MS));
  }
  throw new Error("GDC B2B2C token refresh is busy; retry later");
}

export async function getGdcB2b2cAccessToken(admin: AdminClient): Promise<string> {
  const row = await loadBinding(admin);
  if (!row || row.status !== "BOUND") throw new Error("No active GDC B2B2C customer binding is available");
  validateBindingIdentity(row);
  if (tokenIsFresh(row)) return validateAccessToken(await decryptGdcSecret(row.access_token_ciphertext!));
  const refreshed = await refreshBinding(admin, row, false);
  return refreshed.accessToken;
}

export async function getGdcB2b2cCustomerContext(
  admin: AdminClient,
): Promise<{ accessToken: string; mobileNumber: string; deviceId: string }> {
  const row = await loadBinding(admin);
  if (!row || row.status !== "BOUND") throw new Error("No active GDC B2B2C customer binding is available");
  validateBindingIdentity(row);
  const accessToken = tokenIsFresh(row)
    ? validateAccessToken(await decryptGdcSecret(row.access_token_ciphertext!))
    : validateAccessToken((await refreshBinding(admin, row, false)).accessToken);
  return { accessToken, mobileNumber: row.mobile_number, deviceId: row.device_id };
}

export async function refreshGdcB2b2cAccessToken(
  admin: AdminClient,
): Promise<{ accessTokenExpiryTime: string; refreshTokenExpiryTime: string }> {
  const row = await loadBinding(admin);
  if (!row || row.status !== "BOUND") throw new Error("No active GDC B2B2C customer binding is available");
  validateBindingIdentity(row);
  const refreshed = await refreshBinding(admin, row, true);
  return {
    accessTokenExpiryTime: refreshed.accessTokenExpiryTime,
    refreshTokenExpiryTime: refreshed.refreshTokenExpiryTime,
  };
}
