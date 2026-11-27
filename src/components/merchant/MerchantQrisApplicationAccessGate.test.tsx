import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MerchantQrisApplicationAccessGate, isMerchantDashboardPath } from './MerchantQrisApplicationAccessGate';

const mocks = vi.hoisted(() => ({
  merchantMaybeSingle: vi.fn(),
  applicationMaybeSingle: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'merchant-user-1' }, roles: ['merchant'] }),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: mocks.from,
  },
}));

function createQuery(maybeSingle: ReturnType<typeof vi.fn>) {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'order', 'limit']) {
    query[method] = vi.fn(() => query);
  }
  query.maybeSingle = maybeSingle;
  return query;
}

function renderAt(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={queryClient}>
        <MerchantQrisApplicationAccessGate>
          <Routes>
            <Route path="/merchant" element={<div>Dashboard merchant</div>} />
            <Route path="/merchant/products" element={<div>Halaman produk</div>} />
            <Route path="/merchant/settings" element={<div>Halaman Pengaturan Toko</div>} />
            <Route path="*" element={<div>Halaman toko publik</div>} />
          </Routes>
        </MerchantQrisApplicationAccessGate>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('merchant QRIS application access gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockImplementation((table: string) => createQuery(
      table === 'merchants' ? mocks.merchantMaybeSingle : mocks.applicationMaybeSingle,
    ));
    mocks.merchantMaybeSingle.mockResolvedValue({ data: { id: 'merchant-1' }, error: null });
    mocks.applicationMaybeSingle.mockResolvedValue({ data: null, error: null });
  });

  it('blocks the dashboard before the QRIS application is submitted and opens store settings from the modal', async () => {
    renderAt('/merchant');

    expect(await screen.findByRole('dialog')).toHaveTextContent('Ajukan QRIS Dinamis untuk mengaktifkan toko');
    expect(screen.getByRole('dialog')).toHaveTextContent('Pengajuan QRIS Dinamis wajib dikirim');
    expect(screen.queryByText('Dashboard merchant')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Isi Pengajuan di Pengaturan Toko' }));

    expect(await screen.findByText('Halaman Pengaturan Toko')).toBeInTheDocument();
  });

  it('allows dashboard pages after an application has been submitted', async () => {
    mocks.applicationMaybeSingle.mockResolvedValue({ data: { status: 'SUBMITTED' }, error: null });

    renderAt('/merchant/products');

    expect(await screen.findByText('Halaman produk')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each(['NEEDS_CORRECTION', 'REJECTED'])('requires the merchant to complete a %s application from settings', async (status) => {
    mocks.applicationMaybeSingle.mockResolvedValue({ data: { status }, error: null });

    renderAt('/merchant/products');

    expect(await screen.findByRole('dialog')).toHaveTextContent('Ajukan QRIS Dinamis untuk mengaktifkan toko');
    expect(screen.queryByText('Halaman produk')).not.toBeInTheDocument();
  });

  it('does not treat a public merchant slug page as a dashboard route', async () => {
    renderAt('/merchant/toko-anyar');

    expect(await screen.findByText('Halaman toko publik')).toBeInTheDocument();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('recognizes merchant dashboard paths but excludes public slugs', () => {
    expect(isMerchantDashboardPath('/merchant')).toBe(true);
    expect(isMerchantDashboardPath('/merchant/pos/kasir')).toBe(true);
    expect(isMerchantDashboardPath('/merchant/settings')).toBe(true);
    expect(isMerchantDashboardPath('/merchant/toko-anyar')).toBe(false);
    expect(isMerchantDashboardPath('/merchant/toko-anyar/review')).toBe(false);
  });
});
