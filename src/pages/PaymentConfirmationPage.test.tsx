import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatPrice } from '@/lib/utils';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  channel: vi.fn(),
  rpc: vi.fn(),
  removeChannel: vi.fn(),
  navigate: vi.fn(),
  user: { id: 'buyer-1' },
  searchParams: new URLSearchParams(),
  orderPaymentChannel: null as string | null,
  orderConfirmationDeadline: null as string | null,
  orderPaymentStatus: 'PENDING_TRANSFER',
  orderPaymentPaidAt: null as string | null,
  createGdcPayment: vi.fn(),
  queryGdcPayment: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: mocks.from, rpc: mocks.rpc, channel: mocks.channel, removeChannel: mocks.removeChannel },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mocks.user, loading: false }),
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
    useParams: () => ({ orderId: 'order-1' }),
    useSearchParams: () => [mocks.searchParams],
  };
});

vi.mock('@/lib/gdcQrisMpmApi', () => ({
  createOrGetGdcQrisMpm: mocks.createGdcPayment,
  queryGdcQrisMpmStatus: mocks.queryGdcPayment,
}));

vi.mock('@/components/checkout/PaymentProofUpload', () => ({
  PaymentProofUpload: () => null,
}));

import PaymentConfirmationPage from './PaymentConfirmationPage';

