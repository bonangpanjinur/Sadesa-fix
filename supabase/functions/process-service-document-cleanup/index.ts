import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const workerSecret = Deno.env.get("SERVICE_DOCUMENT_CLEANUP_SECRET");
const bucket = "service-provider-documents";
const maxBatch = Math.min(Math.max(Number(Deno.env.get("SERVICE_DOCUMENT_CLEANUP_BATCH_SIZE") ?? "25"), 1), 100);

if (!supabaseUrl || !serviceRoleKey) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

function json(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}
function authorized(req: Request) {
  return req.headers.get("authorization") === `Bearer ${serviceRoleKey}`
    || Boolean(workerSecret && req.headers.get("x-worker-secret") === workerSecret);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!authorized(req)) return json({ error: "Unauthorized" }, 401);
  let payload: { mode?: string; retention_days?: number; limit?: number } = {};
  try {
    payload = await req.json();
  } catch {
    // An empty body keeps the backwards-compatible cleanup-only behavior.
  }
  if (payload.mode === "scan") {
    const { data: scan, error: scanError } = await supabase.rpc("service_scan_provider_document_integrity", {
      p_retention_days: payload.retention_days ?? 730,
      p_limit: payload.limit ?? maxBatch,
    });
    if (scanError) return json({ error: "Document integrity scan failed" }, 500);
    return json({ mode: "scan", result: scan?.[0] ?? null });
  }
  const { data: jobs, error } = await supabase.from("service_provider_document_cleanup_queue")
    .select("object_path,profile_id,retry_count")
    .is("deleted_at", null)
    .lte("next_attempt_at", new Date().toISOString())
    .order("detected_at", { ascending: true })
    .limit(maxBatch);
  if (error) return json({ error: "Cleanup queue could not be loaded" }, 500);

  let deleted = 0;
  let retried = 0;
  let skippedReferenced = 0;
  for (const job of jobs ?? []) {
    const { data: reference, error: referenceError } = await supabase.from("service_provider_requirement_files")
      .select("id").eq("storage_path", job.object_path).limit(1).maybeSingle();
    if (referenceError) {
      await supabase.rpc("service_provider_mark_document_cleanup", { p_object_path: job.object_path, p_deleted: false, p_error: `Reference check failed: ${referenceError.message}` });
      retried++;
      continue;
    }
    if (reference) {
      await supabase.rpc("service_provider_mark_document_cleanup", { p_object_path: job.object_path, p_deleted: false, p_error: "Object is still actively referenced; deletion blocked" });
      skippedReferenced++;
      continue;
    }

    const { error: removeError } = await supabase.storage.from(bucket).remove([job.object_path]);
    if (removeError) {
      await supabase.rpc("service_provider_mark_document_cleanup", { p_object_path: job.object_path, p_deleted: false, p_error: removeError.message });
      retried++;
      continue;
    }
    const { error: markError } = await supabase.rpc("service_provider_mark_document_cleanup", { p_object_path: job.object_path, p_deleted: true, p_error: null });
    if (markError) {
      console.error("Storage object removed but queue completion was not recorded", job.object_path, markError.message);
      retried++;
    } else deleted++;
  }
  return json({ scanned: jobs?.length ?? 0, deleted, retried, skipped_referenced: skippedReferenced });
});
