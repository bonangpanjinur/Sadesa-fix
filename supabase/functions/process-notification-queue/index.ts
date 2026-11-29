import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "https://esm.sh/web-push@3.6.7";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const workerSecret = Deno.env.get("WORKER_CRON_SECRET");
const maxBatch = Math.min(Number(Deno.env.get("NOTIFICATION_WORKER_BATCH_SIZE") ?? "25"), 100);

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function recordPushDeliveryLog(entry: {
  notification_job_id: string;
  push_subscription_id?: string | null;
  recipient_user_id?: string | null;
  title: string;
  status: "sent" | "failed" | "expired";
  provider_status_code?: number | null;
  error_message?: string | null;
}) {
  try {
    const { error } = await supabase.from("push_delivery_logs").insert({
      source: "queue",
      notification_job_id: entry.notification_job_id,
      push_subscription_id: entry.push_subscription_id ?? null,
      recipient_user_id: entry.recipient_user_id ?? null,
      title: entry.title.trim().slice(0, 160) || "Push notification",
      status: entry.status,
      provider_status_code: entry.provider_status_code ?? null,
      error_message: entry.error_message?.slice(0, 1000) ?? null,
    });
    if (error) console.error("Failed to write push delivery log:", error);
  } catch (error) {
    console.error("Failed to write push delivery log:", error);
  }
}

type NotificationJob = {
  id: string;
  recipient_id: string;
  channel: "whatsapp" | "push" | "email" | "in_app";
  template_key: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
};

type ProviderResult = { providerMessageId?: string };

async function isRideOfferActive(job: NotificationJob): Promise<boolean> {
  if (job.template_key !== "new_ride_request") return true;

  const data = job.payload.data;
  const rideId = typeof data === "object" && data !== null && "ride_id" in data
    && typeof data.ride_id === "string"
    ? data.ride_id
    : null;
  const offerId = typeof data === "object" && data !== null && "offer_id" in data
    && typeof data.offer_id === "string"
    ? data.offer_id
    : null;
  if (!rideId || !job.recipient_id) return false;

  const { data: courier, error: courierError } = await supabase
    .from("couriers")
    .select("id")
    .eq("user_id", job.recipient_id)
    .maybeSingle();
  if (courierError) throw courierError;
  if (!courier) return false;

  let offerQuery = supabase
    .from("ride_request_offers")
    .select("id")
    .eq("ride_id", rideId)
    .eq("courier_id", courier.id)
    .eq("status", "PENDING")
    .gt("expires_at", new Date().toISOString());
  if (offerId) offerQuery = offerQuery.eq("id", offerId);

  const { data: offer, error: offerError } = await offerQuery.limit(1).maybeSingle();
  if (offerError) throw offerError;
  if (!offer) return false;

  const { data: ride, error: rideError } = await supabase
    .from("ride_requests")
    .select("status, driver_id")
    .eq("id", rideId)
    .maybeSingle();
  if (rideError) throw rideError;

  return ride?.status === "SEARCHING" && ride.driver_id === null;
}

async function syncCampaignDelivery(job: NotificationJob, success: boolean, providerMessageId?: string, errorMessage?: string) {
  const deliveryId = typeof job.payload.delivery_id === "string" ? job.payload.delivery_id : null;
  const campaignId = typeof job.payload.campaign_id === "string" ? job.payload.campaign_id : null;
  if (!deliveryId) return;
  await supabase.from("crm_campaign_deliveries").update({
    status: success ? "sent" : "failed",
    provider_message_id: providerMessageId ?? null,
    error_message: success ? null : (errorMessage ?? "Notification delivery failed"),
    sent_at: success ? new Date().toISOString() : null,
  }).eq("id", deliveryId);
  if (campaignId) {
    const { count: openCount } = await supabase.from("crm_campaign_deliveries")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaignId).in("status", ["queued", "failed", "processing"]);
    if ((openCount ?? 0) === 0) {
      const { count: deadLetterCount } = await supabase.from("crm_campaign_deliveries")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaignId).eq("status", "dead_letter");
      await supabase.from("crm_campaigns").update({
        status: (deadLetterCount ?? 0) > 0 ? "failed" : "sent",
        sent_at: new Date().toISOString(),
      }).eq("id", campaignId).eq("status", "sending");
    }
  }
}