describe('PaymentConfirmationPage authoritative order total', () => {
  beforeEach(() => {
    mocks.user = { id: 'buyer-1' };
    mocks.searchParams = new URLSearchParams();
    mocks.orderPaymentChannel = null;
    mocks.orderConfirmationDeadline = null;
    mocks.orderPaymentStatus = 'PENDING_TRANSFER';
    mocks.orderPaymentPaidAt = null;
    mocks.createGdcPayment.mockReset();
    mocks.queryGdcPayment.mockReset();
    const pendingGdcPayment = {
      order_id: 'order-1',
      status: 'PENDING' as const,
      amount: 125000,
      currency: 'IDR',
      qr_content: 'default-qris-payload',
      reference_no: 'gdc-1',
      paid_at: null,
    };
    mocks.createGdcPayment.mockResolvedValue(pendingGdcPayment);
    mocks.queryGdcPayment.mockResolvedValue(pendingGdcPayment);
    const realtimeChannel = { on: vi.fn(), subscribe: vi.fn() };
    realtimeChannel.on.mockReturnValue(realtimeChannel);
    mocks.channel.mockReturnValue(realtimeChannel);
    mocks.from.mockImplementation((table: string) => {
      const result = table === 'orders'
        ? {
            data: {
              id: 'order-1',
              total: 125_000,
              payment_method: 'TRANSFER',
              payment_status: mocks.orderPaymentStatus,
              payment_paid_at: mocks.orderPaymentPaidAt,
              payment_channel: mocks.orderPaymentChannel,
              merchant_id: 'merchant-1',
              created_at: '2026-10-13T00:00:00.000Z',
              confirmation_deadline: mocks.orderConfirmationDeadline,
              payment_destination_snapshot: {
                bank_name: 'Bank Test',
                bank_account_number: '123456789',
                bank_account_name: 'Pemilik Test',
                qris_image_url: 'https://example.com/merchant-qris.png',
              },
            },
            error: null,
          }
        : table === 'merchants'
          ? {
              data: {
                name: 'Merchant Test',
                bank_name: 'Bank Test',
                bank_account_number: '123456789',
                bank_account_name: 'Pemilik Test',
                qris_image_url: null,
              },
              error: null,
            }
          : { data: { value: {} }, error: null };
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        maybeSingle: vi.fn(async () => result),
      };
      return query;
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('fails closed for an unmarked legacy order instead of showing manual payment instructions', async () => {
    render(<PaymentConfirmationPage />);

    await waitFor(() => expect(screen.getByText('Total Pembayaran')).toBeInTheDocument());
    expect(screen.getByText((content) => content.replace(/[\s\u00a0]/g, '') === formatPrice(125_000).replace(/[\s\u00a0]/g, ''))).toBeInTheDocument();
    expect(screen.getByText('QRIS Dinamis belum tersedia untuk pesanan ini')).toBeInTheDocument();
    expect(screen.queryByAltText('QRIS Payment')).not.toBeInTheDocument();
    expect(screen.queryByText('123456789')).not.toBeInTheDocument();
    expect(screen.queryByText('Bank Test')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Transfer Bank' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Upload Bukti Pembayaran' })).not.toBeInTheDocument();
    expect(mocks.createGdcPayment).not.toHaveBeenCalled();
  });

  it('stops automatic QRIS retries after a failure and permits a manual retry', async () => {
    mocks.searchParams = new URLSearchParams('provider=gdc-mpm');
    mocks.queryGdcPayment.mockRejectedValueOnce(new Error('QRIS pembayaran belum dibuat.'));
    mocks.createGdcPayment
      .mockRejectedValueOnce(new Error('Sesi login tidak ditemukan. Silakan masuk kembali lalu coba lagi.'))
      .mockResolvedValueOnce({
        order_id: 'order-1',
        status: 'PENDING',
        amount: 125000,
        currency: 'IDR',
        qr_content: 'qris-payload',
        reference_no: 'gdc-1',
        paid_at: null,
      });

    render(<PaymentConfirmationPage />);

    await waitFor(() => expect(screen.getByText('Sesi login tidak ditemukan. Silakan masuk kembali lalu coba lagi.')).toBeInTheDocument());
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(mocks.createGdcPayment).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Coba buat QRIS lagi' }));
    await waitFor(() => expect(mocks.createGdcPayment).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText('QRIS MPM Dinamis')).toBeInTheDocument());
    expect(screen.getByText(/Pindai QR ini/)).toBeInTheDocument();
  });

  it('creates a payment for a guest only when the valid guest order token is present', async () => {
    mocks.user = null;
    const guestToken = 'a'.repeat(64);
    mocks.searchParams = new URLSearchParams(`provider=gdc-mpm&guest_token=${guestToken}`);
    mocks.queryGdcPayment.mockRejectedValueOnce(new Error('QRIS pembayaran belum dibuat.'));
    mocks.rpc.mockResolvedValue({
      data: { id: 'order-1', total: 125000, payment_method: 'TRANSFER', payment_status: 'PENDING_TRANSFER', merchant_id: 'merchant-1', created_at: '2026-10-13T00:00:00.000Z' },
      error: null,
    });

    render(<PaymentConfirmationPage />);

    await waitFor(() => expect(mocks.createGdcPayment).toHaveBeenCalledWith('order-1', guestToken));
    expect(mocks.rpc).toHaveBeenCalledWith('get_guest_order_payment_context', {
      p_order_id: 'order-1',
      p_guest_access_token: guestToken,
    });
  });

  it('keeps a successful QR response when the auth object changes during initialization', async () => {
    mocks.searchParams = new URLSearchParams('provider=gdc-mpm');
    mocks.queryGdcPayment.mockRejectedValueOnce(new Error('QRIS pembayaran belum dibuat.'));
    let resolvePayment!: (payment: {
      order_id: string;
      status: 'PENDING';
      amount: number;
      currency: 'IDR';
      qr_content: string;
      reference_no: string;
      paid_at: null;
    }) => void;
    mocks.createGdcPayment.mockReturnValueOnce(new Promise((resolve) => {
      resolvePayment = resolve;
    }));

    const { rerender } = render(<PaymentConfirmationPage />);
    await waitFor(() => expect(mocks.createGdcPayment).toHaveBeenCalledTimes(1));

    mocks.user = { id: 'buyer-1' };
    rerender(<PaymentConfirmationPage />);
    await act(async () => {
      resolvePayment({
        order_id: 'order-1',
        status: 'PENDING',
        amount: 125000,
        currency: 'IDR',
        qr_content: 'resolved-after-auth-refresh',
        reference_no: 'gdc-1',
        paid_at: null,
      });
    });

    expect(await screen.findByLabelText('QRIS dinamis pembayaran')).toBeInTheDocument();
    expect(screen.queryByText('Membuat QR pembayaran…')).not.toBeInTheDocument();
  });

  it('restores an existing dynamic QRIS from orders with a status query and never creates a second QR', async () => {
    mocks.orderPaymentChannel = 'QRIS_MPM_GDC';
    mocks.queryGdcPayment.mockResolvedValue({
      order_id: 'order-1',
      status: 'PENDING',
      amount: 125000,
      currency: 'IDR',
      qr_content: 'persisted-qris-payload',
      reference_no: 'gdc-1',
      paid_at: null,
    });

    render(<PaymentConfirmationPage />);

    await waitFor(() => expect(mocks.queryGdcPayment).toHaveBeenCalledWith('order-1', undefined));
    expect(mocks.createGdcPayment).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('QRIS MPM Dinamis')).toBeInTheDocument());
    expect(screen.getByText(/Pindai QR ini/)).toBeInTheDocument();
  });

  it('restores a QR after checkout from the provider payment URL without creating it again', async () => {
    mocks.searchParams = new URLSearchParams('provider=gdc-mpm');
    mocks.orderPaymentChannel = 'QRIS_MPM_GDC';
    mocks.queryGdcPayment.mockResolvedValue({
      order_id: 'order-1',
      status: 'PENDING',
      amount: 125000,
      currency: 'IDR',
      qr_content: 'checkout-persisted-qris',
      reference_no: 'gdc-1',
      paid_at: null,
    });

    render(<PaymentConfirmationPage />);

    expect(await screen.findByLabelText('QRIS dinamis pembayaran')).toBeInTheDocument();
    expect(mocks.queryGdcPayment).toHaveBeenCalledWith('order-1', undefined);
    expect(mocks.createGdcPayment).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the stored QR visible with a warning when status lookup temporarily fails', async () => {
    mocks.orderPaymentChannel = 'QRIS_MPM_GDC';
    mocks.queryGdcPayment.mockResolvedValue({
      order_id: 'order-1',
      status: 'PENDING',
      amount: 125000,
      currency: 'IDR',
      qr_content: 'persisted-qris-payload',
      reference_no: 'gdc-1',
      paid_at: null,
      status_check_warning: 'QR pembayaran tersedia, tetapi status GDC belum dapat diperiksa.',
    });

    render(<PaymentConfirmationPage />);

    expect(await screen.findByLabelText('QRIS dinamis pembayaran')).toBeInTheDocument();
    expect(await screen.findByText('QR pembayaran tersedia, tetapi status GDC belum dapat diperiksa.')).toBeInTheDocument();
    expect(mocks.createGdcPayment).not.toHaveBeenCalled();
  });

  it('keeps payment in verification when status query fails and retries status only', async () => {
    mocks.orderPaymentChannel = 'QRIS_MPM_GDC';
    mocks.createGdcPayment.mockResolvedValue({
      order_id: 'order-1',
      status: 'PENDING',
      amount: 125000,
      currency: 'IDR',
      qr_content: 'persisted-qris-payload',
      reference_no: 'gdc-1',
      paid_at: null,
    });
    mocks.queryGdcPayment.mockRejectedValue(new Error('Layanan GDC timeout'));

    render(<PaymentConfirmationPage />);

    await waitFor(() => expect(screen.getByText('QRIS MPM Dinamis')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Periksa pembayaran QRIS' }));

    await waitFor(() => expect(screen.getByText('Layanan GDC timeout')).toBeInTheDocument());
    expect(mocks.createGdcPayment).not.toHaveBeenCalled();
    expect(mocks.queryGdcPayment).toHaveBeenCalledTimes(2);
    expect(mocks.queryGdcPayment).toHaveBeenCalledWith('order-1', undefined);
  });

  it('clears a transient polling error after a later automatic status check succeeds', async () => {
    vi.useFakeTimers();
    mocks.searchParams = new URLSearchParams('provider=gdc-mpm');
    const payment = {
      order_id: 'order-1', status: 'PENDING', amount: 125000, currency: 'IDR',
      qr_content: 'persisted-qris-payload', reference_no: 'gdc-1', paid_at: null,
    };
    mocks.queryGdcPayment
      .mockResolvedValueOnce(payment)
      .mockRejectedValueOnce(new Error('Layanan GDC timeout'))
      .mockResolvedValue({
        order_id: 'order-1', status: 'PENDING', amount: 125000, currency: 'IDR',
        qr_content: 'persisted-qris-payload', reference_no: 'gdc-1', paid_at: null,
      });

    render(<PaymentConfirmationPage />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText('QRIS MPM Dinamis')).toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.getByText('Layanan GDC timeout')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.queryByText('Layanan GDC timeout')).not.toBeInTheDocument();
  });

  it('shows the expiry message and hides the QR when the dynamic QR deadline has passed', async () => {
    mocks.orderPaymentChannel = 'QRIS_MPM_GDC';
    mocks.orderConfirmationDeadline = '2026-01-01T00:00:00.000Z';
    mocks.queryGdcPayment.mockResolvedValue({
      order_id: 'order-1',
      status: 'EXPIRED',
      amount: 125000,
      currency: 'IDR',
      qr_content: null,
      reference_no: 'gdc-1',
      paid_at: null,
    });

    render(<PaymentConfirmationPage />);

    expect(await screen.findByText('Batas pembayaran telah berakhir')).toBeInTheDocument();
    expect(screen.queryByText(/Scan kode QRIS di atas/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unduh QRIS' })).not.toBeInTheDocument();
  });

  it('does not request a QR for a paid order and displays the server payment timestamp', async () => {
    mocks.orderPaymentChannel = 'QRIS_MPM_GDC';
    mocks.orderPaymentStatus = 'PAID';
    mocks.orderPaymentPaidAt = '2026-11-27T10:30:00.000Z';

    render(<PaymentConfirmationPage />);

    expect(await screen.findByText('Pembayaran sudah diterima')).toBeInTheDocument();
    expect(screen.getByText('Pembayaran sudah diterima')).toBeInTheDocument();
    expect(screen.queryByText(/Scan kode QRIS di atas/)).not.toBeInTheDocument();
    expect(mocks.createGdcPayment).not.toHaveBeenCalled();
  });

  it('shows the countdown on the payment page while the QR deadline is still active', async () => {
    mocks.orderPaymentChannel = 'QRIS_MPM_GDC';
    mocks.orderConfirmationDeadline = '2030-01-01T00:00:00.000Z';
    mocks.createGdcPayment.mockResolvedValue({
      order_id: 'order-1',
      status: 'PENDING',
      amount: 125000,
      currency: 'IDR',
      qr_content: 'persisted-qris-payload',
      reference_no: 'gdc-1',
      paid_at: null,
    });

    render(<PaymentConfirmationPage />);

    expect(await screen.findByText('Batas waktu pembayaran')).toBeInTheDocument();
    expect(await screen.findByText('QRIS MPM Dinamis')).toBeInTheDocument();
  });
});
