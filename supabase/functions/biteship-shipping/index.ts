import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { isAllowedSadesaOrigin } from '../_shared/cors.ts'

type Point = { lat: number; lng: number }
type CartLine = { product_id: string; quantity: number }
type ProductRow = {
  id: string
  merchant_id: string
  name: string
  price: number
  shipping_weight_kg: number
  is_active: boolean
}
type CourierService = {
  courier_company: string
  courier_type: string
  courier_name: string
  service_name: string
  is_active: boolean
}

const RATE_CACHE_TTL_MS = 45_000
const RATE_CACHE_LIMIT = 128
const rateCache = new Map<string, { expiresAt: number; value: Record<string, unknown>[] }>()

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': isAllowedSadesaOrigin(origin, Deno.env.get('ALLOWED_ORIGINS') ?? '') ? origin : 'https://sadesa.id',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, accept, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function reply(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function isPoint(value: unknown): value is Point {
  if (!value || typeof value !== 'object') return false
  const point = value as Record<string, unknown>
  return typeof point.lat === 'number' && Number.isFinite(point.lat) && point.lat >= -11 && point.lat <= 6
    && typeof point.lng === 'number' && Number.isFinite(point.lng) && point.lng >= 95 && point.lng <= 141
}

function getClients(req: Request): { service: SupabaseClient; user?: SupabaseClient } {
  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!url || !serviceKey || !anonKey) throw new Error('Fungsi pengiriman belum dikonfigurasi.')
  const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const bearer = req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  const user = bearer
    ? createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${bearer}` } },
    })
    : undefined
  return { service, user }
}

async function requireAdmin(user: SupabaseClient | undefined): Promise<void> {
  if (!user) throw new Error('Sesi admin diperlukan.')
  const { data, error } = await user.rpc('is_admin' as never)
  if (error || data !== true) throw new Error('Hanya admin yang dapat mengelola katalog kurir.')
}

async function hmacBucket(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function allowRateRequest(req: Request, service: SupabaseClient): Promise<boolean> {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  if (!serviceKey) return false
  const ip = req.headers.get('cf-connecting-ip')
    ?? req.headers.get('x-real-ip')
    ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown'
  const clientBucket = await hmacBucket(`client:${ip}`, serviceKey)
  const globalBucket = await hmacBucket('global:biteship-rates', serviceKey)
  const [client, global] = await Promise.all([
    service.rpc('consume_biteship_rate_limit' as never, { p_bucket_key: clientBucket, p_limit: 20, p_window_seconds: 60 } as never),
    service.rpc('consume_biteship_rate_limit' as never, { p_bucket_key: globalBucket, p_limit: 120, p_window_seconds: 60 } as never),
  ])
  return !client.error && client.data === true && !global.error && global.data === true
}

function pointKey(origin: Point, destination: Point, itemKey: string, services: CourierService[]): string {
  const serviceKey = services.map((service) => `${service.courier_company}:${service.courier_type}`).sort().join(',')
  return JSON.stringify({ origin, destination, itemKey, serviceKey })
}

function readRateCache(key: string): Record<string, unknown>[] | null {
  const cached = rateCache.get(key)
  if (!cached) return null
  if (cached.expiresAt <= Date.now()) {
    rateCache.delete(key)
    return null
  }
  return cached.value
}

function writeRateCache(key: string, value: Record<string, unknown>[]): void {
  if (rateCache.size >= RATE_CACHE_LIMIT) {
    const firstKey = rateCache.keys().next().value
    if (firstKey) rateCache.delete(firstKey)
  }
  rateCache.set(key, { value, expiresAt: Date.now() + RATE_CACHE_TTL_MS })
}

function providerErrorSummary(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null
  const nested = payload.error && typeof payload.error === 'object'
    ? payload.error as Record<string, unknown>
    : null
  const value = nested?.message ?? nested?.code ?? payload.message ?? payload.error ?? payload.code
  return typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, 240) : null
}

function providerFailureStatus(status: number): number {
  if (status === 429) return 429
  if (status >= 400 && status < 500) return 422
  return 502
}

function parseCourierRow(value: unknown): CourierService | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const company = String(row.courier_code ?? row.courier_company ?? row.company_code ?? '').trim().toLowerCase()
  const type = String(row.courier_service_code ?? row.courier_type ?? row.service_code ?? '').trim().toLowerCase()
  const courierName = String(row.courier_name ?? row.company_name ?? row.name ?? company).trim()
  const serviceName = String(row.courier_service_name ?? row.service_name ?? row.type ?? type).trim()
  if (!company || !type || !courierName || !serviceName) return null
  // GET /v1/couriers only returns couriers available on the Biteship account:
  // a courier/service disabled in the Biteship dashboard is absent from the
  // response entirely. Presence in this payload therefore means the service
  // is currently available from the provider.
  return {
    courier_company: company,
    courier_type: type,
    courier_name: courierName.slice(0, 120),
    service_name: serviceName.slice(0, 160),
    is_active: true,
    raw_payload: row,
  } as CourierService
}

async function syncCouriers(req: Request, service: SupabaseClient, user: SupabaseClient | undefined): Promise<Response> {
  await requireAdmin(user)
  const apiKey = Deno.env.get('BITESHIP_API_KEY')?.trim()
  if (!apiKey) return reply(req, { error: 'Secret BITESHIP_API_KEY belum disetel di server.' }, 503)
  const base = (Deno.env.get('BITESHIP_API_BASE_URL') || 'https://api.biteship.com').replace(/\/+$/, '')
  const response = await fetch(`${base}/v1/couriers`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  })
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null
  if (!response.ok) {
    console.error('Biteship courier catalog sync failed', { status: response.status })
    return reply(req, { error: 'Katalog kurir Biteship gagal dimuat.' }, response.status === 401 ? 502 : 503)
  }
  const rawRows = Array.isArray(payload?.couriers) ? payload.couriers : Array.isArray(payload?.data) ? payload.data : []
  const rows = rawRows.map(parseCourierRow).filter((row): row is NonNullable<typeof row> => Boolean(row))
  if (!rows.length) return reply(req, { error: 'Respons katalog Biteship tidak berisi kode layanan yang dikenali.' }, 502)
  const syncedAt = new Date().toISOString()
  // Mirror the provider's availability without erasing deliberate SaDesa
  // admin choices:
  //   * a service Biteship no longer returns (disabled in the Biteship
  //     dashboard) is deactivated here, otherwise merchants can still
  //     enable it in SaDesa and buyers then hit provider errors;
  //   * a brand-new service starts active;
  //   * an existing service keeps its current SaDesa is_active value, so an
  //     admin who turned it off in SaDesa is not silently turned back on.
  // So: deactivate stale actives first, then upsert names/payloads while
  // preserving is_active for rows that already exist.
  const { data: currentCatalog, error: catalogReadError } = await service.from('biteship_courier_services')
    .select('courier_company,courier_type,is_active')
  if (catalogReadError) {
    console.error('Biteship courier catalog read failed', { code: catalogReadError.code })
    return reply(req, { error: 'Katalog diterima tetapi katalog saat ini gagal dibaca.' }, 500)
  }
  const existing = new Map(
    ((currentCatalog ?? []) as Array<{ courier_company: string; courier_type: string; is_active: boolean }>)
      .map((row) => [`${row.courier_company}:${row.courier_type}`, row]),
  )
  const availableKeys = new Set(rows.map((row) => `${row.courier_company}:${row.courier_type}`))
  const staleKeys = [...existing.entries()]
    .filter(([key, row]) => row.is_active && !availableKeys.has(key))
    .map(([key]) => key)
  if (staleKeys.length) {
    const staleFilters = staleKeys.map((key) => {
      const [company, type] = key.split(':')
      return `and(courier_company.eq.${company},courier_type.eq.${type})`
    })
    const { error: deactivateError } = await service.from('biteship_courier_services')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .or(staleFilters.join(','))
    if (deactivateError) {
      console.error('Biteship courier catalog deactivation failed', { code: deactivateError.code })
      return reply(req, { error: 'Katalog diterima tetapi layanan yang tidak lagi tersedia di Biteship gagal dinonaktifkan.' }, 500)
    }
  }
  const { error } = await service.from('biteship_courier_services').upsert(
    rows.map((row) => {
      const current = existing.get(`${row.courier_company}:${row.courier_type}`)
      return { ...row, is_active: current ? current.is_active : true, synced_at: syncedAt }
    }),
    { onConflict: 'courier_company,courier_type' },
  )
  if (error) {
    console.error('Biteship courier catalog database write failed', { code: error.code })
    return reply(req, { error: 'Katalog diterima tetapi gagal disimpan.' }, 500)
  }
  return reply(req, { synced: rows.length, deactivated: staleKeys.length, synced_at: syncedAt })
}

async function listCouriers(req: Request, service: SupabaseClient, user: SupabaseClient | undefined): Promise<Response> {
  await requireAdmin(user)
  const { data, error } = await service.from('biteship_courier_services')
    .select('courier_company,courier_type,courier_name,service_name,is_active,synced_at')
    .order('courier_name').order('service_name')
  if (error) return reply(req, { error: 'Gagal membaca katalog kurir.' }, 500)
  return reply(req, { services: data ?? [] })
}

async function quoteRates(req: Request, body: Record<string, unknown>, service: SupabaseClient): Promise<Response> {
  if (Deno.env.get('BITESHIP_RATES_ENABLED') !== 'true') {
    return reply(req, { error: 'Quote ekspedisi Biteship belum diaktifkan oleh admin.' }, 503)
  }
  const apiKey = Deno.env.get('BITESHIP_API_KEY')?.trim()
  if (!apiKey) return reply(req, { error: 'Integrasi Biteship belum dikonfigurasi.' }, 503)
  if (!await allowRateRequest(req, service)) return reply(req, { error: 'Batas permintaan ongkir tercapai. Coba lagi sebentar.' }, 429)

  const merchantId = typeof body.merchant_id === 'string' ? body.merchant_id : ''
  const destination = body.destination
  const lines = body.items
  if (!/^[0-9a-f-]{36}$/i.test(merchantId) || !isPoint(destination)
      || !Array.isArray(lines) || lines.length < 1 || lines.length > 50) {
    return reply(req, { error: 'Data keranjang atau tujuan pengiriman tidak valid.' }, 400)
  }
  const normalized = new Map<string, number>()
  for (const line of lines as CartLine[]) {
    if (!line || typeof line.product_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(line.product_id)
      || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 1000) {
      return reply(req, { error: 'Jumlah atau produk pada keranjang tidak valid.' }, 400)
    }
    normalized.set(line.product_id, (normalized.get(line.product_id) ?? 0) + line.quantity)
  }
  const cartItems = [...normalized.entries()].map(([product_id, quantity]) => ({ product_id, quantity }))
    .sort((a, b) => a.product_id.localeCompare(b.product_id))
  const productIds = cartItems.map((item) => item.product_id)
  const [{ data: products, error: productError }, { data: merchant, error: merchantError }, { data: enabledServices, error: serviceError }] = await Promise.all([
    service.from('products').select('id,merchant_id,name,price,shipping_weight_kg,is_active').in('id', productIds),
    service.from('merchants').select('id,name,phone,address,location_lat,location_lng,city,district').eq('id', merchantId).maybeSingle(),
    service.from('merchant_biteship_services').select('courier_company,courier_type').eq('merchant_id', merchantId).eq('is_enabled', true),
  ])
  if (productError || merchantError || serviceError || !merchant) return reply(req, { error: 'Data toko atau produk tidak dapat divalidasi.' }, 500)
  const productRows = (products ?? []) as ProductRow[]
  if (productRows.length !== productIds.length
    || productRows.some((product) => product.merchant_id !== merchantId || product.is_active !== true
      || !Number.isFinite(Number(product.shipping_weight_kg)) || Number(product.shipping_weight_kg) <= 0)) {
    return reply(req, { error: 'Keranjang hanya dapat berisi produk aktif dari satu toko dengan berat valid.' }, 400)
  }
  const origin: Point = { lat: Number(merchant.location_lat), lng: Number(merchant.location_lng) }
  if (!isPoint(origin)) return reply(req, { error: 'Lokasi asal toko belum lengkap.' }, 400)
  if (!enabledServices?.length) return reply(req, { error: 'Merchant belum mengaktifkan layanan ekspedisi.' }, 422)
  const allowlist = new Set(enabledServices.map((row) => `${row.courier_company}:${row.courier_type}`))
  const { data: catalog, error: catalogError } = await service.from('biteship_courier_services')
    .select('courier_company,courier_type,courier_name,service_name,is_active')
    .eq('is_active', true)
  if (catalogError) return reply(req, { error: 'Katalog layanan kurir tidak dapat dibaca.' }, 500)
  const services = ((catalog ?? []) as CourierService[]).filter((row) => allowlist.has(`${row.courier_company}:${row.courier_type}`))
  const companies = [...new Set(services.map((row) => row.courier_company))]
  if (!services.length || !companies.length) return reply(req, { error: 'Layanan kurir merchant sedang tidak aktif.' }, 422)

  const productById = new Map(productRows.map((product) => [product.id, product]))
  const rateItems = cartItems.map((line) => {
    const product = productById.get(line.product_id)!
    const unitWeight = Math.ceil(Number(product.shipping_weight_kg) * 1000)
    return {
      name: product.name.slice(0, 120),
      value: Math.max(0, Math.round(Number(product.price))),
      quantity: line.quantity,
      weight: unitWeight,
    }
  })
  const totalWeightGrams = rateItems.reduce((total, item) => total + item.weight * item.quantity, 0)
  const cacheKey = pointKey(origin, destination, JSON.stringify({ cartItems, rateItems }), services)
  let rawRates = readRateCache(cacheKey)
  if (!rawRates) {
    const base = (Deno.env.get('BITESHIP_API_BASE_URL') || 'https://api.biteship.com').replace(/\/+$/, '')
    const courierResults = await Promise.all(companies.map(async (company) => {
      const response = await fetch(`${base}/v1/rates/couriers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          origin_latitude: origin.lat,
          origin_longitude: origin.lng,
          destination_latitude: destination.lat,
          destination_longitude: destination.lng,
          couriers: company,
          items: rateItems,
        }),
        signal: AbortSignal.timeout(12_000),
      })
      const payload = await response.json().catch(() => null) as Record<string, unknown> | null
      if (!response.ok) {
        return { company, status: response.status, providerError: providerErrorSummary(payload), rows: [] as Record<string, unknown>[] }
      }
      const rows = Array.isArray(payload?.pricing) ? payload.pricing : Array.isArray(payload?.rates) ? payload.rates : []
      return {
        company,
        status: response.status,
        providerError: null,
        rows: rows.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object')),
      }
    }))
    rawRates = courierResults.flatMap((result) => result.rows)
    const failedCouriers = courierResults.filter((result) => result.rows.length === 0)
    failedCouriers.forEach((result) => {
      console.warn('Biteship courier rate request failed', {
        company: result.company,
        status: result.status,
        providerError: result.providerError,
      })
    })
    if (!rawRates.length) {
      const failed = failedCouriers[0]
      return reply(req, {
        error: failed?.status >= 400 && failed.status < 500
          ? 'Biteship menolak alamat, titik pickup, kurir, atau paket untuk rute ini.'
          : 'Biteship tidak dapat menghitung tarif untuk alamat dan paket ini.',
        provider_status: failed?.status ?? 502,
        provider_error: failed?.providerError ?? null,
      }, providerFailureStatus(failed?.status ?? 502))
    }
    writeRateCache(cacheKey, rawRates)
  }

  const catalogByKey = new Map(services.map((row) => [`${row.courier_company}:${row.courier_type}`, row]))
  const rates = rawRates.flatMap((rate) => {
    const company = String(rate.courier_code ?? rate.courier_company ?? rate.company_code ?? '').trim().toLowerCase()
    const type = String(rate.courier_service_code ?? rate.courier_type ?? rate.service_code ?? '').trim().toLowerCase()
    const catalogRow = catalogByKey.get(`${company}:${type}`)
    const price = Number(rate.price ?? rate.shipping_fee)
    if (!catalogRow || !Number.isSafeInteger(price) || price < 0) return []
    // Provider collection method (pickup/drop_off) captured at quote time so
    // shipment creation can send origin_collection_method correctly.
    const collectionRaw = String(
      rate.available_collection_method ?? rate.collection_method ?? catalogRow.collection_method ?? '',
    ).trim().toLowerCase()
    const collectionMethod = collectionRaw.includes('drop') ? 'drop_off' : 'pickup'
    return [{
      courier_company: company,
      courier_type: type,
      courier_name: String(rate.courier_name ?? catalogRow.courier_name),
      service_name: String(rate.courier_service_name ?? rate.service_name ?? catalogRow.service_name),
      shipping_cost: price,
      currency: 'IDR',
      eta: String(rate.duration ?? rate.estimated_delivery ?? rate.etd ?? '') || null,
      collection_method: collectionMethod,
    }]
  })
  if (!rates.length) return reply(req, { error: 'Tidak ada layanan kurir aktif yang tersedia untuk rute dan paket ini.' }, 422)

  await service.from('marketplace_biteship_quotes').delete().lt('expires_at', new Date().toISOString()).is('consumed_order_id', null)
  const quoteRows = rates.map((rate) => ({
    ...rate,
    merchant_id: merchantId,
    quote_token: crypto.randomUUID(),
    origin_lat: origin.lat,
    origin_lng: origin.lng,
    destination_lat: destination.lat,
    destination_lng: destination.lng,
    cart_items: cartItems,
    total_weight_grams: totalWeightGrams,
    expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
  }))
  const { data: storedQuotes, error: quoteError } = await service.from('marketplace_biteship_quotes')
    .insert(quoteRows).select('id,quote_token,courier_company,courier_type,courier_name,service_name,shipping_cost,currency,eta,collection_method,expires_at')
  if (quoteError || !storedQuotes) {
    console.error('Biteship quote persistence failed', { code: quoteError?.code })
    return reply(req, { error: 'Quote tarif tidak dapat diamankan untuk checkout.' }, 500)
  }
  // Re-attach collection_method from the in-memory rates (quote rows may
  // predate the column on older staging databases; bundle 305 adds it).
  const collectionByKey = new Map(rates.map((rate) => [`${rate.courier_company}:${rate.courier_type}`, rate.collection_method]))
  const ratesWithMethod = (storedQuotes as Array<Record<string, unknown>>).map((row) => ({
    ...row,
    collection_method: typeof row.collection_method === 'string' && row.collection_method
      ? row.collection_method
      : collectionByKey.get(`${row.courier_company}:${row.courier_type}`) ?? 'pickup',
  }))
  return reply(req, { rates: ratesWithMethod })
}

