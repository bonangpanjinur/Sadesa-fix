import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import {
  callbackClientKey,
  callbackPublicKey,
  callbackTokenSecret,
  issueCallbackAccessToken,
  verifyCallbackTokenRequest,
} from "../_shared/gdcCallbackAuth.ts";
import { isFreshGdcTimestamp, isValidGdcTimestamp } from "../_shared/gdcWebhook.ts";

function response(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return response({ responseCode: "4050000", responseMessage: "Method not allowed" }, 405);
  const expectedClientKey = callbackClientKey();
  const publicKey = callbackPublicKey();
  const tokenSecret = callbackTokenSecret();
  if (!expectedClientKey || !publicKey || !tokenSecret) {
    return response({ responseCode: "5000000", responseMessage: "Konfigurasi access-token callback belum lengkap." }, 503);
  }

  const timestamp = req.headers.get("X-TIMESTAMP");
  const clientKey = req.headers.get("X-CLIENT-KEY") || req.headers.get("Client-Key") || "";
  const signature = req.headers.get("X-SIGNATURE") || "";
  if (!clientKey || clientKey !== expectedClientKey || !isValidGdcTimestamp(timestamp) || !isFreshGdcTimestamp(timestamp)) {
    return response({ responseCode: "4017300", responseMessage: "Unauthorized. [Unknown Client]" }, 401);
  }
  if (!await verifyCallbackTokenRequest(clientKey, timestamp, signature, publicKey)) {
    return response({ responseCode: "4017300", responseMessage: "Unauthorized. [Signature]" }, 401);
  }

  let body: { grantType?: string } = {};
  try { body = await req.json(); } catch { return response({ responseCode: "4007300", responseMessage: "Invalid request body" }, 400); }
  if (body.grantType !== "client_credentials") {
    return response({ responseCode: "4007300", responseMessage: "grantType must be client_credentials" }, 400);
  }

  const accessToken = await issueCallbackAccessToken(clientKey, tokenSecret, 900);
  return response({ responseCode: "2007300", responseMessage: "Success", accessToken, tokenType: "Bearer", expiresIn: "900" });
}

serve(async (req) => {
  try { return await handle(req); } catch { return response({ responseCode: "5000000", responseMessage: "Access-token callback belum dapat diproses." }, 503); }
});
