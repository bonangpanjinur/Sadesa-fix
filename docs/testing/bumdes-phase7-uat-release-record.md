# Template UAT dan Release Record BUMDes Fase 7

Gunakan template ini pada database staging terisolasi. Jangan mengisi credential, token, atau data pribadi produksi.

## Identitas run

- Commit SHA:
- Supabase project ref staging:
- Environment label: `staging`
- Waktu mulai UTC:
- Waktu selesai UTC:
- Migration manifest checksum:
- Approver teknis:
- Approver bisnis/Admin Desa:

## Fixture minimum

- [ ] Desa A dan Desa B
- [ ] Admin Desa A dan Admin Desa B
- [ ] Toko BUMDes A dan Toko BUMDes B dengan owner berbeda
- [ ] Merchant non-BUMDes
- [ ] Produk aktif, produk nonaktif, produk POS-linked, produk promo
- [ ] Order pickup, delivery, unpaid, paid/COD, dan order dengan shipment parsial
- [ ] Akun anonymous

## Hasil akses negatif/positif

| ID | Skenario | Expected | Actual | Evidence/query/log | Result | Tester |
|---|---|---|---|---|---|---|
| UAT-01 | Admin Desa A membaca produk BUMDes Desa A | allow | | | PASS/FAIL | |
| UAT-02 | Admin Desa A membaca produk BUMDes Desa B | deny | | | PASS/FAIL | |
| UAT-03 | Admin Desa A memoderasi non-BUMDes | deny | | | PASS/FAIL | |
| UAT-04 | Reason moderasi kosong/pendek | deny | | | PASS/FAIL | |
| UAT-05 | Temporary deactivation | hanya `is_active=false`, field lain sama | | | PASS/FAIL | |
| UAT-06 | Audit moderasi | actor/village/product/reason/time lengkap | | | PASS/FAIL | |
| UAT-07 | Notification owner | satu notifikasi ke owner yang benar | | | PASS/FAIL | |
| UAT-08 | Owner acknowledge/resolve | allow hanya pada merchant sendiri | | | PASS/FAIL | |
| UAT-09 | Owner A mengubah request Owner B | deny | | | PASS/FAIL | |
| UAT-10 | Admin Desa memakai RPC aktivasi lama | deny setelah Fase 6 | | | PASS/FAIL | |
| UAT-11 | Order transition lintas desa/merchant | deny | | | PASS/FAIL | |
| UAT-12 | Promo owner A pada produk B | deny | | | PASS/FAIL | |
| UAT-13 | Admin Desa membaca payout/rekening owner | deny | | | PASS/FAIL | |
| UAT-14 | Anonymous menjalankan RPC protected | deny `42501` | | | PASS/FAIL | |

## Quality gates

| Gate | Command/evidence | Result |
|---|---|---|
| Package manager | `pnpm install --frozen-lockfile` dan `pnpm validate:package-manager` | PASS/FAIL |
| Migration filename/order | `pnpm validate:migrations` | PASS/FAIL |
| Bootstrap bundle/checksum | `pnpm validate:db-bootstrap` | PASS/FAIL |
| Staging apply/replay/smoke | `bash scripts/validate-bootstrap-staging.sh` | PASS/FAIL |
| Contract/unit suite | `pnpm test` | PASS/FAIL |
| Integration/RLS | `pnpm test:integration` | PASS/FAIL |
| Lint | `pnpm exec eslint . --max-warnings=0` | PASS/FAIL |
| TypeScript | `pnpm exec tsc --noEmit` | PASS/FAIL; baseline exceptions listed |
| Production build | `pnpm build` | PASS/FAIL |
| RLS static audit | `pnpm audit:rls` | PASS/FAIL |

## Promotion decision

- [ ] Semua P0 access/price/order/stock gate lulus.
- [ ] Migration apply dan replay staging lulus.
- [ ] UAT operator toko BUMDes ditandatangani.
- [ ] UAT Admin Desa ditandatangani.
- [ ] Monitoring dashboard/alert siap.
- [ ] Rollback owner dan incident channel ditentukan.
- [ ] Tidak ada bukti yang hanya berasal dari file SQL atau build lokal.

**Keputusan:** GO / NO-GO  
**Alasan:**  
**Catatan rollback:**  
**Tanda tangan teknis:**  
**Tanda tangan bisnis:**  
