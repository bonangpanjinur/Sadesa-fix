import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { ServiceOperationsMetric, ServiceOperationsSnapshot } from '@/lib/serviceOperationsSnapshot';
import { AdminServiceOperationsContent } from './AdminServiceOperationsPage';

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: rpcMock } }));
vi.mock('@/components/admin/AdminLayout', () => ({
  AdminLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const metric = (overrides: Partial<ServiceOperationsMetric> = {}): ServiceOperationsMetric => ({
  count: 0,
  oldest_at: null,
  trend: null,
  severity: 'INFO',
  availability: 'AVAILABLE',
  owner_role: 'Operations',
  sla_hours: 24,
  ...overrides,
});

function makeSnapshot(generatedAt = new Date().toISOString()): ServiceOperationsSnapshot {
  return {
    generated_at: generatedAt,
    window: { from: '2026-11-24T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' },
    cards: {
      paid_review: metric({ trend: { current: 0, previous: 0, delta: 0 } }),
      refund_overdue: metric({ overdue_count: 0, unassigned_count: 0 }),
      webhook_failures: metric({ count: null, severity: 'WARNING', availability: 'NOT_INSTRUMENTED', source: 'Callback belum aktif.' }),
      webhook_duplicates: metric({ count: null, severity: 'WARNING', availability: 'NOT_INSTRUMENTED', source: 'Ledger callback belum tersedia.' }),
      approval_failures: metric({ pending_count: 0, pending_overdue_count: 0 }),
      orphan_growth: metric({ count: null, availability: 'CURRENT_COUNTS_ONLY', current_orphan_count: 3, missing_storage_count: 1, retention_candidates: 2, cleanup_failed_count: 0, cleanup_due_count: 0 }),
      payout_failed: metric({ processing_count: 0, processing_overdue_count: 0, unreconciled_count: 0 }),
      reconciliation_backlog: metric({ overdue_count: 0, unassigned_count: 0, max_retry_count: 0 }),
      security_denied_spike: metric({ count: null, severity: 'WARNING', availability: 'NOT_INSTRUMENTED', source: 'Event denied belum disimpan.' }),
    },
    alerts: [],
    capabilities: { auto_refund: false, provider_transfer: false },
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/services/operations']}>
        <AdminServiceOperationsContent />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AdminServiceOperationsPage', () => {
  beforeAll(() => {
    if (!Element.prototype.scrollIntoView) {
      Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    }
  });

  beforeEach(() => rpcMock.mockReset());

  it('renders all KPI cards and distinguishes zero from missing telemetry', async () => {
    rpcMock.mockResolvedValue({ data: makeSnapshot(), error: null });
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Integritas dokumen' })).toBeInTheDocument();
    expect(screen.getAllByText('Belum diinstrumentasi').length).toBeGreaterThan(1);
    expect(screen.getByText('Tren belum tersedia')).toBeInTheDocument();
    expect(screen.getByText('Orphan saat ini: 3')).toBeInTheDocument();
    expect(screen.getByText('Tidak ada alert aktif pada snapshot ini')).toBeInTheDocument();
    expect(screen.getByText('Snapshot terbaru tersedia')).toBeInTheDocument();
  });

  it('keeps range controls keyboard-focusable and links to existing operational queues', async () => {
    rpcMock.mockResolvedValue({ data: makeSnapshot(), error: null });
    renderPage();

    await screen.findByText('Snapshot terbaru tersedia');
    const range = await screen.findByRole('combobox', { name: 'Window snapshot operasi' });
    range.focus();
    expect(range).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Buka antrean pembayaran' })).toHaveAttribute('href', '/admin/services?tab=exceptions&status=ALL');
    expect(screen.getByRole('link', { name: 'Buka inventory dokumen' })).toHaveAttribute('href', '/admin/services?tab=documents');
    expect(screen.getByRole('link', { name: 'Buka semua payment exception' })).toHaveAttribute('href', '/admin/services?tab=exceptions&status=ALL');
  });

  it('shows a loading state while the RPC is unresolved', async () => {
    let resolveRpc: (value: { data: ServiceOperationsSnapshot; error: null }) => void = () => undefined;
    rpcMock.mockReturnValue(new Promise((resolve) => { resolveRpc = resolve; }));
    renderPage();
    expect(screen.getByText('Memuat snapshot operasi')).toBeInTheDocument();
    resolveRpc({ data: makeSnapshot(), error: null });
    expect(await screen.findByText('Snapshot terbaru tersedia')).toBeInTheDocument();
  });

  it('shows an error with a manual retry action and recovers on retry', async () => {
    rpcMock.mockRejectedValueOnce(new Error('snapshot temporarily unavailable'));
    rpcMock.mockResolvedValueOnce({ data: makeSnapshot(), error: null });
    renderPage();

    const retry = await screen.findByRole('button', { name: 'Coba lagi' });
    expect(screen.getByText('snapshot temporarily unavailable')).toBeInTheDocument();
    fireEvent.click(retry);
    expect(await screen.findByText('Snapshot terbaru tersedia')).toBeInTheDocument();
    expect(rpcMock).toHaveBeenCalledTimes(2);
  });

  it('marks snapshots older than the freshness threshold as stale', async () => {
    rpcMock.mockResolvedValue({ data: makeSnapshot(new Date(Date.now() - 10 * 60_000).toISOString()), error: null });
    renderPage();
    expect(await screen.findByText('Snapshot sudah stale')).toBeInTheDocument();
    expect(screen.getByText('Perlu disegarkan')).toBeInTheDocument();
  });

  it('fetches a new seven-day range when the window filter changes', async () => {
    rpcMock.mockResolvedValue({ data: makeSnapshot(), error: null });
    renderPage();
    await screen.findByText('Snapshot terbaru tersedia');
    fireEvent.click(screen.getByRole('combobox', { name: 'Window snapshot operasi' }));
    fireEvent.click(await screen.findByRole('option', { name: '7 hari' }));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(2));
    const [, args] = rpcMock.mock.calls[1] as [string, { p_from: string; p_to: string }];
    expect(Date.parse(args.p_to) - Date.parse(args.p_from)).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('refreshes manually and sends the selected window to the RPC', async () => {
    rpcMock.mockResolvedValue({ data: makeSnapshot(), error: null });
    renderPage();
    await screen.findByText('Snapshot terbaru tersedia');
    fireEvent.click(screen.getByRole('button', { name: 'Segarkan snapshot' }));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(2));
    expect(rpcMock).toHaveBeenLastCalledWith(
      'service_admin_get_operations_snapshot',
      expect.objectContaining({ p_from: expect.any(String), p_to: expect.any(String) }),
    );
  });

  it('records an acknowledgement only after RPC success and keeps the alert and queue link visible', async () => {
    const snapshot = makeSnapshot();
    snapshot.alerts = [{ key: 'reconciliation_backlog', severity: 'WARNING', count: 2, owner_role: 'Operations', sla_hours: 24 }];
    let acknowledged = false;
    rpcMock.mockImplementation(async (name: string) => {
      if (name === 'service_admin_get_operations_snapshot') return { data: snapshot, error: null };
      if (name === 'service_admin_get_operations_alert_acknowledgements') return { data: acknowledged ? [{ alert_key: 'reconciliation_backlog', acknowledged_at: new Date().toISOString(), acknowledged_by: 'admin-id' }] : [], error: null };
      if (name === 'service_admin_ack_operations_alert') { acknowledged = true; return { data: [{ alert_key: 'reconciliation_backlog' }], error: null }; }
      return { data: null, error: null };
    });
    renderPage();

    const acknowledge = await screen.findByRole('button', { name: 'Tandai diketahui' });
    await waitFor(() => expect(acknowledge).toBeEnabled());
    fireEvent.click(acknowledge);
    expect(await screen.findByRole('button', { name: 'Sudah diketahui' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Buka antrean' })).toHaveAttribute('href', '/admin/services?tab=exceptions&status=ALL');
    expect(screen.getByText(/Alert dan kasus tetap aktif/)).toBeInTheDocument();
    expect(rpcMock).toHaveBeenCalledWith('service_admin_ack_operations_alert', expect.objectContaining({ p_alert_key: 'reconciliation_backlog', p_bucket_start: expect.any(String) }));
  });

  it('leaves acknowledge enabled and does not claim success when the RPC fails', async () => {
    const snapshot = makeSnapshot();
    snapshot.alerts = [{ key: 'reconciliation_backlog', severity: 'WARNING', count: 2, owner_role: 'Operations' }];
    rpcMock.mockImplementation(async (name: string) => {
      if (name === 'service_admin_get_operations_snapshot') return { data: snapshot, error: null };
      if (name === 'service_admin_get_operations_alert_acknowledgements') return { data: [], error: null };
      if (name === 'service_admin_ack_operations_alert') return { data: null, error: new Error('denied') };
      return { data: null, error: null };
    });
    renderPage();

    const acknowledge = await screen.findByRole('button', { name: 'Tandai diketahui' });
    await waitFor(() => expect(acknowledge).toBeEnabled());
    fireEvent.click(acknowledge);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tandai diketahui' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Sudah diketahui' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Buka antrean' })).toHaveAttribute('href', '/admin/services?tab=exceptions&status=ALL');
  });
});
