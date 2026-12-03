import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ServiceProviderDetailPage from './ServiceProviderDetailPage';

const mocks = vi.hoisted(() => ({ from: vi.fn() }));

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/BottomNav', () => ({ BottomNav: () => null }));

const provider = {
  id: 'provider-1',
  provider_name: 'Tukang Budi',
  headline: 'Jasa perbaikan rumah',
  bio: 'Melayani perbaikan rumah.',
  village: 'Desa Makmur',
  min_price: 50000,
  rating: 0,
  review_count: 0,
  verification_status: 'VERIFIED',
};
const providerResponse = { data: provider, error: null };
const skillResponse = {
  data: [{
    subcategory_id: 'skill-1',
    service_subcategories: {
      name: 'Perbaikan atap',
      category_id: 'category-1',
      service_categories: { name: 'Jasa Pertukangan' },
    },
  }],
  error: null,
};
const offering = {
  id: 'offering-1',
  title: 'Perbaikan atap',
  description: 'Perbaikan atap rumah dan pemeriksaan kebocoran.',
  pricing_unit: 'PER_PROJECT',
  min_price: 250000,
  minimum_quantity: 1,
  service_area: 'Desa Makmur',
  service_subcategories: {
    name: 'Perbaikan rumah',
    is_active: true,
    service_categories: { name: 'Jasa Pertukangan', slug: 'pertukangan', is_active: true },
  },
};

type QueryResponse = { data: unknown; error: unknown };

function mockDirectoryQueries(
  profileResponses: QueryResponse[],
  skillResponses: QueryResponse[] = [skillResponse],
  offeringResponses: QueryResponse[] = [{ data: [], error: null }],
) {
  const profileQueue = [...profileResponses];
  const skillQueue = [...skillResponses];
  const offeringQueue = [...offeringResponses];
  const nextResponse = (queue: QueryResponse[], fallback: QueryResponse) => queue.shift() ?? fallback;

  mocks.from.mockImplementation((table: string) => {
    if (table === 'service_provider_directory') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => nextResponse(profileQueue, profileResponses[profileResponses.length - 1] ?? fallbackError)),
          })),
        })),
      };
    }
    if (table === 'service_skills') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(async () => nextResponse(skillQueue, skillResponses[skillResponses.length - 1] ?? fallbackError)),
        })),
      };
    }
    if (table === 'service_offerings') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                order: vi.fn(async () => nextResponse(offeringQueue, offeringResponses[offeringResponses.length - 1] ?? fallbackError)),
              })),
            })),
          })),
        })),
      };
    }
    throw new Error(`Unexpected table query: ${table}`);
  });
}

const fallbackError: QueryResponse = { data: null, error: new Error('Unexpected query retry') };

function renderProviderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/services/providers/provider-1']}>
        <Routes>
          <Route path="/services/providers/:profileId" element={<ServiceProviderDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('service provider profile detail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a verified public provider and its nested skills using only view columns', async () => {
    const requestedColumns: string[] = [];
    mocks.from.mockImplementation((table: string) => {
      if (table === 'service_provider_directory') {
        return {
          select: vi.fn((columns: string) => {
            requestedColumns.push(columns);
            return { eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => providerResponse) })) };
          }),
        };
      }
      if (table === 'service_skills') {
        return { select: vi.fn(() => ({ eq: vi.fn(async () => skillResponse) })) };
      }
      if (table === 'service_offerings') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({ order: vi.fn(async () => ({ data: [], error: null })) })),
              })),
            })),
          })),
        };
      }
      throw new Error(`Unexpected table query: ${table}`);
    });

    renderProviderPage();

    expect(await screen.findByRole('heading', { name: 'Tukang Budi' })).toBeInTheDocument();
    expect(screen.getByText('Terverifikasi')).toBeInTheDocument();
    expect(await screen.findByText('Jasa Pertukangan · Perbaikan atap')).toBeInTheDocument();
    expect(requestedColumns).toEqual(['id,provider_name,headline,bio,village,min_price,rating,review_count,verification_status']);
    expect(requestedColumns.join(',')).not.toContain('is_verified');
  });

  it('shows a use-service CTA and links the provider offering to its detail request flow', async () => {
    mockDirectoryQueries([providerResponse], [skillResponse], [{ data: [offering], error: null }]);

    renderProviderPage();

    expect(await screen.findByRole('link', { name: 'Pakai jasa' })).toHaveAttribute('href', '/services/offering-1');
    expect(await screen.findByRole('heading', { name: 'Jasa yang tersedia untuk dipesan' })).toBeInTheDocument();
    expect(screen.getByText('Perbaikan atap')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Lihat detail & pakai jasa' })).toHaveAttribute('href', '/services/offering-1');
  });

  it('does not offer a rental listing while rental checkout is unavailable', async () => {
    const rentalOffering = {
      ...offering,
      id: 'rental-offering',
      service_subcategories: {
        ...offering.service_subcategories,
        service_categories: { name: 'Penyewaan', slug: 'sewa', is_active: true },
      },
    };
    mockDirectoryQueries([providerResponse], [skillResponse], [{ data: [rentalOffering], error: null }]);

    renderProviderPage();

    expect(await screen.findByText('Provider ini belum memiliki layanan aktif dan terverifikasi yang dapat dipesan. Gunakan katalog untuk memilih layanan yang tersedia.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Pakai jasa' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Lihat detail & pakai jasa' })).not.toBeInTheDocument();
  });

  it('explains how to continue when a provider has skills but no bookable listing', async () => {
    mockDirectoryQueries([{ data: { ...provider, bio: null }, error: null }]);

    renderProviderPage();

    expect(await screen.findByText('Belum ada jasa yang bisa dipesan dari profil ini')).toBeInTheDocument();
    expect(screen.getAllByText('Belum tersedia', { selector: 'p' })).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Lihat jasa yang bisa dipesan' })).toHaveAttribute('href', '/services');
    expect(screen.getByText('Belum ada jasa untuk dipesan')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Jasa yang tersedia untuk dipesan' })).toBeInTheDocument();
    expect(screen.getByText('Keahlian provider — belum dapat dipesan')).toBeInTheDocument();
    expect(screen.getByText('Keahlian ini adalah informasi profil, bukan layanan aktif. Anda belum dapat mengajukan pesanan dari halaman ini.')).toBeInTheDocument();
    expect(screen.getByText('Provider belum menambahkan deskripsi layanan.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Lihat request saya' })).not.toBeInTheDocument();
    expect(screen.queryByText('Siap menerima request')).not.toBeInTheDocument();
  });

  it('renders an approved active provider without claiming it is verified', async () => {
    const activeButUnverified = { ...provider, verification_status: 'PENDING' };
    mockDirectoryQueries([{ data: activeButUnverified, error: null }], [skillResponse], [{ data: [offering], error: null }]);

    renderProviderPage();

    expect(await screen.findByRole('heading', { name: 'Tukang Budi' })).toBeInTheDocument();
    expect(await screen.findByText('Perbaikan atap')).toBeInTheDocument();
    expect(screen.getByText('Aktif')).toBeInTheDocument();
    expect(screen.queryByText('Terverifikasi')).not.toBeInTheDocument();
    expect(screen.queryByText('Provider tidak ditemukan')).not.toBeInTheDocument();
  });

  it('shows the approved aggregate rating and count supplied by the public directory', async () => {
    mockDirectoryQueries([{ data: { ...provider, rating: 4.5, review_count: 2 }, error: null }]);

    renderProviderPage();

    expect(await screen.findByText('4.5')).toBeInTheDocument();
    expect(screen.getByText('2 ulasan disetujui · dari transaksi selesai')).toBeInTheDocument();
  });

  it('shows not-found only when the public directory has no matching provider', async () => {
    mockDirectoryQueries([{ data: null, error: null }]);

    renderProviderPage();

    expect(await screen.findByRole('heading', { name: 'Provider tidak ditemukan' })).toBeInTheDocument();
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledWith('service_provider_directory');
  });

  it('shows a retriable load error instead of mislabeling a provider query failure as not-found', async () => {
    mockDirectoryQueries([
      { data: null, error: new Error('PostgREST HTTP 400') },
      providerResponse,
    ]);

    renderProviderPage();

    expect(await screen.findByRole('heading', { name: 'Profil provider gagal dimuat' })).toBeInTheDocument();
    expect(screen.queryByText('Provider tidak ditemukan')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(await screen.findByRole('heading', { name: 'Tukang Budi' })).toBeInTheDocument();
  });

  it('keeps the provider profile visible when only the skills request fails', async () => {
    mockDirectoryQueries(
      [providerResponse],
      [{ data: null, error: new Error('Skills query failed') }],
    );

    renderProviderPage();

    expect(await screen.findByRole('heading', { name: 'Tukang Budi' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Profil tampil, tetapi keahlian belum dapat dimuat.');
    expect(screen.queryByText('Provider tidak ditemukan')).not.toBeInTheDocument();
    expect(mocks.from).toHaveBeenCalledWith('service_skills');
  });
});
