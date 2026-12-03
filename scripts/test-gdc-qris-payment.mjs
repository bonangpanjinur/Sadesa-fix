#!/usr/bin/env node

/**
 * Staging smoke test for gdc-qris-payment.
 * Uses a Supabase user access token. Never use the service-role key here.
 *
 * Required:
 *   SUPABASE_URL=https://<staging-ref>.supabase.co
 *   SUPABASE_USER_ACCESS_TOKEN=<user JWT>
 *   GDC_ORDER_ID=<order UUID>
 *
 * Optional:
 *   GDC_ATTEMPT_ID=<existing attempt UUID>   # skips generate
 *   GDC_POLL_SECONDS=0                       # query once; default 15
 */

const {
  SUPABASE_URL,
  SUPABASE_USER_ACCESS_TOKEN,
  GDC_ORDER_ID,
  GDC_ATTEMPT_ID,
  GDC_POLL_SECONDS = '15',
} = process.env;

if (!SUPABASE_URL || !SUPABASE_USER_ACCESS_TOKEN || (!GDC_ORDER_ID && !GDC_ATTEMPT_ID)) {
  console.error('Required: SUPABASE_URL, SUPABASE_USER_ACCESS_TOKEN, and GDC_ORDER_ID or GDC_ATTEMPT_ID');
  process.exit(2);
}

const API = `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/gdc-qris-payment`;
const headers = {
  Authorization: `Bearer ${SUPABASE_USER_ACCESS_TOKEN}`,
  apikey: process.env.SUPABASE_PUBLISHABLE_KEY || '',
  'Content-Type': 'application/json',
};

async function call(path, body, extraHeaders = {}) {
  const response = await fetch(`${API}/${path}`, {
    method: 'POST',
    headers: { ...headers, ...extraHeaders },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = { raw }; }
  if (!response.ok) {
    throw new Error(`${path} HTTP ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let attemptId = GDC_ATTEMPT_ID;
if (!attemptId) {
  const generated = await call('generate', { order_id: GDC_ORDER_ID }, {
    'Idempotency-Key': `gdc-qris-staging-test:${GDC_ORDER_ID}`,
  });
  attemptId = generated.attempt?.id;
  console.log(JSON.stringify({
    step: 'generate',
    success: generated.success,
    attempt_id: attemptId,
    status: generated.attempt?.status,
    amount: generated.attempt?.amount,
    currency: generated.attempt?.currency,
    has_qr_content: Boolean(generated.attempt?.qr_content),
    has_qr_url: Boolean(generated.attempt?.qr_url),
    expires_at: generated.attempt?.expires_at || null,
  }, null, 2));
}

if (!attemptId) throw new Error('Generate response did not contain attempt.id');

const pollSeconds = Math.max(0, Number(GDC_POLL_SECONDS) || 0);
const deadline = Date.now() + pollSeconds * 1000;
let last;
do {
  last = await call('query', { attempt_id: attemptId });
  console.log(JSON.stringify({
    step: 'query',
    attempt_id: attemptId,
    success: last.success,
    status: last.attempt?.status,
    provider_reference_no: last.attempt?.provider_reference_no || null,
    paid_at: last.attempt?.paid_at || null,
  }, null, 2));
  if (['SUCCEEDED', 'FAILED', 'EXPIRED'].includes(last.attempt?.status)) break;
  if (Date.now() >= deadline) break;
  await sleep(5000);
} while (true);

process.exit(last?.attempt?.status === 'SUCCEEDED' ? 0 : 0);
