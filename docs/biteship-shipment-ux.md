# Implementasi UX Pengiriman Biteship untuk SaDesa

Status: diimplementasikan di branch `staging` mengikuti
`RencanaUXPengirimanBiteshipuntukSaDesa.md` (tahap 1–7). Fondasi Biteship yang
sudah ada di staging (bundle 297–301) dipertahankan; pekerjaan ini melengkapi
gap UX dan operasional tanpa menggandakan fondasi tersebut.

## Ringkasan per tahap

| Tahap | Isi implementasi |
|---|---|
| 1. Fondasi data & status | Bundle 304 menambahkan `fulfillment_mode`, timestamp event provider (`provider_handed_at`, `provider_delivered_at`, `last_provider_event_at`), `last_reconciled_at`/`reconciled_by`, `merchant_marked_handed_at`, `label_url`, `cost_bearer`, indeks antrean rekonsiliasi, dan tabel audit `marketplace_biteship_shipment_attempts`. Status bisnis pedagang/pembeli dipetakan di `src/lib/biteshipShipmentStatus.ts`; status pembayaran tetap terpisah dari status pengiriman. |
| 2. Pembuatan shipment | Edge `biteship-shipment` menerima `action: "create_shipment"`, hanya berjalan setelah pembayaran terkonfirmasi melalui claim RPC bundle 301 (unik per order, idempotency key `sadesa-<order_id>`), mengirim `origin_collection_method` dari quote, menyimpan provider order ID/AWB/label/tracking URL, menulis audit attempt, dan tidak pernah retry otomatis pada hasil ambigu. |
| 3. UX pedagang | `BiteshipShipmentCard` (audience merchant): tombol **Pesanan siap dikirim** (RPC `merchant_confirm_biteship_ready`), kartu resi dengan **Salin**, **Cetak label** (URL label provider bila ada, jika tidak label internal SaDesa), instruksi pickup/drop-off, **Salin alamat pickup**, **Hubungi pembeli**, **Tandai sudah diserahkan** (drop-off; hanya mencatat tanda, bukan status diterima kurir), timeline, dan notifikasi tindakan. Halaman `MerchantOrdersPage` menautkan RPC siap-kirim dan tanda-serah. |
| 4. UX pembeli | Kartu yang sama (audience buyer) pada `OrderTrackingPage`: status pre-AWB (pembayaran diterima → diproses pedagang → sedang dibuatkan pengiriman), resi hanya tampil setelah shipment dibuat, **Salin resi**, **Lacak pengiriman**, timeline, pesan bantuan, dan state tidak pasti tanpa tombol kirim ulang (hanya **Muat ulang status**). Fallback ekspedisi lama tetap tampil untuk order non-Biteship. |
| 5. UX admin | `BiteshipOperationsPanel` di `AdminFinancePage`: counter operasional, filter merchant/kurir/status/tanggal/status rekonsiliasi, detail yang memisahkan status bisnis vs status teknis provider, antrean exception (kurir belum aktif, timeout, resi belum tersinkron, pickup bermasalah, biaya adjustment), aksi rekonsiliasi aman (sinkron status provider, tautkan provider order, konfirmasi serah, tandai perlu tindakan, selesaikan gagal pasti), dan laporan margin ongkir. Panel lama `BiteshipReconciliationPanel` digantikan panel ini. |
| 6. Webhook & rekonsiliasi | Webhook tetap memakai shared-secret header terkonfigurasi (`BITESHIP_WEBHOOK_SECRET`/`BITESHIP_WEBHOOK_HEADER_NAME`; dokumentasi resmi Biteship tidak mendokumentasikan HMAC) dan dedup delivery ID. Bundle 305 memperbarui `process_marketplace_biteship_webhook`: mapping status resmi (`confirmed`, `allocated`, `pickingUp`, `picked`, `inTransit`, `droppingOff`, `returnInTransit`, `onHold`, `delivered`, `rejected`, `courierNotFound`, `returned`, `cancelled`, `disposed`) ke lifecycle DB + timestamp provider, notifikasi lifecycle idempotent. Rekonsiliasi status via edge `biteship-shipping` action `admin_reconcile_status` mengambil fakta provider (GET order/tracking) lalu menerapkannya lewat RPC webhook yang sama — tidak pernah membuat order kedua. |
| 7. Biaya aktual | Biaya awal (`estimated_carrier_cost_rupiah`), biaya aktual (`actual_carrier_cost_rupiah`), dan settlement clearing dari bundle 301 dipertahankan. Kebijakan penanggung selisih: `platform_clearing` (clearing ongkir pembeli menyerap selisih terlebih dahulu; reserve pedagang hanya estimasi kekurangan di atas ongkir pembeli, sesuai settlement 301). View `biteship_shipping_margin_report` (bundle 305: admin/service-only) menampilkan ongkir pembeli vs biaya awal/akhir, selisih, dan margin clearing per shipment. |

