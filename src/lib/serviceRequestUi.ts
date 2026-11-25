export type ServiceRequestUiState = {
  status: string;
  requester_completed?: boolean;
  provider_completed?: boolean;
  requester_approved?: boolean;
  provider_approved?: boolean;
  payment_due_at?: string | null;
  completion_due_at?: string | null;
  cancellation_reason?: string | null;
};

export type ServiceTimelineEvent = {
  key: string;
  label: string;
  description: string;
  tone: 'complete' | 'current' | 'pending' | 'danger';
};

export const SERVICE_STATUS_LABELS: Record<string, string> = {
  NEGOTIATING: 'Negosiasi',
  WAITING_PAYMENT: 'Menunggu pembayaran',
  PAID_TO_ADMIN: 'Dana dibayar ke admin',
  APPROVED_TO_START: 'Siap dimulai',
  IN_PROGRESS: 'Sedang dikerjakan',
  WAITING_CONFIRMATION: 'Menunggu konfirmasi',
  COMPLETED: 'Selesai',
  DISPUTED: 'Dalam sengketa',
  CANCELLED: 'Dibatalkan',
  REFUNDED: 'Direfund',
};

export const SERVICE_QUEUE_FILTERS = [
  { key: 'ACTION_REQUIRED', label: 'Perlu tindakan' },
  { key: 'ACTIVE', label: 'Berjalan' },
  { key: 'WAITING', label: 'Menunggu' },
  { key: 'COMPLETED', label: 'Selesai' },
  { key: 'ARCHIVE', label: 'Arsip' },
] as const;

export type ServiceQueueFilter = (typeof SERVICE_QUEUE_FILTERS)[number]['key'];

export function getServiceQueueFilter(request: ServiceRequestUiState, actor: 'requester' | 'provider'): ServiceQueueFilter {
  if (['COMPLETED'].includes(request.status)) return 'COMPLETED';
  if (['CANCELLED', 'REFUNDED'].includes(request.status)) return 'ARCHIVE';
  if (request.status === 'DISPUTED') return 'ACTION_REQUIRED';
  if (actor === 'provider' && request.status === 'NEGOTIATING' && !request.provider_approved) return 'ACTION_REQUIRED';
  if (actor === 'requester' && request.status === 'NEGOTIATING' && request.provider_approved && !request.requester_approved) return 'ACTION_REQUIRED';
  if (actor === 'provider' && request.status === 'APPROVED_TO_START') return 'ACTION_REQUIRED';
  if (actor === 'requester' && ['WAITING_PAYMENT', 'WAITING_CONFIRMATION'].includes(request.status)) return 'ACTION_REQUIRED';
  if (['IN_PROGRESS'].includes(request.status)) return 'ACTIVE';
  return 'WAITING';
}

export function getServiceNextAction(request: ServiceRequestUiState, actor: 'requester' | 'provider'): string {
  if (request.status === 'NEGOTIATING') {
    if (actor === 'provider' && !request.provider_approved) return 'Kirim penawaran harga atau tolak request.';
    if (actor === 'requester' && request.provider_approved && !request.requester_approved) return 'Tinjau dan setujui penawaran harga.';
    return 'Tunggu respons pihak lain dalam negosiasi.';
  }
  if (request.status === 'WAITING_PAYMENT') return actor === 'requester' ? 'Bayar dan unggah bukti transfer.' : 'Tunggu pembayaran requester diverifikasi admin.';
  if (request.status === 'PAID_TO_ADMIN') return actor === 'provider' ? 'Dana sudah dibayar dan ditahan admin; mulai pekerjaan sesuai kesepakatan.' : 'Pembayaran sudah diterima admin dan ditahan selama pekerjaan berlangsung; ini belum berarti pekerjaan selesai atau payout penyedia sudah cair.';
  if (request.status === 'APPROVED_TO_START') return actor === 'provider' ? 'Mulai pekerjaan sesuai kesepakatan; pembayaran sudah diverifikasi dan dana masih ditahan admin.' : 'Pembayaran sudah diverifikasi. Tunggu penyedia memulai pekerjaan; dana masih ditahan admin.';
  if (request.status === 'IN_PROGRESS') return actor === 'provider' ? 'Selesaikan pekerjaan dan konfirmasi.' : 'Pantau pekerjaan dan komunikasikan kebutuhan.';
  if (request.status === 'WAITING_CONFIRMATION') return actor === 'requester' && !request.requester_completed ? 'Periksa hasil pekerjaan, lalu konfirmasi selesai atau buka sengketa. Payout belum dinyatakan cair.' : 'Konfirmasi penyedia sudah tersimpan; tunggu requester memeriksa hasil dan konfirmasi. Payout belum dinyatakan cair.';
  if (request.status === 'DISPUTED') return 'Tunggu peninjauan admin; gunakan chat untuk bukti tambahan.';
  if (request.status === 'COMPLETED') return 'Transaksi selesai.';
  if (request.status === 'CANCELLED') return request.cancellation_reason ? `Dibatalkan: ${request.cancellation_reason}` : 'Transaksi dibatalkan.';
  if (request.status === 'REFUNDED') return 'Refund selesai dicatat.';
  return 'Pantau pembaruan request.';
}

export function buildServiceTimeline(request: ServiceRequestUiState): ServiceTimelineEvent[] {
  const steps = [
    { key: 'NEGOTIATING', label: 'Request dibuat', description: 'Detail kebutuhan dan harga sedang disepakati.' },
    { key: 'WAITING_PAYMENT', label: 'Pembayaran & dana ditahan', description: 'Requester membayar; setelah diverifikasi, dana diterima dan ditahan admin. Ini bukan tanda pekerjaan selesai atau payout cair.' },
    { key: 'APPROVED_TO_START', label: 'Siap dimulai', description: 'Pembayaran diverifikasi; dana tetap ditahan admin saat penyedia mulai bekerja.' },
    { key: 'IN_PROGRESS', label: 'Pekerjaan', description: 'Penyedia mengerjakan layanan yang disepakati.' },
    { key: 'WAITING_CONFIRMATION', label: 'Konfirmasi', description: 'Kedua pihak mengonfirmasi hasil pekerjaan.' },
    { key: 'COMPLETED', label: 'Selesai', description: 'Pekerjaan dan transaksi telah dikonfirmasi selesai.' },
  ];
  if (request.status === 'CANCELLED' || request.status === 'REFUNDED' || request.status === 'DISPUTED') {
    return [{ key: request.status, label: SERVICE_STATUS_LABELS[request.status] || request.status, description: getServiceNextAction(request, 'requester'), tone: request.status === 'DISPUTED' ? 'danger' : 'current' }];
  }
  const order = ['NEGOTIATING', 'WAITING_PAYMENT', 'PAID_TO_ADMIN', 'APPROVED_TO_START', 'IN_PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED'];
  const currentIndex = order.indexOf(request.status);
  return steps.map((step) => ({
    ...step,
    ...(step.key === 'WAITING_PAYMENT' && ['PAID_TO_ADMIN', 'APPROVED_TO_START', 'IN_PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED'].includes(request.status)
      ? { label: 'Dana diterima admin', description: 'Pembayaran terverifikasi dan dana ditahan admin selama pekerjaan berlangsung; belum berarti pekerjaan selesai atau payout provider cair.' }
      : {}),
    tone: request.status === 'PAID_TO_ADMIN' && step.key === 'WAITING_PAYMENT'
      ? 'current'
      : currentIndex >= order.indexOf(step.key)
        ? (request.status === step.key ? 'current' : 'complete')
        : 'pending',
  }));
}
