import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { isAllowedSadesaOrigin } from '../_shared/cors.ts'

type Point = { lat: number; lng: number }
type ProviderOrder = {
  success?: boolean
  id?: string
  status?: string
  price?: number
  courier?: { tracking_id?: string | null; waybill_id?: string | null; link?: string | null }
}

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

function isPoint(lat: unknown, lng: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -11 && lat <= 6
    && typeof lng === 'number' && Number.isFinite(lng) && lng >= 95 && lng <= 141
}

function safeInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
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

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
  if (req.method !== 'POST') return reply(req, { error: 'Method not allowed' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !serviceKey || !anonKey) return reply(req, { error: 'Fungsi shipment belum dikonfigurasi.' }, 503)
  const bearer = req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!bearer) return reply(req, { error: 'Sesi merchant diperlukan.' }, 401)

  const service = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${bearer}` } },
  })

  let orderIdForRecovery: string | null = null
  let providerRequestStarted = false
  let providerOrderIdForRecovery: string | null = null
  try {
    const { data: authResult, error: authError } = await userClient.auth.getUser()
    const user = authResult?.user
    if (authError || !user) return reply(req, { error: 'Sesi merchant tidak valid.' }, 401)

    let body: Record<string, unknown>
    try { body = await req.json() as Record<string, unknown> } catch { return reply(req, { error: 'JSON tidak valid.' }, 400) }
    const orderId = typeof body.order_id === 'string' ? body.order_id : ''
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return reply(req, { error: 'ID order tidak valid.' }, 400)
    orderIdForRecovery = orderId
    if (Deno.env.get('BITESHIP_SHIPMENTS_ENABLED') !== 'true') {
      return reply(req, { error: 'Pembuatan shipment Biteship belum diaktifkan.' }, 503)
    }
    const apiKey = Deno.env.get('BITESHIP_API_KEY')?.trim()
    if (!apiKey) return reply(req, { error: 'Secret BITESHIP_API_KEY belum disetel.' }, 503)

    const { data: claim, error: claimError } = await service.rpc('claim_marketplace_biteship_shipment' as never, {
      p_order_id: orderId,
      p_user_id: user.id,
    } as never)
    if (claimError) {
      console.error('Biteship shipment claim rejected', { code: claimError.code })
      const denied = claimError.code === '42501'
      return reply(req, { error: denied ? claimError.message : 'Order belum memenuhi syarat membuat shipment.' }, denied ? 403 : 409)
    }
    const claimData = claim as Record<string, unknown>
    const currentState = String(claimData.state ?? '')
    if (currentState === 'CREATED' || currentState === 'DELIVERED') {
      const { data: shipment, error: markError } = await service.rpc('mark_marketplace_biteship_order_sent' as never, {
        p_order_id: orderId,
        p_user_id: user.id,
      } as never)
      if (markError) return reply(req, { error: 'Shipment sudah ada, tetapi status order belum dapat diselaraskan.' }, 409)
      return reply(req, { created: true, existing: true, shipment: claimData, order_synced: Boolean(shipment) })
    }
    if (claimData.manual_review_required === true || currentState !== 'CREATING') {
      return reply(req, {
        error: 'Hasil permintaan sebelumnya belum pasti. Jangan membuat shipment ulang; admin perlu mencocokkan reference ID di dashboard Biteship.',
        state: currentState,
        reference_id: claimData.provider_reference_id,
        manual_review_required: true,
      }, 409)
    }

    const [{ data: order, error: orderError }, { data: merchant, error: merchantError }, { data: lines, error: linesError }] = await Promise.all([
      service.from('orders').select('id,merchant_id,status,payment_status,delivery_type,delivery_address,delivery_phone,delivery_name,delivery_lat,delivery_lng,shipping_cost,subtotal,notes').eq('id', orderId).maybeSingle(),
      service.from('merchants').select('id,user_id,name,phone,address,location_lat,location_lng').eq('user_id', user.id).maybeSingle(),
      service.from('order_items').select('product_id,product_name,product_price,quantity').eq('order_id', orderId),
    ])
    if (orderError || merchantError || linesError || !order || !merchant || !lines?.length) {
      await service.from('marketplace_biteship_shipments').update({ status: 'FAILED', last_error_code: 'required_order_data_missing', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      return reply(req, { error: 'Data order, toko, atau item tidak lengkap untuk membuat pengiriman.' }, 422)
    }
    if (order.merchant_id !== merchant.id || order.payment_status !== 'PAID' || order.delivery_type !== 'EXPEDITION') {
      await service.from('marketplace_biteship_shipments').update({ status: 'FAILED', last_error_code: 'order_precondition_changed', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      return reply(req, { error: 'Status order berubah; shipment tidak dibuat.' }, 409)
    }
    if (!merchant.phone?.trim() || !merchant.address?.trim()
        || !isPoint(Number(merchant.location_lat), Number(merchant.location_lng))
        || !order.delivery_name?.trim() || !order.delivery_phone?.trim() || !order.delivery_address?.trim()
        || !isPoint(Number(order.delivery_lat), Number(order.delivery_lng))) {
      await service.from('marketplace_biteship_shipments').update({ status: 'FAILED', last_error_code: 'address_or_contact_incomplete', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      return reply(req, { error: 'Alamat, kontak, dan koordinat asal/tujuan harus lengkap.' }, 422)
    }

    const productIds = [...new Set(lines.map((line) => line.product_id).filter((id): id is string => typeof id === 'string'))]
    if (productIds.length !== lines.length) {
      await service.from('marketplace_biteship_shipments').update({ status: 'FAILED', last_error_code: 'product_missing', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      return reply(req, { error: 'Ada item yang tidak lagi terhubung ke produk dengan berat valid.' }, 422)
    }
    const { data: products, error: productsError } = await service.from('products')
      .select('id,shipping_weight_kg').in('id', productIds).eq('merchant_id', merchant.id)
    if (productsError || !products || products.length !== productIds.length) {
      await service.from('marketplace_biteship_shipments').update({ status: 'FAILED', last_error_code: 'product_weight_unavailable', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      return reply(req, { error: 'Berat item tidak dapat diverifikasi.' }, 422)
    }
    const productById = new Map(products.map((product) => [product.id, product]))
    let items: Array<{ name: string; value: number; quantity: number; weight: number }>
    try {
      items = lines.map((line) => {
        const product = line.product_id ? productById.get(line.product_id) : undefined
        const weight = Math.ceil(Number(product?.shipping_weight_kg) * 1000)
        const value = Math.round(Number(line.product_price))
        if (!product || !Number.isSafeInteger(weight) || weight <= 0 || !Number.isSafeInteger(value)
            || value < 0 || !Number.isInteger(line.quantity) || line.quantity <= 0) {
          throw new Error('Item atau berat produk tidak valid.')
        }
        return { name: String(line.product_name).slice(0, 120), value, quantity: line.quantity, weight }
      })
    } catch {
      await service.from('marketplace_biteship_shipments').update({ status: 'FAILED', last_error_code: 'invalid_item_weight_or_value', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      return reply(req, { error: 'Berat, nilai, atau jumlah item tidak valid untuk membuat shipment.' }, 422)
    }

    const { data: fullOrder, error: contractError } = await service.from('orders')
      .select('shipping_pricing_contract').eq('id', orderId).maybeSingle()
    const pricing = fullOrder?.shipping_pricing_contract as Record<string, unknown> | null
    if (contractError || !pricing || pricing.contract !== 'BITESHIP_RATE_V1'
        || pricing.courier_company !== claimData.courier_company || pricing.courier_type !== claimData.courier_type) {
      await service.from('marketplace_biteship_shipments').update({ status: 'FAILED', last_error_code: 'shipping_contract_mismatch', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      return reply(req, { error: 'Kontrak layanan ekspedisi pada order tidak cocok.' }, 409)
    }
    const referenceId = String(claimData.provider_reference_id)
    const requestBody = {
      shipper_contact_name: String(merchant.name).slice(0, 120),
      shipper_contact_phone: String(merchant.phone).slice(0, 40),
      shipper_organization: String(merchant.name).slice(0, 120),
      origin_contact_name: String(merchant.name).slice(0, 120),
      origin_contact_phone: String(merchant.phone).slice(0, 40),
      origin_address: String(merchant.address).slice(0, 500),
      origin_coordinate: { latitude: Number(merchant.location_lat), longitude: Number(merchant.location_lng) },
      destination_contact_name: String(order.delivery_name).slice(0, 160),
      destination_contact_phone: String(order.delivery_phone).slice(0, 40),
      destination_address: String(order.delivery_address).slice(0, 500),
      destination_coordinate: { latitude: Number(order.delivery_lat), longitude: Number(order.delivery_lng) },
      courier_company: String(claimData.courier_company),
      courier_type: String(claimData.courier_type),
      delivery_type: 'now',
      order_note: order.notes ? String(order.notes).slice(0, 500) : undefined,
      reference_id: referenceId,
      metadata: { sadesa_order_id: orderId },
      items,
    }
    const base = (Deno.env.get('BITESHIP_API_BASE_URL') || 'https://api.biteship.com').replace(/\/+$/, '')
    let response: Response
    try {
      providerRequestStarted = true
      response = await fetch(`${base}/v1/orders`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(20_000),
      })
    } catch (error) {
      await service.from('marketplace_biteship_shipments').update({ status: 'UNKNOWN', last_error_code: error instanceof DOMException && error.name === 'TimeoutError' ? 'provider_timeout' : 'provider_network_error', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      console.error('Biteship order result is ambiguous', { order_id: orderId })
      return reply(req, { error: 'Respons Biteship tidak pasti. Shipment tidak akan dicoba ulang otomatis untuk mencegah pengiriman ganda.', state: 'UNKNOWN', reference_id: referenceId }, 202)
    }
    const payload = await response.json().catch(() => null) as ProviderOrder | null
    if (!response.ok) {
      const definiteFailure = response.status >= 400 && response.status < 500 && response.status !== 408
      const nextState = definiteFailure ? 'FAILED' : 'UNKNOWN'
      await service.from('marketplace_biteship_shipments').update({ status: nextState, last_error_code: `provider_http_${response.status}`, last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      console.error('Biteship order API rejected request', { order_id: orderId, status: response.status })
      return reply(req, {
        error: definiteFailure ? 'Biteship menolak pembuatan shipment. Periksa alamat, layanan, dan saldo akun Biteship sebelum mencoba lagi.' : 'Respons Biteship tidak pasti; shipment tidak akan dicoba ulang otomatis.',
        state: nextState,
        reference_id: referenceId,
      }, definiteFailure ? 502 : 202)
    }
    if (!payload?.success || typeof payload.id !== 'string' || !payload.id.trim()) {
      await service.from('marketplace_biteship_shipments').update({ status: 'UNKNOWN', last_error_code: 'provider_success_without_order_id', last_error_at: new Date().toISOString() }).eq('order_id', orderId).eq('status', 'CREATING')
      return reply(req, { error: 'Biteship memberi respons tanpa ID order. Jangan mengulang otomatis; perlu pemeriksaan admin.', state: 'UNKNOWN', reference_id: referenceId }, 202)
    }
    providerOrderIdForRecovery = payload.id
    const estimatedCost = safeInteger(payload.price)
    const courier = payload.courier ?? {}
    const { data: completed, error: completeError } = await service.rpc('complete_marketplace_biteship_shipment' as never, {
      p_order_id: orderId,
      p_user_id: user.id,
      p_provider_order_id: payload.id,
      p_provider_status: payload.status ?? null,
      p_tracking_id: courier.tracking_id ?? null,
      p_waybill_id: courier.waybill_id ?? null,
      p_tracking_url: safeTrackingUrl(courier.link),
      p_estimated_cost_rupiah: estimatedCost,
    } as never)
    if (completeError) {
      await service.from('marketplace_biteship_shipments').update({
        status: 'UNKNOWN', provider_order_id: payload.id,
        tracking_id: courier.tracking_id ?? null, waybill_id: courier.waybill_id ?? null,
        tracking_url: safeTrackingUrl(courier.link), estimated_carrier_cost_rupiah: estimatedCost,
        last_error_code: 'database_finalize_failed', last_error_at: new Date().toISOString(),
      }).eq('order_id', orderId).eq('status', 'CREATING')
      console.error('Biteship order created but database finalization failed', { order_id: orderId, code: completeError.code })
      return reply(req, { error: 'Biteship sudah membuat shipment, tetapi Sadesa belum dapat menyelesaikan pencatatan. Jangan ulangi; perlu rekonsiliasi admin.', state: 'UNKNOWN', reference_id: referenceId }, 202)
    }
    return reply(req, { created: true, shipment: completed })
  } catch (error) {
    if (orderIdForRecovery) {
      const recoveryState = providerRequestStarted ? 'UNKNOWN' : 'FAILED'
      await service.from('marketplace_biteship_shipments').update({
        status: recoveryState,
        provider_order_id: providerOrderIdForRecovery,
        last_error_code: 'shipment_unhandled_error',
        last_error_at: new Date().toISOString(),
      }).eq('order_id', orderIdForRecovery).eq('status', 'CREATING')
    }
    console.error('Biteship shipment operation failed', { error: error instanceof Error ? error.message : 'unknown' })
    return reply(req, { error: error instanceof Error && error.message.includes('berat produk') ? error.message : 'Pembuatan shipment gagal. Periksa data order atau hubungi admin.' }, 500)
  }
})
