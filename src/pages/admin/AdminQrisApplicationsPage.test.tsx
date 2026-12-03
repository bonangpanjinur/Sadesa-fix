import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import AdminQrisApplicationsPage from './AdminQrisApplicationsPage';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  invoke: vi.fn(),
  getSession: vi.fn(),
  createSignedUrl: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: mocks.from,
    rpc: mocks.rpc,
    functions: { invoke: mocks.invoke },
    auth: { getSession: mocks.getSession },
    storage: { from: vi.fn(() => ({ createSignedUrl: mocks.createSignedUrl })) },
  },
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'admin-user' } }) }));
vi.mock('@/components/admin/AdminLayout', () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/ui/ImageUpload', () => ({
  ImageUpload: ({ onChange }: { onChange: (value: string) => void }) => (
    <button type="button" onClick={() => onChange('qris/merchant-1.png')}>Pilih QRIS uji</button>
  ),
}));

function application(overrides: Record<string, unknown> = {}) {
  return {
    id: 'application-1',
    application_number: 'QR-TEST-001',
    merchant_id: 'merchant-1',
    applicant_user_id: 'merchant-user-1',
    default_bank_name: null,
    default_account_number: null,
    default_account_name: null,
    business_criteria_code: 'UMI',
    business_age_code: 'MORE_THAN_1_YEAR',
    qris_merchant_name_short: 'Toko Uji',
    qris_merchant_name: 'Toko Uji Sadesa',
    documents: {},
    status: 'APPROVED_PENDING_ISSUANCE',
    decision_note: null,
    qris_reference: null,
    qris_asset_key: null,
    gdc_merchant_id: null,
    gdc_account_number: null,
    gdc_mpm_enabled: false,
    submitted_at: '2026-11-20T00:00:00.000Z',
    revision_number: 1,
    merchant: { name: 'Toko Uji', city: 'Bandung' },
    ...overrides,
  };
}

function arrange(selectedApplication: ReturnType<typeof application>, signedUrl: string | null = null) {
  const legacyQuery = { select: vi.fn(), eq: vi.fn(), order: vi.fn().mockResolvedValue({ data: [], error: null }) };
  legacyQuery.select.mockReturnValue(legacyQuery);
  legacyQuery.eq.mockReturnValue(legacyQuery);
  mocks.from.mockReturnValue(legacyQuery);
  mocks.rpc.mockImplementation((name: string) => name === 'admin_list_qris_applications'
    ? Promise.resolve({ data: [selectedApplication], error: null })
    : Promise.resolve({ data: null, error: null }));
  mocks.invoke.mockResolvedValue({ data: { status: 'PREVIEW', amount: 1000, currency: 'IDR', qr_content: 'sandbox-emv-payload', reference_no: 'sandbox-ref-1' }, error: null });
  mocks.createSignedUrl.mockResolvedValue({ data: signedUrl ? { signedUrl } : null, error: null });
  render(<AdminQrisApplicationsPage />);
}