function json(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function recordWorkerRun(input: {
  startedAt: Date;
  finishedAt: Date;
  outcome: "OK" | "PARTIAL" | "FAILED";
  counts: Record<string, number>;
  errorCategory?: "BATCH_FAILED";
}) {
  const durationMs = Math.max(0, Math.floor(input.finishedAt.getTime() - input.startedAt.getTime()));
  const { error } = await supabase.from("notification_worker_runs").insert({
    started_at: input.startedAt.toISOString(),
    finished_at: input.finishedAt.toISOString(),
    duration_ms: durationMs,
    outcome: input.outcome,
    counts: input.counts,
    error_category: input.errorCategory ?? null,
  });
  if (error) {
    // Metrics are best-effort and must never change delivery behavior.
    console.warn(JSON.stringify({ event: "notification_worker_run_metric_insert_failed" }));
  }
}

function isAuthorized(req: Request) {
  const suppliedSecret = req.headers.get("x-worker-secret");
  const auth = req.headers.get("authorization") ?? "";
  return Boolean(workerSecret && suppliedSecret === workerSecret)
    || auth === `Bearer ${serviceRoleKey}`;
}

function normalizePhone(value: unknown) {
  if (typeof value !== "string") return null;
  const phone = value.replace(/[^0-9]/g, "");
  return phone.length >= 8 && phone.length <= 15 ? phone : null;
}

async function sendWhatsApp(job: NotificationJob): Promise<ProviderResult> {
  const token = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const apiVersion = Deno.env.get("WHATSAPP_API_VERSION") ?? "v22.0";
  const payload = job.payload;
  const recipient = normalizePhone(payload.to ?? payload.phone ?? payload.recipient);
  if (!token || !phoneNumberId) throw new Error("WhatsApp provider is not configured");
  if (!recipient) throw new Error("WhatsApp recipient is invalid");

  const message = typeof payload.message === "string" ? payload.message.trim() : "";
  const templateName = typeof payload.template_name === "string" ? payload.template_name.trim() : "";
  const languageCode = typeof payload.language_code === "string" ? payload.language_code : "id";
  const body: Record<string, unknown> = {
    messaging_product: "whatsapp",
    to: recipient,
  };
  if (templateName) {
    body.type = "template";
    body.template = { name: templateName, language: { code: languageCode }, components: Array.isArray(payload.components) ? payload.components : [] };
  } else if (message.length > 0 && message.length <= 4096) {
    body.type = "text";
    body.text = { preview_url: false, body: message };
  } else {
    throw new Error("WhatsApp message or template is required");
  }

  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const providerMessage = typeof result?.error?.message === "string" ? result.error.message.slice(0, 300) : `HTTP ${response.status}`;
    throw new Error(`WhatsApp provider rejected message: ${providerMessage}`);
  }
  const providerMessageId = Array.isArray(result?.messages) && typeof result.messages[0]?.id === "string" ? result.messages[0].id : undefined;
  return { providerMessageId };
}

async function sendPush(job: NotificationJob): Promise<ProviderResult> {
  const title = typeof job.payload.title === "string" ? job.payload.title.trim() : "Notifikasi Baru";
  const body = typeof job.payload.body === "string" ? job.payload.body.trim() : "Anda memiliki notifikasi baru";
  const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  if (!vapidPrivateKey || !vapidPublicKey) {
    await recordPushDeliveryLog({
      notification_job_id: job.id,
      recipient_user_id: job.recipient_id,
      title,
      status: "failed",
      error_message: "VAPID keys are not configured",
    });
    throw new Error("VAPID keys are not configured");
  }

  const recipientId = job.recipient_id;
  if (!recipientId) {
    await recordPushDeliveryLog({
      notification_job_id: job.id,
      title,
      status: "failed",
      error_message: "Push recipient is missing",
    });
    throw new Error("Push recipient is missing");
  }

  const { data: subscriptions, error: subscriptionError } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", recipientId);
  if (subscriptionError) {
    await recordPushDeliveryLog({
      notification_job_id: job.id,
      recipient_user_id: recipientId,
      title,
      status: "failed",
      error_message: "Unable to look up push subscriptions",
    });
    throw subscriptionError;
  }
  if (!subscriptions?.length) {
    await recordPushDeliveryLog({
      notification_job_id: job.id,
      recipient_user_id: recipientId,
      title,
      status: "failed",
      error_message: "No active push subscriptions for recipient",
    });
    throw new Error("No active push subscriptions for recipient");
  }

  webpush.setVapidDetails("mailto:admin@sadesa.id", vapidPublicKey, vapidPrivateKey);
  const url = typeof job.payload.url === "string" && job.payload.url.startsWith("/") ? job.payload.url : "/";
  const notificationPayload = JSON.stringify({
    title: title.slice(0, 160),
    body: body.slice(0, 4000),
    icon: "/branding/sadesa-favicon.png",
    url,
    data: job.payload.data ?? {},
  });

  let delivered = 0;
  const errors: string[] = [];
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, notificationPayload);
      delivered++;
      await recordPushDeliveryLog({
        notification_job_id: job.id,
        push_subscription_id: subscription.id,
        recipient_user_id: recipientId,
        title,
        status: "sent",
      });
    } catch (error) {
      const statusCode = typeof error === "object" && error !== null && "statusCode" in error
        ? Number((error as { statusCode?: unknown }).statusCode)
        : 0;
      const errorMessage = error instanceof Error ? error.message.slice(0, 1000) : "Push provider error";
      if (statusCode === 404 || statusCode === 410) {
        await recordPushDeliveryLog({
          notification_job_id: job.id,
          push_subscription_id: subscription.id,
          recipient_user_id: recipientId,
          title,
          status: "expired",
          provider_status_code: statusCode,
          error_message: errorMessage,
        });
        await supabase.from("push_subscriptions").delete().eq("id", subscription.id);
        continue;
      }
      await recordPushDeliveryLog({
        notification_job_id: job.id,
        push_subscription_id: subscription.id,
        recipient_user_id: recipientId,
        title,
        status: "failed",
        provider_status_code: statusCode || null,
        error_message: errorMessage,
      });
      errors.push(errorMessage.slice(0, 240));
    }
  }
  if (delivered === 0) {
    throw new Error(errors.length > 0 ? errors.join("; ") : "No active push subscriptions for recipient");
  }
  return {};
}

