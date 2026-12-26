import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

type WebhookPayload = Record<string, unknown> & {
  event?: unknown
  order_id?: unknown
  status?: unknown
  courier_tracking_id?: unknown
  courier_waybill_id?: unknown
  courier_link?: unknown
  price?: unknown
  shippment_fee?: unknown
  shipment_fee?: unknown
  shipping_fee?: unknown
}

function integerAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isSafeInteger(number) && number >= 0 ? number : null
}

function safeTrackingUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1000) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

function constantTimeEquals(left: string, right: string): boolean {
  const encoder = new TextEncoder()
  const a = encoder.encode(left)
  const b = encoder.encode(right)
  let mismatch = a.length ^ b.length
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) mismatch |= (a[index] ?? 0) ^ (b[index] ?? 0)
  return mismatch === 0
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const raw = await req.text()
  // Empty registration probes are read-only and can safely return 2xx.
  if (!raw.trim()) return json({ ok: true, probe: true })
  const configuredName = Deno.env.get('BITESHIP_WEBHOOK_HEADER_NAME')?.trim() || 'X-Biteship-Secret'
  const secret = Deno.env.get('BITESHIP_WEBHOOK_SECRET')
  if (!secret) return json({ error: 'Webhook belum dikonfigurasi' }, 503)
  const receivedSecret = req.headers.get(configuredName)
  if (!receivedSecret || !constantTimeEquals(receivedSecret, secret)) {
    return json({ error: 'Unauthorized' }, 401)
  }

  let payload: WebhookPayload
  try { payload = JSON.parse(raw) as WebhookPayload } catch { return json({ error: 'Invalid JSON' }, 400) }
  const eventType = typeof payload.event === 'string' ? payload.event : ''
  if (!['order.status', 'order.price', 'order.waybill_id'].includes(eventType)) {
    return json({ ok: true, ignored: true })
  }
  const providerOrderId = typeof payload.order_id === 'string' ? payload.order_id.trim() : ''
  const deliveryId = req.headers.get('X-Biteship-Delivery-Id')?.trim() ?? ''
  const deliveryAttempt = Number(req.headers.get('X-Biteship-Delivery-Attempt'))
  if (!providerOrderId || !deliveryId || deliveryId.length > 180) {
    return json({ error: 'Missing order or delivery identifier' }, 400)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) return json({ error: 'Webhook storage is not configured' }, 503)
  const service = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const status = typeof payload.status === 'string' ? payload.status.slice(0, 100) : null
  const trackingId = typeof payload.courier_tracking_id === 'string' ? payload.courier_tracking_id.slice(0, 180) : null
  const waybillId = typeof payload.courier_waybill_id === 'string' ? payload.courier_waybill_id.slice(0, 180) : null
  const trackingUrl = safeTrackingUrl(payload.courier_link)
  const providerPrice = eventType === 'order.price' ? integerAmount(payload.price) : null
  // Biteship's sample uses the misspelled `shippment_fee`; accept both spellings.
  const actualCarrierCost = eventType === 'order.price'
    ? integerAmount(payload.shipment_fee ?? payload.shippment_fee ?? payload.shipping_fee)
    : null
  const safePayload = {
    event: eventType,
    order_id: providerOrderId,
    status,
    courier_tracking_id: trackingId,
    courier_waybill_id: waybillId,
    courier_link: trackingUrl,
    price: providerPrice,
    actual_carrier_fee: actualCarrierCost,
  }
  const { data, error } = await service.rpc('process_marketplace_biteship_webhook' as never, {
    p_delivery_id: deliveryId,
    p_delivery_attempt: Number.isInteger(deliveryAttempt) && deliveryAttempt > 0 ? deliveryAttempt : null,
    p_event_type: eventType,
    p_provider_order_id: providerOrderId,
    p_provider_status: status,
    p_tracking_id: trackingId,
    p_waybill_id: waybillId,
    p_tracking_url: trackingUrl,
    p_provider_price_rupiah: providerPrice,
    p_actual_carrier_cost_rupiah: actualCarrierCost,
    p_safe_payload: safePayload,
  } as never)
  if (error) {
    console.error('Biteship webhook persistence failed', { event: eventType, code: error.code })
    return json({ error: 'Webhook processing failed' }, 503)
  }
  return json({ ok: true, result: data })
})
