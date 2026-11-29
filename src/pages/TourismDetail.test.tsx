import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Tourism } from '@/types';

const mocks = vi.hoisted(() => ({
  fetchTourismById: vi.fn(),
  from: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ fetchTourismById: mocks.fetchTourismById }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from } }));

import TourismDetail from './TourismDetail';

const sampleTourism: Tourism = {
  id: '44756f09-b9d5-4e94-84f1-ef1a252ec26f',
  villageId: 'village-1',
  villageName: 'Raksasari',
  name: 'Situ Cilangla',
  description: '',
  image: 'https://example.com/situ-cilangla.jpg',
  locationLat: 0,
  locationLng: 0,
  address: 'Raksasari, Taraju, Kabupaten Tasikmalaya',
  googleMapsUrl: 'https://maps.app.goo.gl/example',
  waLink: '',
  sosmedLink: '',
  villageContactPhone: '085286453230',
  villageSocialMedia: {},
  facilities: ['Parkir', 'Toilet', 'Mushola', 'Warung'],
  isActive: true,
  viewCount: 0,
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="current-path">{location.pathname}</div>;
}

function renderTourismDetail(initialPath = `/tourism/${sampleTourism.id}`) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/tourism/:id" element={<TourismDetail />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe('TourismDetail', () => {
  beforeEach(() => {
    document.title = 'SaDesa';
    document.querySelectorAll('meta[name="description"], meta[name="robots"], meta[name="twitter:card"], meta[name="twitter:title"], meta[name="twitter:description"], meta[name="twitter:image"], meta[property^="og:"]').forEach((element) => element.remove());
    document.querySelector('link[rel="canonical"]')?.remove();
    mocks.fetchTourismById.mockReset();
    mocks.maybeSingle.mockReset();
    mocks.maybeSingle.mockResolvedValue({ data: { village_id: 'village-1' }, error: null });
    mocks.from.mockImplementation(() => {
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        maybeSingle: mocks.maybeSingle,
        then: vi.fn((onFulfilled: (value: { data: never[]; error: null }) => unknown) =>
          Promise.resolve(onFulfilled({ data: [], error: null }))),
      };
      return query;
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows an accessible loading state, then renders factual details and existing contact actions', async () => {
    let resolveDetail!: (value: Tourism | null) => void;
    mocks.fetchTourismById.mockReturnValue(new Promise<Tourism | null>((resolve) => {
      resolveDetail = resolve;
    }));

    renderTourismDetail();
    expect(screen.getByRole('status')).toHaveTextContent('Memuat detail wisata');

    await act(async () => {
      resolveDetail(sampleTourism);
    });

    expect(await screen.findByRole('heading', { name: 'Situ Cilangla' })).toBeInTheDocument();
    expect(screen.getByText('0 kunjungan')).toBeInTheDocument();
    expect(screen.getByText(/Cerita destinasi belum ditambahkan/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Raksasari/i })).toHaveAttribute('href', '/village/raksasari');
    expect(screen.getByRole('link', { name: /Buka Google Maps/i })).toHaveAttribute('href', 'https://maps.app.goo.gl/example');
    expect(screen.queryByTitle('Peta lokasi Situ Cilangla')).not.toBeInTheDocument();
    expect(screen.getByText(/Pratinjau peta akan muncul setelah titik koordinat destinasi tersedia/)).toBeInTheDocument();
    expect(screen.getByText('Parkir')).toBeInTheDocument();
    expect(screen.getByText('Mushola')).toBeInTheDocument();
    expect(screen.getByText(/Booking paket tersedia setelah admin desa mengonfirmasi/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'QRIS dinamis per booking' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Telepon pengelola/i })).toHaveLength(2);
    expect(screen.queryByText(/Perlu konfirmasi|Tanya pengelola/i)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('current-path')).toHaveTextContent('/tourism/situ-cilangla-44756f09-b9d5-4e94-84f1-ef1a252ec26f');
      expect(document.title).toBe('Situ Cilangla | Wisata Desa SaDesa');
      expect(document.querySelector('meta[name="description"]')).toHaveAttribute('content', expect.stringContaining('Jelajahi Situ Cilangla'));
      expect(document.querySelector('meta[property="og:url"]')).toHaveAttribute('content', 'https://www.sadesa.id/tourism/situ-cilangla-44756f09-b9d5-4e94-84f1-ef1a252ec26f');
      expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://www.sadesa.id/tourism/situ-cilangla-44756f09-b9d5-4e94-84f1-ef1a252ec26f');
    });
  });

  it('shows an OpenStreetMap preview for a destination with valid coordinates', async () => {
    mocks.fetchTourismById.mockResolvedValue({
      ...sampleTourism,
      locationLat: -7.33518409,
      locationLng: 108.22156814,
      googleMapsUrl: null,
    });

    renderTourismDetail();

    const map = await screen.findByTitle('Peta lokasi Situ Cilangla');
    expect(map).toHaveAttribute('src', expect.stringContaining('www.openstreetmap.org/export/embed.html'));
    expect(map).toHaveAttribute('src', expect.stringContaining('marker=-7.33518409%2C108.22156814'));
    expect(screen.getByRole('link', { name: /Buka Google Maps/i })).toHaveAttribute(
      'href',
      'https://www.google.com/maps/search/?api=1&query=-7.33518409,108.22156814',
    );
  });

  it('keeps an already canonical slug URL while looking up its trailing UUID', async () => {
    mocks.fetchTourismById.mockResolvedValue(sampleTourism);
    renderTourismDetail('/tourism/nama-slug-lama-44756f09-b9d5-4e94-84f1-ef1a252ec26f');

    await screen.findByRole('heading', { name: 'Situ Cilangla' });
    await waitFor(() => expect(screen.getByTestId('current-path')).toHaveTextContent('/tourism/situ-cilangla-44756f09-b9d5-4e94-84f1-ef1a252ec26f'));
    expect(mocks.fetchTourismById).toHaveBeenCalledWith(sampleTourism.id);
  });

  it('offers a clear route back to the tourism catalog when a destination is unavailable', async () => {
    mocks.fetchTourismById.mockResolvedValue(null);
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    const staleCanonical = document.createElement('link');
    staleCanonical.rel = 'canonical';
    staleCanonical.href = 'https://www.sadesa.id/tourism/old-destination';
    document.head.appendChild(staleCanonical);

    renderTourismDetail();

    expect(await screen.findByRole('heading', { name: 'Wisata tidak ditemukan' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kembali ke daftar wisata' })).toHaveAttribute('href', '/tourism');
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex,follow');
    expect(document.querySelector('link[rel="canonical"]')).not.toBeInTheDocument();
  });

  it('does not query Supabase when the route contains neither a UUID nor a slug with UUID', async () => {
    renderTourismDetail('/tourism/tidak-valid');

    expect(await screen.findByRole('heading', { name: 'Wisata tidak ditemukan' })).toBeInTheDocument();
    expect(mocks.fetchTourismById).not.toHaveBeenCalled();
  });
});
