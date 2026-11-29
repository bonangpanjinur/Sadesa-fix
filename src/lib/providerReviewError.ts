type ProviderReviewError = {
  code?: string | null;
  message?: string | null;
};

export function getProviderReviewErrorMessage(error: ProviderReviewError) {
  const message = error.message || '';
  const normalized = message.toLowerCase();

  if (normalized.includes('every required provider requirement')
    || normalized.includes('requirements must be approved individually')
    || normalized.includes('provider requirements are incomplete')) {
    return 'Belum bisa diverifikasi. Buka “Review dokumen”, lalu setujui satu per satu semua persyaratan wajib yang lengkap dan valid.';
  }
  if (normalized.includes('provider onboarding must be submitted')) {
    return 'Pengajuan belum dikirim untuk ditinjau. Minta penyedia mengirim pendaftaran lengkap dari formulir akun penyedia jasa.';
  }
  if (normalized.includes('provider profile is not awaiting review')) {
    return 'Status pengajuan sudah berubah. Segarkan antrean provider sebelum mencoba lagi.';
  }
  if (normalized.includes('only the assigned referral verifier or an admin')
    || normalized.includes('admin role is required')
    || normalized.includes('admin access required')) {
    return 'Database belum mengenali sesi ini sebagai admin/verifikator yang berwenang. Periksa role akun dan masuk ulang, lalu coba kembali.';
  }
  if (error.code === 'PGRST202' || error.code === '42883') {
    return 'Fungsi verifikasi provider belum tersedia di database. Terapkan migration layanan terbaru lalu segarkan halaman.';
  }
  return message || 'Keputusan verifikasi provider gagal disimpan.';
}