async function selectApplication() {
  const applicationButton = await screen.findByRole('button', { name: /Toko Uji/ });
  await act(async () => {
    fireEvent.click(applicationButton);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function clickAndFlush(button: HTMLElement) {
  await act(async () => {
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('Admin QRIS GDC mapping controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'admin-token' } }, error: null });
  });

  it('lists every current application status as a selectable filter', async () => {
    arrange(application({ status: 'SUBMITTED' }));

    expect(await screen.findByRole('button', { name: /Toko Uji/ })).toBeInTheDocument();
    expect(screen.getByText('1 pengajuan perlu ditangani')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Menunggu Verifikasi' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Sedang Diverifikasi' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Perlu Perbaikan' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Ditolak' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Disetujui — Menunggu Penerbitan' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Menunggu Aktivasi' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'QRIS Aktif' })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(8);
  });

  it('offers copy and download controls for merchant data and signed private documents', async () => {
    const clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: clipboardWrite } });
    arrange(application({ documents: { OWNER_ID: 'admin-user/application-1/owner_id.jpg' } }),
      'https://project.supabase.co/storage/v1/object/sign/qris-applications/admin-user/application-1/owner_id.jpg?token=short');
    await selectApplication();

    expect(screen.getByRole('button', { name: 'Salin semua data' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unduh data (.txt)' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Salin nama merchant' }).length).toBeGreaterThan(0);
    expect(await screen.findByRole('link', { name: 'Lihat dokumen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unduh' })).toBeInTheDocument();
    await clickAndFlush(screen.getByRole('button', { name: 'Salin semua data' }));
    expect(clipboardWrite).toHaveBeenCalledWith(expect.stringContaining('Nama merchant: Toko Uji'));
  });

  it('does not allow approval while any required merchant document is missing', async () => {
    arrange(application({ status: 'SUBMITTED', documents: { OWNER_ID: 'admin-user/application-1/owner_id.jpg' } }));
    await selectApplication();

    expect(screen.getByRole('alert')).toHaveTextContent('Foto Selfie Pemilik');
    expect(screen.getByRole('alert')).toHaveTextContent('Foto Lokasi Usaha');
    expect(screen.getByRole('alert')).toHaveTextContent('Foto Produk');
    expect(screen.getByRole('button', { name: 'Setujui' })).toBeDisabled();
  });

  it('shows administrators whether a merchant is an MSME or a non-MSME business', async () => {
    arrange(application({ business_criteria_code: 'UBE' }));
    await selectApplication();

    expect(screen.getByText(/UBE — Usaha Besar \(bukan UMKM\)/)).toBeInTheDocument();
  });

  it('saves approved GDC identity with QRIS issuance data before activation', async () => {
    arrange(application());
    await selectApplication();

    fireEvent.change(screen.getByLabelText('Nomor referensi QRIS'), { target: { value: 'QR-REF-001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pilih QRIS uji' }));
    fireEvent.change(screen.getByLabelText(/^GDC Merchant ID/), { target: { value: 'MID-001' } });
    fireEvent.change(screen.getByLabelText(/^GDC Account Number/), { target: { value: '000123456789' } });
    await clickAndFlush(screen.getByRole('button', { name: 'Simpan Data Gateway — Menunggu Aktivasi' }));

    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_issue_qris_mpm', {
      p_application_id: 'application-1',
      p_qris_reference: 'QR-REF-001',
      p_qris_asset_key: 'qris/merchant-1.png',
      p_gdc_merchant_id: 'MID-001',
      p_gdc_account_number: '000123456789',
      p_nmid: null,
    }));
  });

  it('activates dynamic MPM with the admin RPC after the GDC mapping is saved', async () => {
    arrange(application({
      status: 'ISSUED_PENDING_ACTIVATION',
      gdc_merchant_id: 'MID-001',
      gdc_account_number: '000123456789',
    }));
    await selectApplication();
    await clickAndFlush(await screen.findByRole('button', { name: 'Aktifkan QRIS' }));

    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_activate_qris', {
      p_application_id: 'application-1',
    }));
  });

  it('lets admins activate dynamic MPM only through the explicit admin RPC', async () => {
    arrange(application({
      status: 'ACTIVE',
      gdc_merchant_id: 'MID-001',
      gdc_account_number: '000123456789',
      gdc_mpm_enabled: false,
    }));
    await selectApplication();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await clickAndFlush(await screen.findByRole('button', { name: 'Aktifkan QRIS Dinamis' }));

    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_set_qris_mpm_enabled', {
      p_application_id: 'application-1',
      p_enabled: true,
    }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('Toko Uji'));
    confirmSpy.mockRestore();
  });

  it('requires the edited mapping to be saved before enabling dynamic MPM', async () => {
    arrange(application({
      status: 'ACTIVE',
      gdc_merchant_id: 'MID-OLD',
      gdc_account_number: '000111',
      gdc_mpm_enabled: false,
    }));
    await selectApplication();
    fireEvent.change(await screen.findByLabelText(/^GDC Merchant ID/), { target: { value: 'MID-NEW' } });

    expect(screen.getByRole('button', { name: 'Aktifkan QRIS Dinamis' })).toBeDisabled();
    expect(mocks.rpc).not.toHaveBeenCalledWith('admin_configure_qris_mpm', expect.anything());
    expect(mocks.rpc).not.toHaveBeenCalledWith('admin_set_qris_mpm_enabled', expect.anything());
  });

  it('saves an updated active mapping through the RPC that disables it pending reverification', async () => {
    arrange(application({
      status: 'ACTIVE',
      gdc_merchant_id: 'MID-OLD',
      gdc_account_number: '000111',
      gdc_mpm_enabled: true,
    }));
    await selectApplication();
    fireEvent.change(await screen.findByLabelText(/^GDC Merchant ID/), { target: { value: 'MID-NEW' } });
    fireEvent.change(screen.getByLabelText(/^GDC Account Number/), { target: { value: '000222' } });
    await clickAndFlush(screen.getByRole('button', { name: 'Simpan Mapping (Dinamis Dinonaktifkan)' }));

    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_configure_qris_mpm', {
      p_application_id: 'application-1',
      p_gdc_merchant_id: 'MID-NEW',
      p_gdc_account_number: '000222',
      p_nmid: null,
    }));
    expect(mocks.rpc).toHaveBeenCalledWith('admin_set_qris_mpm_enabled', {
      p_application_id: 'application-1',
      p_enabled: false,
    });
  });

  it('does not enable dynamic MPM until an issued QRIS has been activated by an admin', async () => {
    arrange(application({
      status: 'ISSUED_PENDING_ACTIVATION',
      qris_reference: 'QR-REF-001',
      gdc_merchant_id: 'MID-PENDING',
      gdc_account_number: '000333',
    }));
    await selectApplication();

    expect(screen.getByText(/^NMID:/)).toHaveTextContent('GDC Merchant ID: MID-PENDING');
    expect(screen.getByRole('button', { name: 'Aktifkan QRIS' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aktifkan QRIS Dinamis' })).not.toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalledWith('admin_set_qris_mpm_enabled', expect.anything());
  });

  it('previews dynamic QR through the sandbox for a saved mapping before activation', async () => {
    arrange(application({
      status: 'ISSUED_PENDING_ACTIVATION',
      gdc_merchant_id: 'MID-SANDBOX',
      gdc_account_number: '000123456789',
    }));
    await selectApplication();
    await clickAndFlush(await screen.findByRole('button', { name: 'Buat QR Uji Sandbox · Rp1.000' }));

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('gdc-qris-mpm', {
      body: { action: 'admin_preview', application_id: 'application-1' },
      headers: { Authorization: 'Bearer admin-token' },
    }));
    expect(await screen.findByLabelText('QRIS dinamis sandbox Toko Uji')).toBeInTheDocument();
    expect(screen.getByText('QR UJI SANDBOX — JANGAN DIBAYAR')).toBeInTheDocument();
    expect(screen.getByText(/Referensi sandbox: sandbox-ref-1/)).toBeInTheDocument();
  });
});
