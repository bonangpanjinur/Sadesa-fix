import { ArrowRightLeft, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { ServicePayoutControls } from '@/components/admin/ServicePayoutControls';
import { Button } from '@/components/ui/button';

export default function AdminServiceFinancePage() {
  return <AdminLayout title="Keuangan Penyedia Jasa" subtitle="Escrow, pengajuan payout provider, dan rekonsiliasi">
    <div className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
      <p className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4" />Payout tetap melalui kontrol berjenjang</p>
      <p className="mt-1">Pengajuan provider melewati persetujuan dan maker-checker. Pencatatan transfer manual telah dihentikan; payout menunggu adapter GDC provider dan record legacy hanya dapat direkonsiliasi.</p>
    </div>
    <div className="mb-4 flex flex-wrap gap-2">
      <Button asChild variant="outline"><Link to="/admin/services?tab=proofs"><ArrowRightLeft className="mr-2 h-4 w-4" />Buka review bukti pembayaran</Link></Button>
      <Button asChild variant="outline"><Link to="/admin/services?tab=report">Lihat laporan escrow jasa</Link></Button>
    </div>
    <ServicePayoutControls />
  </AdminLayout>;
}