/**
 * Admin reconciliation: fetch the provider order/tracking facts for an
 * existing shipment and feed them through the SAME idempotent webhook RPC
 * (synthetic delivery id). This never creates a second Biteship order.
 */
async function reconcileShipmentStatus(
  req: Request,
  body: Record<string, unknown>,
  service: SupabaseClient,
  user: SupabaseClient | undefined,
): Promise<Response> {
  await requireAdmin(user)
  const shipmentId = typeof body.shipment_id === 'string' ? body.shipment_id : ''
  if (!/^[0-9a-f-]{36}$/i.test(shipmentId)) return reply(req, { error: 'ID shipment tidak valid.' }, 400)
  const apiKey = Deno.env.get('BITESHIP_API_KEY')?.trim()
  if (!apiKey) return reply(req, { error: 'Integrasi Biteship belum dikonfigurasi.' }, 503)

  const { data: shipment, error: shipmentError } = await service.from('marketplace_biteship_shipments')
    .select('id,provider_order_id,tracking_id,status')
    .eq('id', shipmentId)
    .maybeSingle()
  if (shipmentError || !shipment) return reply(req, { error: 'Shipment tidak ditemukan.' }, 404)
  if (!shipment.provider_order_id && !shipment.tracking_id) {
    return reply(req, {
      error: 'Shipment belum memiliki ID provider atau tracking ID. Cocokkan reference_id di dashboard Biteship terlebih dahulu.',
      shipment_id: shipmentId,
      status: shipment.status,
    }, 409)
  }

  const base = (Deno.env.get('BITESHIP_API_BASE_URL') || 'https://api.biteship.com').replace(/\/+$/, '')
  const headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }
  let providerStatus: string | null = null
  let trackingId: string | null = typeof shipment.tracking_id === 'string' ? shipment.tracking_id : null
  let waybillId: string | null = null
  let trackingUrl: string | null = null
  let actualCost: number | null = null

  if (shipment.provider_order_id) {
    const orderRes = await fetch(`${base}/v1/orders/${encodeURIComponent(shipment.provider_order_id)}`, {
      headers, signal: AbortSignal.timeout(12_000),
    }).catch(() => null)
    if (orderRes?.ok) {
      const payload = await orderRes.json().catch(() => null) as Record<string, unknown> | null
      const courier = (payload?.courier ?? {}) as Record<string, unknown>
      providerStatus = typeof payload?.status === 'string' ? payload.status.slice(0, 100) : providerStatus
      trackingId = String(courier.tracking_id ?? trackingId ?? '') || null
      waybillId = String(courier.waybill_id ?? '') || null
      const link = typeof courier.link === 'string' ? courier.link : null
      try { trackingUrl = link && new URL(link).protocol === 'https:' ? link : null } catch { trackingUrl = null }
      const price = Number(payload?.price)
      actualCost = Number.isSafeInteger(price) && price >= 0 ? price : null
    }
  }
  if (trackingId) {
    const trackRes = await fetch(`${base}/v1/trackings/${encodeURIComponent(trackingId)}`, {
      headers, signal: AbortSignal.timeout(12_000),
    }).catch(() => null)
    if (trackRes?.ok) {
      const payload = await trackRes.json().catch(() => null) as Record<string, unknown> | null
      const status = typeof payload?.status === 'string' ? payload.status : null
      if (status) providerStatus = status.slice(0, 100)
      const waybill = String(payload?.waybill_id ?? payload?.courier_waybill_id ?? '') || null
      if (waybill) waybillId = waybill
    }
  }
  if (!providerStatus && !waybillId && actualCost === null) {
    return reply(req, { error: 'Status provider belum dapat diambil. Coba lagi beberapa saat atau periksa dashboard Biteship.' }, 502)
  }

  const syntheticDeliveryId = `reconcile:${shipmentId}:${Date.now()}`
  const { data, error } = await service.rpc('process_marketplace_biteship_webhook' as never, {
    p_delivery_id: syntheticDeliveryId,
    p_delivery_attempt: 1,
    p_event_type: 'order.status',
    p_provider_order_id: shipment.provider_order_id,
    p_provider_status: providerStatus,
    p_tracking_id: trackingId,
    p_waybill_id: waybillId,
    p_tracking_url: trackingUrl,
    p_provider_price_rupiah: actualCost,
    p_actual_carrier_cost_rupiah: actualCost,
    p_safe_payload: { event: 'order.status', source: 'admin_reconcile', order_id: shipment.provider_order_id, status: providerStatus },
  } as never)
  if (error) {
    console.error('Biteship reconcile processing failed', { code: error.code })
    return reply(req, { error: 'Status provider diterima tetapi gagal diterapkan. Coba lagi.' }, 503)
  }
  return reply(req, { reconciled: true, shipment_id: shipmentId, provider_status: providerStatus, result: data })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
  if (req.method !== 'POST') return reply(req, { error: 'Method not allowed' }, 405)
  try {
    const { service, user } = getClients(req)
    const body = await req.json() as Record<string, unknown>
    if (body.action === 'admin_sync_couriers') return await syncCouriers(req, service, user)
    if (body.action === 'admin_list_couriers') return await listCouriers(req, service, user)
    if (body.action === 'admin_reconcile_status') return await reconcileShipmentStatus(req, body, service, user)
    if (body.action === 'rates') return await quoteRates(req, body, service)
    return reply(req, { error: 'Aksi Biteship tidak dikenali.' }, 400)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Permintaan Biteship gagal.'
    const status = /sesi|admin|autentikasi|izin/i.test(message) ? 403 : 500
    console.error('Biteship request failed', { message })
    return reply(req, { error: status === 403 ? message : 'Layanan pengiriman sedang tidak tersedia.' }, status)
  }
})
