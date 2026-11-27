import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const bucket = "service-provider-documents";
const expiresIn = 300;
const allowedActions = new Set(["PREVIEW", "DOWNLOAD", "OPEN_NEW_TAB"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function response(req: Request, body: Record<string, unknown>, status = 200) {
  const origin = req.headers.get("origin") ?? "*";
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return response(req, {}, 204);
  if (req.method !== "POST") return response(req, { error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const authorization = req.headers.get("authorization") ?? "";
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !authorization.startsWith("Bearer ")) {
    return response(req, { error: "Authentication required" }, 401);
  }

  try {
    const authClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await authClient.auth.getUser();
    if (authError || !user) return response(req, { error: "Invalid authentication token" }, 401);

    const payload = await req.json().catch(() => null) as {
      profileId?: unknown;
      requirementId?: unknown;
      action?: unknown;
    } | null;
    const profileId = typeof payload?.profileId === "string" ? payload.profileId : "";
    const requirementId = typeof payload?.requirementId === "string" ? payload.requirementId : "";
    const action = typeof payload?.action === "string" ? payload.action.toUpperCase() : "";
    if (!uuidPattern.test(profileId) || !uuidPattern.test(requirementId) || !allowedActions.has(action)) {
      return response(req, { error: "Invalid document access request" }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: documents, error: authorizationError } = await admin.rpc("service_verifikator_get_provider_document", {
      p_actor_id: user.id,
      p_profile_id: profileId,
      p_requirement_id: requirementId,
    });
    if (authorizationError) {
      console.warn("Verifier document authorization denied", authorizationError.code);
      return response(req, { error: "Document access is not authorized for this referral" }, 403);
    }
    const document = Array.isArray(documents) ? documents[0] : documents;
    if (!document?.storage_path || !document.original_name || !document.mime_type) {
      return response(req, { error: "Provider document not found" }, 404);
    }

    const { data: signed, error: signingError } = await admin.storage.from(bucket).createSignedUrl(
      document.storage_path,
      expiresIn,
      action === "DOWNLOAD" ? { download: document.original_name } : undefined,
    );
    if (signingError || !signed?.signedUrl) {
      console.error("Verifier provider document signing failed", signingError?.message ?? "signed URL missing");
      return response(req, { error: "Document URL could not be created" }, 500);
    }

    const { error: auditError } = await admin.rpc("service_verifikator_log_provider_document_access", {
      p_actor_id: user.id,
      p_profile_id: profileId,
      p_requirement_id: requirementId,
      p_action: action,
    });
    if (auditError) {
      console.error("Verifier provider document access could not be audited", auditError.code);
      return response(req, { error: "Document access could not be audited" }, 500);
    }

    return response(req, {
      signedUrl: signed.signedUrl,
      expiresIn,
      originalName: document.original_name,
      mimeType: document.mime_type,
    });
  } catch (error) {
    console.error("Verifier provider document access failed", error instanceof Error ? error.message : "unknown error");
    return response(req, { error: "Document access request failed" }, 500);
  }
});