## Notifikasi lifecycle

Bundle 305 memperkenalkan ledger `biteship_shipment_notifications`
kunci unik `(shipment_id, audience, event_key)`; `notify_biteship_shipment_event`
menulis notifikasi dalam-app secara idempotent per event (created, handed,
delivered, returned, problem, reconciled, needs-review, failed-resolved).
Notifikasi “pedagang siap” dikirim oleh RPC `merchant_confirm_biteship_ready`
sebelum shipment row dibuat (transisi PROCESSED → READY adalah guard-nya).

## Konfigurasi server (Edge Function secrets)

Jangan pernah menaruh secret Biteship di frontend/`VITE_*`:

- `BITESHIP_API_KEY`
- `BITESHIP_API_BASE_URL` (default `https://api.biteship.com`)
- `BITESHIP_RATES_ENABLED` (`true` untuk mengaktifkan quote tarif)
- `BITESHIP_SHIPMENTS_ENABLED` (`true` untuk mengaktifkan pembuatan shipment)
- `BITESHIP_WEBHOOK_SECRET` + `BITESHIP_WEBHOOK_HEADER_NAME` (default `X-Biteship-Secret`)
- `ALLOWED_ORIGINS`

Entri fungsi `biteship-shipping`, `biteship-shipment`, dan `biteship-webhook`
didaftarkan di `supabase/config.toml` dengan `verify_jwt = false` karena
masing-masing memvalidasi kredensialnya sendiri di handler (sesi merchant/
admin untuk shipping & shipment; shared-secret header untuk webhook).

## Catatan penerapan

- Bundle 304 + 305 bersifat forward-only dan idempotent; manifest bootstrap
  diperbarui (521 migrasi dalam 312 bundle) dan lolos
  `scripts/validate-bootstrap-bundles.py`.
- Tidak ada migrasi yang diterapkan ke database live dan tidak ada deploy
  Edge Function dalam perubahan ini; keduanya mengikuti proses staging yang
  biasa setelah review.
- Tes terkait: `src/lib/biteshipShipmentStatus.test.ts`,
  `src/lib/biteshipShipmentUxContract.test.ts`,
  `src/lib/biteshipShippingContract.test.ts`,
  `src/lib/biteshipOrdersWebhookFinanceContract.test.ts`.

## Batasan yang disengaja

- Label URL hanya diambil dari respons provider bila tersedia; bila tidak,
  UI mencetak label internal SaDesa yang diberi label jelas sebagai label
  internal (bukan AWB resmi), sesuai rencana.
- Status DB shipment tetap kasar (`CREATING/UNKNOWN/CREATED/DELIVERED/FAILED/NEEDS_REVIEW`)
  untuk menjaga invariant settlement; granularitas provider disimpan di
  `provider_status` dan timestamp, lalu diterjemahkan ke label bisnis di klien.
- Biaya adjustment dicatat dan ditampilkan di admin; tidak ada pemotongan
  saldo pedagang di luar mekanisme reserve/settlement bundle 301 yang sudah ada.
