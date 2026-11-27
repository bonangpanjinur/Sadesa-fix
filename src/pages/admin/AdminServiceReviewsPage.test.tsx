import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import AdminServiceReviewsPage from './AdminServiceReviewsPage';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), toastError: vi.fn(), toastSuccess: vi.fn() }));

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock('@/components/auth/ProtectedRoute', () => ({ ProtectedRoute: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/BottomNav', () => ({ BottomNav: () => null }));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }));

const pendingReview = {
  id: 'review-1',
  request_id: 'request-123456789',
  requester_id: 'buyer-1',
  provider_id: 'provider-1',
  profile_id: 'profile-1',
  rating: 4,
  comment: 'Pekerjaan rapi dan selesai tepat waktu.',
  status: 'PENDING',
  moderation_note: null,
  created_at: '2026-11-26T00:00:00.000Z',
  reviewed_at: null,
  request: { title: 'Perbaikan atap' },
  provider: { provider_name: 'Tukang Budi' },
};

type QueryResponse = { data: unknown; error: unknown; count?: number };

function mockReviewQuery(response: QueryResponse) {
  const builder: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['select', 'order', 'eq']) builder[method] = vi.fn(() => builder);
  builder.range = vi.fn(async () => response);
  mocks.from.mockImplementation(() => builder);
}

function renderAdminPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/services/reviews']}>
        <AdminServiceReviewsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('admin service review moderation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('explains that the repository-only migration is not yet active when the table is absent', async () => {
    mockReviewQuery({ data: null, error: { code: 'PGRST205', message: "Could not find table 'public.service_reviews' in schema cache" }, count: null });
    renderAdminPage();
    expect(await screen.findByText('Fitur ulasan belum aktif')).toBeInTheDocument();
    expect(screen.getByText(/belum diterapkan ke database/i)).toBeInTheDocument();
  });

  it('requires a rejection reason and moderates a pending review through the admin RPC', async () => {
    mockReviewQuery({ data: [pendingReview], error: null, count: 1 });
    mocks.rpc.mockResolvedValue({ error: null });
    renderAdminPage();

    expect(await screen.findByText('Pekerjaan rapi dan selesai tepat waktu.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tolak/i }));
    const reason = screen.getByRole('textbox', { name: 'Catatan penolakan ulasan' });
    const confirm = screen.getByRole('button', { name: 'Konfirmasi penolakan' });
    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: 'Hapus data pribadi dari komentar.' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    expect(mocks.rpc).toHaveBeenCalledWith('service_admin_moderate_review', {
      p_review_id: 'review-1',
      p_decision: 'REJECTED',
      p_note: 'Hapus data pribadi dari komentar.',
    });
  });

  it('approves a pending review without bypassing the moderation RPC', async () => {
    mockReviewQuery({ data: [pendingReview], error: null, count: 1 });
    mocks.rpc.mockResolvedValue({ error: null });
    renderAdminPage();
    fireEvent.click(await screen.findByRole('button', { name: /setujui/i }));
    expect(mocks.rpc).toHaveBeenCalledWith('service_admin_moderate_review', {
      p_review_id: 'review-1',
      p_decision: 'APPROVED',
      p_note: null,
    });
  });
});