async function sendJob(job: NotificationJob): Promise<ProviderResult> {
  if (job.channel === "whatsapp") return sendWhatsApp(job);
  if (job.channel === "push") return sendPush(job);
  if (job.channel === "in_app") return {};
  throw new Error(`Unsupported notification channel: ${job.channel}`);
}

async function processBatch() {
  const { data: recoveredJobs, error: recoveryError } = await supabase.rpc(
    "recover_stuck_notification_delivery_jobs",
    { p_lease_seconds: 900 },
  );
  if (recoveryError) throw recoveryError;

  const { error: dispatchError } = await supabase.rpc("enqueue_due_crm_campaign_jobs", { p_limit: maxBatch });
  if (dispatchError) throw dispatchError;
  const { data: candidates, error: candidateError } = await supabase
    .from("notification_delivery_jobs")
    .select("id")
    .in("status", ["queued", "failed"])
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at", { ascending: true })
    .limit(maxBatch);
  if (candidateError) throw candidateError;

  let sent = 0;
  let failed = 0;
  let claimed = 0;
  let cancelled = 0;
  let claimErrors = 0;
  for (const candidate of candidates ?? []) {
    const { data: job, error: claimError } = await supabase.rpc("claim_notification_delivery_job", { p_job_id: candidate.id });
    if (claimError) claimErrors++;
    if (claimError || !job) continue;
    claimed++;
    try {
      const notificationJob = job as NotificationJob;
      if (!(await isRideOfferActive(notificationJob))) {
        const { data: cancelledJob, error: cancelError } = await supabase
          .from("notification_delivery_jobs")
          .update({
            status: "cancelled",
            last_error: "Skipped because the targeted ride offer is no longer active",
            processing_started_at: null,
          })
          .eq("id", notificationJob.id)
          .eq("status", "processing")
          .select("id")
          .maybeSingle();
        if (cancelError) throw cancelError;
        if (cancelledJob) cancelled++;
        console.info(JSON.stringify({
          event: "notification_delivery_skipped_stale_ride_offer",
          job_id: notificationJob.id,
        }));
        continue;
      }
      if ((job as NotificationJob).channel === "whatsapp") {
        const { error: entitlementError } = await supabase.rpc("consume_whatsapp_delivery_usage", { p_job_id: job.id });
        if (entitlementError) throw entitlementError;
      }
      const result = await sendJob(job as NotificationJob);
      const { error } = await supabase.rpc("complete_notification_delivery_job", {
        p_job_id: job.id,
        p_success: true,
        p_provider_message_id: result.providerMessageId ?? null,
        p_error: null,
      });
      if (error) throw error;
      await syncCampaignDelivery(job as NotificationJob, true, result.providerMessageId);
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : "Unknown provider error";
      await supabase.rpc("complete_notification_delivery_job", {
        p_job_id: job.id,
        p_success: false,
        p_provider_message_id: null,
        p_error: message,
      });
      await syncCampaignDelivery(job as NotificationJob, false, undefined, message);
      failed++;
      console.error(JSON.stringify({ event: "notification_delivery_failed", job_id: job.id, channel: job.channel, attempts: job.attempts, error: message }));
    }
  }
  return { candidates: candidates?.length ?? 0, claimed, sent, failed, cancelled, claim_errors: claimErrors, recovered: Number(recoveredJobs) || 0 };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!isAuthorized(req)) return json({ error: "Worker authentication required" }, 401);
  const startedAt = new Date();
  try {
    const result = await processBatch();
    const finishedAt = new Date();
    const outcome = result.failed > 0 || result.claim_errors > 0 ? "PARTIAL" : "OK";
    try {
      await recordWorkerRun({ startedAt, finishedAt, outcome, counts: result });
    } catch {
      console.warn(JSON.stringify({ event: "notification_worker_run_metric_insert_failed" }));
    }
    return json({ ok: true, ...result });
  } catch {
    const finishedAt = new Date();
    console.error(JSON.stringify({ event: "notification_worker_failed", error_category: "BATCH_FAILED" }));
    try {
      await recordWorkerRun({
        startedAt,
        finishedAt,
        outcome: "FAILED",
        counts: { candidates: 0, claimed: 0, sent: 0, failed: 0, cancelled: 0, claim_errors: 0, recovered: 0 },
        errorCategory: "BATCH_FAILED",
      });
    } catch {
      console.warn(JSON.stringify({ event: "notification_worker_run_metric_insert_failed" }));
    }
    return json({ error: "Notification worker failed" }, 500);
  }
});
