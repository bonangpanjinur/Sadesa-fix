import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatPrice } from '@/lib/utils';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  channel: vi.fn(),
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
  supabase: { from: mocks.from, rpc: vi.fn(), channel: mocks.channel, removeChannel: mocks.removeChannel },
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
  });

  it('renders the persisted total but never exposes static QR, bank details or proof upload for a legacy order', async () => {
    render(<PaymentConfirmationPage />);

    await waitFor(() => expect(screen.getByText('Total Pembayaran')).toBeInTheDocument());
    expect(screen.getByText((content) => content.replace(/[\s\u00a0]/g, '') === formatPrice(125_000).replace(/[\s\u00a0]/g, ''))).toBeInTheDocument();
    expect(screen.getByText('QRIS Dinamis belum tersedia untuk pesanan ini')).toBeInTheDocument();
    expect(screen.queryByAltText('QRIS Payment')).not.toBeInTheDocument();
    expect(screen.queryByText('123456789')).not.toBeInTheDocument();
    expect(screen.queryByText('Bank Test')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Transfer Bank' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Upload Bukti Pembayaran' })).not.toBeInTheDocument();
  });

  it('stops automatic QRIS retries after a failure and permits a manual retry', async () => {
    mocks.searchParams = new URLSearchParams('provider=gdc-mpm');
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

    fireEvent.click(screen.getByRole('button', { name: 'Coba Lagi' }));
    await waitFor(() => expect(mocks.createGdcPayment).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText(/Scan kode QRIS di atas/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Unduh QRIS' })).toBeInTheDocument();
  });

  it('does not call the protected QRIS function without a logged-in buyer', async () => {
    mocks.user = null;
    mocks.searchParams = new URLSearchParams('provider=gdc-mpm');

    render(<PaymentConfirmationPage />);

    await waitFor(() => expect(screen.getByText('Sesi login tidak ditemukan. Silakan masuk kembali lalu coba lagi.')).toBeInTheDocument());
    expect(mocks.createGdcPayment).not.toHaveBeenCalled();
  });

  it('restores the existing dynamic QRIS when reopened from orders without a provider query', async () => {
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

    render(<PaymentConfirmationPage />);

    await waitFor(() => expect(mocks.createGdcPayment).toHaveBeenCalledWith('order-1'));
    await waitFor(() => expect(screen.getByText(/Scan kode QRIS di atas/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Unduh QRIS' })).toBeInTheDocument();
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

    await waitFor(() => expect(screen.getByText(/Scan kode QRIS di atas/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Cek Status Pembayaran' }));

    await waitFor(() => expect(screen.getByText('Pembayaran sedang diverifikasi')).toBeInTheDocument());
    expect(screen.getByText(/jangan melakukan pembayaran ulang/i)).toBeInTheDocument();
    expect(screen.getByText(/Terakhir diperiksa pada/)).toBeInTheDocument();
    expect(mocks.createGdcPayment).toHaveBeenCalledTimes(1);
    expect(mocks.queryGdcPayment).toHaveBeenCalledWith('order-1');
  });

  it('shows the expiry message and hides the QR when the dynamic QR deadline has passed', async () => {
    mocks.orderPaymentChannel = 'QRIS_MPM_GDC';
    mocks.orderConfirmationDeadline = '2026-01-01T00:00:00.000Z';
    mocks.createGdcPayment.mockResolvedValue({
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
    expect(screen.getByText(`Diterima pada ${new Date(mocks.orderPaymentPaidAt).toLocaleString('id-ID')}`)).toBeInTheDocument();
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
    expect(await screen.findByText(/Scan kode QRIS di atas/)).toBeInTheDocument();
  });
});
