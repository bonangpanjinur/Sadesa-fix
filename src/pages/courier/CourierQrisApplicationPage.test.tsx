import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import CourierQrisApplicationPage from './CourierQrisApplicationPage';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), toastSuccess: vi.fn(), toastError: vi.fn(), navigate: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'courier-user' }, loading: false }) }));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => mocks.navigate };
});
vi.mock('@/components/courier/CourierLayout', () => ({ CourierLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

const eligibleCourier = {
  id: 'courier-1', status: 'ACTIVE', registration_status: 'APPROVED', date_of_birth: '1990-01-01',
  vehicle_type: 'motor', ktp_number: '1234', ktp_image_url: 'courier-1/ktp/a.jpg',
  photo_url: 'courier-1/photo/b.jpg', vehicle_image_url: 'courier-1/vehicle/c.jpg', address: 'Alamat lengkap',
};
function arrange(courier = eligibleCourier, application: Record<string, unknown> | null = null) {
  mocks.from.mockImplementation((table: string) => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({ maybeSingle: vi.fn().mockResolvedValue({
        data: table === 'couriers' ? courier : application,
        error: null,
      }) })),
    })),
  }));
  mocks.rpc.mockResolvedValue({ data: { status: 'PENDING' }, error: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><CourierQrisApplicationPage /></QueryClientProvider>);
}

describe('Courier QRIS application page', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => cleanup());

  it('shows the admin decision and permits resubmission only after rejection', async () => {
    arrange(eligibleCourier, { status: 'REJECTED', is_enabled: false, decision_note: 'Periksa kembali dokumen', requested_at: null, reviewed_at: null });
    expect(await screen.findByText(/Catatan admin:.*Periksa kembali dokumen/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kirim pengajuan QRIS' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Catatan tambahan (opsional)'), { target: { value: 'Dokumen telah diperbarui' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kirim pengajuan QRIS' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('submit_courier_qris_application', { p_application_note: 'Dokumen telah diperbarui' }));
  });

  it('prevents submission for couriers that are not yet approved and active', async () => {
    arrange({ ...eligibleCourier, registration_status: 'PENDING' });
    expect(await screen.findByText(/Pengajuan hanya dapat dikirim setelah akun kurir disetujui dan aktif/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kirim pengajuan QRIS' })).not.toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('does not show a duplicate submit action while an application is pending', async () => {
    arrange(eligibleCourier, { status: 'PENDING', is_enabled: false, decision_note: null, application_note: null, requested_at: '2026-11-29T00:00:00Z', reviewed_at: null });
    expect(await screen.findByText('Menunggu pemeriksaan admin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kirim pengajuan QRIS' })).not.toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
