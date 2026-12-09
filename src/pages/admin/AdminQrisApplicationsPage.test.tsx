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
  const legacyQuery = {
    eq: vi.fn(() => ({ order: vi.fn().mockResolvedValue({ data: [], error: null }) })),
  };
  mocks.from.mockImplementation(() => ({
    select: vi.fn(() => legacyQuery),
    update: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
  }));
  mocks.rpc.mockImplementation((procedure: string) => Promise.resolve(
    procedure === 'admin_list_qris_applications'
      ? { data: [selectedApplication], error: null }
      : { data: null, error: null },
  ));
  mocks.invoke.mockResolvedValue({ data: { status: 'PREVIEW', amount: 1000, currency: 'IDR', qr_content: 'sandbox-emv-payload', reference_no: 'sandbox-ref-1', test_profile: 'MomToast' }, error: null });
  mocks.createSignedUrl.mockResolvedValue({ data: signedUrl ? { signedUrl } : null, error: null });
  render(<AdminQrisApplicationsPage />);
}

async function selectApplication() {
  const applicationButton = await screen.findByRole('button', { name: /QR-TEST-001/ });
  await act(async () => {
    fireEvent.click(applicationButton);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await screen.findByRole('heading', { name: /QR-TEST-001/ });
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

  it('selects a loaded application by its application number', async () => {
    arrange(application());
    await selectApplication();

    expect(screen.getByRole('heading', { name: /QR-TEST-001/ })).toBeInTheDocument();
  });

  it('shows the current workflow status and all supported status filters', async () => {
    arrange(application({ status: 'SUBMITTED' }));

    expect(await screen.findByText('Menunggu Verifikasi')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Perlu Perbaikan' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Ditolak' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Disetujui — Menunggu Penerbitan' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Menunggu Aktivasi' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'QRIS Aktif' })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(8);
  });

  it('shows a signed private document link and download control', async () => {
    arrange(application({ documents: { OWNER_ID: 'admin-user/application-1/owner_id.jpg' } }),
      'https://project.supabase.co/storage/v1/object/sign/qris-applications/admin-user/application-1/owner_id.jpg?token=short');
    await selectApplication();

    expect(await screen.findByRole('link', { name: 'Lihat dokumen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unduh' })).toBeInTheDocument();
  });

  it('does not allow approval while any required merchant document is missing', async () => {
    arrange(application({ status: 'SUBMITTED', documents: { OWNER_ID: 'admin-user/application-1/owner_id.jpg' } }));
    await selectApplication();

    expect(screen.getByText(/Setujui dinonaktifkan/)).toHaveTextContent('Foto Selfie Pemilik');
    expect(screen.getByText(/Setujui dinonaktifkan/)).toHaveTextContent('Foto Lokasi Usaha');
    expect(screen.getByText(/Setujui dinonaktifkan/)).toHaveTextContent('Foto Produk');
    expect(screen.getByRole('button', { name: 'Setujui' })).toBeDisabled();
  });

  it('shows the business criteria code on application details', async () => {
    arrange(application({ business_criteria_code: 'UBE' }));
    await selectApplication();

    expect(screen.getAllByText('UBE').length).toBeGreaterThan(0);
  });

  it('submits gateway issuance details and GDC mapping through the admin RPC', async () => {
    arrange(application());
    await selectApplication();

    fireEvent.change(screen.getByLabelText('Nomor referensi QRIS'), { target: { value: 'QRIS-REF-001' } });
    fireEvent.change(screen.getByLabelText('GDC Merchant ID'), { target: { value: 'MID-001' } });
    fireEvent.change(screen.getByLabelText('Nomor akun/e-wallet (GDC Account Number)'), { target: { value: '000123456789' } });
    await clickAndFlush(screen.getByRole('button', { name: 'Pilih QRIS uji' }));
    await clickAndFlush(screen.getByRole('button', { name: 'Simpan Data Gateway — Menunggu Aktivasi' }));

    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_issue_qris_mpm', {
      p_application_id: 'application-1',
      p_qris_reference: 'QRIS-REF-001',
      p_qris_asset_key: 'qris/merchant-1.png',
      p_gdc_merchant_id: 'MID-001',
      p_gdc_account_number: '000123456789',
      p_nmid: null,
    }));
  });

  it('activates issued QRIS through the explicit admin activation RPC', async () => {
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
    await clickAndFlush(await screen.findByRole('button', { name: 'Aktifkan QRIS MPM Dinamis' }));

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
    fireEvent.change(await screen.findByLabelText('GDC Merchant ID'), { target: { value: 'MID-NEW' } });

    expect(screen.getByRole('button', { name: 'Aktifkan QRIS MPM Dinamis' })).toBeDisabled();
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
    fireEvent.change(await screen.findByLabelText('GDC Merchant ID'), { target: { value: 'MID-NEW' } });
    fireEvent.change(screen.getByLabelText('Nomor akun/e-wallet (GDC Account Number)'), { target: { value: '000222' } });
    await clickAndFlush(screen.getByRole('button', { name: 'Simpan Identitas GDC' }));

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

  it('keeps dynamic MPM activation separate while QRIS awaits admin activation', async () => {
    arrange(application({ status: 'ISSUED_PENDING_ACTIVATION' }));
    await selectApplication();

    expect(screen.getByRole('button', { name: 'Aktifkan QRIS' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aktifkan QRIS MPM Dinamis' })).not.toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalledWith('admin_set_qris_mpm_enabled', expect.anything());
  });

  it('previews the hardcoded MomToast profile through the sandbox-only action', async () => {
    arrange(application());
    await clickAndFlush(await screen.findByRole('button', { name: 'Buat QR Uji MomToast · Rp1.000' }));

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('gdc-qris-mpm', {
      body: { action: 'admin_preview_hardcoded' },
      headers: { Authorization: 'Bearer admin-token' },
    }));
    expect(await screen.findByLabelText('QRIS dinamis sandbox MomToast (identitas hardcoded sandbox)')).toBeInTheDocument();
    expect(screen.getByText('QR UJI SANDBOX — JANGAN DIBAYAR')).toBeInTheDocument();
    expect(screen.getByText(/Referensi sandbox: sandbox-ref-1/)).toBeInTheDocument();
  });
});
