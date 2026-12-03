import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { CheckoutAddressData } from '@/components/checkout/CheckoutAddressForm';
import { setLocale } from '@/lib/i18n';

const mockCheckout = vi.hoisted(() => ({
  user: { id: 'buyer-1' } as { id: string } | null,
  items: [] as unknown[],
  stockRows: [] as unknown[],
  merchantRows: [] as unknown[],
  merchantIsOpen: true,
  transferEnabled: true,
  gdcProfileActive: true,
  xenditEnabled: true,
  quote: null as unknown,
  quoteError: null as string | null,
  checkoutError: null as string | null,
  rpc: vi.fn(),
  createPaymentInvoice: vi.fn(),
  createMpmPayment: vi.fn(),
  removeFromCart: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockCheckout.user }),
}));

vi.mock('@/contexts/CartContext', () => ({
  useCart: () => ({
    selectedItems: mockCheckout.items,
    removeFromCart: mockCheckout.removeFromCart,
  }),
}));

vi.mock('@/hooks/useGuestCheckoutEnabled', () => ({
  useGuestCheckoutEnabled: () => ({ enabled: true, loading: false }),
}));

vi.mock('@/hooks/use-toast', () => ({ toast: mockCheckout.toast }));

vi.mock('@/lib/paymentApi', () => ({
  isXenditEnabled: () => Promise.resolve(mockCheckout.xenditEnabled),
  createPaymentInvoice: (args: { orderId: string }) => mockCheckout.createPaymentInvoice(args),
}));

vi.mock('@/lib/gdcQrisApi', () => ({
  createGdcQrisPayment: vi.fn().mockResolvedValue({ attempt: { id: 'attempt-1' } }),
}));
vi.mock('@/lib/gdcQrisMpmApi', () => ({
  createOrGetGdcQrisMpm: (...args: unknown[]) => mockCheckout.createMpmPayment(...args),
}));

vi.mock('@/lib/merchantOperatingHours', () => ({
  getMerchantOperatingStatus: (isOpen: boolean) => ({
    isCurrentlyOpen: isOpen,
    isManuallyOpen: isOpen,
    openTime: '00:00',
    closeTime: '23:59',
    reason: isOpen ? 'Toko sedang buka' : 'Toko sedang tutup sementara',
  }),
  formatTime: (time: string | null) => time ?? '',
}));

vi.mock('@/lib/deliveryRestriction', () => ({
  getDeliveryRestriction: () => ({ requiresExpedition: false, reasons: [] }),
  MAX_LOCAL_DELIVERY_DISTANCE_KM: 15,
}));

vi.mock('@/components/ui/radio-group', async () => {
  const React = await import('react');
  const RadioContext = React.createContext({ value: '', onValueChange: (_value: string) => {} });
  return {
    RadioGroup: ({ value, onValueChange, children, className }: {
      value: string;
      onValueChange: (value: string) => void;
      children: ReactNode;
      className?: string;
    }) => (
      <RadioContext.Provider value={{ value, onValueChange }}>
        <div role="radiogroup" className={className}>{children}</div>
      </RadioContext.Provider>
    ),
    RadioGroupItem: ({ value, id, disabled }: { value: string; id?: string; disabled?: boolean }) => {
      const group = React.useContext(RadioContext);
      return (
        <input
          type="radio"
          role="radio"
          id={id}
          value={value}
          checked={group.value === value}
          disabled={disabled}
          onChange={() => group.onValueChange(value)}
        />
      );
    },
  };
});

vi.mock('@/components/checkout/CheckoutAddressForm', () => ({
  CheckoutAddressForm: ({ value, onChange }: {
    value: CheckoutAddressData;
    onChange: (value: CheckoutAddressData) => void;
  }) => (
    <div>
      <button type="button" onClick={() => onChange({
        ...value,
        address: {
          ...value.address,
          province: '32', provinceName: 'Jawa Barat', city: '3201', cityName: 'Bogor',
          district: '320101', districtName: 'Megamendung', village: '3201012001', villageName: 'Sukamaju',
        },
      })}>Pilih alamat desa uji</button>
      <label>
        Nama penerima
        <input
          aria-label="Nama penerima"
          value={value.name}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
        />
      </label>
      <label>
        Nomor telepon
        <input
          aria-label="Nomor telepon"
          value={value.phone}
          onChange={(event) => onChange({ ...value, phone: event.target.value })}
        />
      </label>
    </div>
  ),
}));

vi.mock('@/components/common/AddressSelector', () => ({
  createEmptyAddressData: () => ({
    province: '', provinceName: '', city: '', cityName: '', district: '', districtName: '',
    village: '', villageName: '', postalCode: '',
  }),
  formatFullAddress: () => 'Alamat pickup',
}));

vi.mock('@/integrations/supabase/client', () => ({
  SUPABASE_URL: 'https://example.supabase.co',
  supabase: {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => {
          if (table === 'merchants') {
            const merchantRows = mockCheckout.merchantRows as Array<Record<string, unknown>>;
            return {
              data: merchantRows[0]
                ? { ...merchantRows[0], payment_transfer_enabled: mockCheckout.transferEnabled }
                : null,
              error: null,
            };
          }
          return { data: null, error: null };
        },
        in: async () => {
          if (table === 'merchants') {
            const merchantRows = mockCheckout.merchantRows as Array<Record<string, unknown>>;
            return { data: merchantRows.map((merchant) => ({
              ...merchant,
              is_open: mockCheckout.merchantIsOpen && Boolean(merchant.is_open),
            })), error: null };
          }
          if (table === 'products') return { data: mockCheckout.stockRows, error: null };
          return { data: [], error: null };
        },
      };
      return query;
    },
    rpc: (functionName: string, args: unknown) => {
      return mockCheckout.rpc(functionName, args);
    },
  },
}));

import CheckoutPage from './CheckoutPage';

function CurrentLocation() {
  const location = useLocation();
  return <output data-testid="current-location">{location.pathname}{location.search}</output>;
}

function renderCheckout() {
  return render(
    <MemoryRouter initialEntries={['/checkout']}>
      <CurrentLocation />
      <Routes>
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/payment/:orderId" element={<div data-testid="payment-details-page">Rincian pembayaran</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function submitForm() {
  const form = document.getElementById('checkout-form');
  if (!form) throw new Error('Checkout form was not rendered');
  fireEvent.submit(form);
}

function cartItem(id = 'product-1', merchantId = 'merchant-1', price = 10_000) {
  return {
    product: {
      id,
      merchantId,
      merchantName: merchantId === 'merchant-1' ? 'Toko Demo' : 'Toko Lain',
      name: id === 'product-1' ? 'Produk Demo' : `Produk ${id}`,
      description: '',
      price,
      stock: 10,
      image: 'https://example.com/product.jpg',
      category: 'Makanan',
      isActive: true,
    },
    quantity: 1,
  };
}

async function preparePickupCheckout() {
  renderCheckout();
  fireEvent.change(screen.getByLabelText('Nama penerima'), { target: { value: 'Budi Santoso' } });
  fireEvent.change(screen.getByLabelText('Nomor telepon'), { target: { value: '081234567890' } });
  const pickup = document.getElementById('pickup');
  if (!pickup) throw new Error('Pickup option was not rendered');
  fireEvent.click(pickup);
  await waitFor(() => {
    expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'quote_marketplace_checkout')).toBe(true);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckout.user = { id: 'buyer-1' };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  setLocale('id');
  mockCheckout.items = [cartItem()];
  mockCheckout.stockRows = [{ id: 'product-1', name: 'Produk Demo', stock: 10 }];
  mockCheckout.merchantIsOpen = true;
  mockCheckout.gdcProfileActive = true;
  mockCheckout.merchantRows = [{
    id: 'merchant-1',
    name: 'Toko Demo',
    is_open: true,
    open_time: '00:00',
    close_time: '23:59',
    location_lat: null,
    location_lng: null,
    province: 'Jawa Timur',
    city: 'Kota Demo',
    district: 'Kecamatan Demo',
    payment_transfer_enabled: true,
    bank_name: 'Bank SaDesa',
    bank_account_number: '1234567890',
    bank_account_name: 'Toko Demo',
    qris_image_url: 'https://example.com/merchant-qris.png',
  }];
  mockCheckout.transferEnabled = true;
  mockCheckout.xenditEnabled = true;
  mockCheckout.quote = {
    subtotal: 10_000,
    shipping_cost: 0,
    voucher_discount: 0,
    total: 10_000,
    distance_km: 0,
    quoted_at: new Date().toISOString(),
  };
  mockCheckout.quoteError = null;
  mockCheckout.checkoutError = null;
  mockCheckout.rpc.mockImplementation(async (functionName: string) => {
    if (functionName === 'quote_marketplace_checkout') {
      return mockCheckout.quoteError
        ? { data: null, error: { message: mockCheckout.quoteError } }
        : { data: mockCheckout.quote, error: null };
    }
    if (functionName === 'merchant_has_active_gdc_qris') {
      return { data: mockCheckout.gdcProfileActive, error: null };
    }
    if (functionName === 'create_guest_marketplace_checkout') {
      return {
        data: {
          primary_order_id: 'order-1',
          order_ids: ['order-1'],
          guest_access_token: 'guest-secret-token',
          guest_token_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        },
        error: null,
      };
    }
    if (functionName === 'create_marketplace_checkout') {
      return mockCheckout.checkoutError
        ? { data: null, error: { message: mockCheckout.checkoutError } }
        : { data: { primary_order_id: 'order-1' }, error: null };
    }
    return { data: null, error: null };
  });
  mockCheckout.createPaymentInvoice.mockResolvedValue({ invoice_url: 'https://pay.example.test/invoice' });
  mockCheckout.createMpmPayment.mockResolvedValue({ order_id: 'order-1', status: 'PENDING', amount: 10_000, currency: 'IDR', qr_content: 'emv', reference_no: 'gdc-1', paid_at: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CheckoutPage scenario regressions', () => {
  it('checks GDC QRIS readiness through the protected merchant RPC', async () => {
    renderCheckout();

    await waitFor(() => expect(mockCheckout.rpc).toHaveBeenCalledWith(
      'merchant_has_active_gdc_qris',
      { p_merchant_id: 'merchant-1' },
    ));
  });

  it('hides manual transfer and does not display a legacy merchant QR before the order is created', async () => {
    mockCheckout.merchantRows = [{
      ...(mockCheckout.merchantRows[0] as Record<string, unknown>),
      qris_image_url: 'https://example.com/legacy-merchant-qris.png',
    }];
    await preparePickupCheckout();

    await waitFor(() => expect(screen.getAllByText('QRIS Dinamis GDC').length).toBeGreaterThan(0));
    expect(screen.queryByText('Transfer ke Bank SaDesa')).not.toBeInTheDocument();
    expect(screen.queryByText('QRIS Dinamis Universal')).not.toBeInTheDocument();
    expect(screen.queryByAltText('QRIS')).not.toBeInTheDocument();
  });

  it('blocks order creation when the merchant is closed, even after pickup and a valid server quote', async () => {
    mockCheckout.merchantIsOpen = false;
    renderCheckout();
    fireEvent.change(screen.getByLabelText('Nama penerima'), { target: { value: 'Budi Santoso' } });
    fireEvent.change(screen.getByLabelText('Nomor telepon'), { target: { value: '081234567890' } });
    expect(await screen.findByText('Beberapa toko sedang tutup')).toBeInTheDocument();

    const pickup = document.getElementById('pickup');
    if (!pickup) throw new Error('Pickup option was not rendered');
    fireEvent.click(pickup);
    await waitFor(() => {
      expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'quote_marketplace_checkout')).toBe(true);
    });
    submitForm();

    await waitFor(() => expect(mockCheckout.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Toko sedang tutup',
      variant: 'destructive',
    })));
    expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'create_marketplace_checkout')).toBe(false);
  });

  it('does not request a quote or enable submission for a cart spanning multiple merchants', async () => {
    mockCheckout.items = [cartItem(), cartItem('product-2', 'merchant-2')];
    mockCheckout.stockRows = [
      { id: 'product-1', name: 'Produk Demo', stock: 10 },
      { id: 'product-2', name: 'Produk product-2', stock: 10 },
    ];
    mockCheckout.merchantRows = [
      mockCheckout.merchantRows[0],
      {
        id: 'merchant-2',
        name: 'Toko Lain',
        is_open: true,
        open_time: '00:00',
        close_time: '23:59',
      },
    ];
    renderCheckout();

    const multiMerchantAlert = await screen.findByText('Checkout hanya dapat memproses satu toko per pesanan.');
    expect(multiMerchantAlert).toBeInTheDocument();
    const submitButton = document.querySelector('button[type="submit"]') as HTMLButtonElement | null;
    expect(submitButton?.disabled).toBe(true);
    expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'quote_marketplace_checkout')).toBe(false);
    expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'create_marketplace_checkout')).toBe(false);
  });

  it('displays the authoritative server quote when its price differs from the cart price', async () => {
    mockCheckout.quote = {
      subtotal: 8_500,
      shipping_cost: 0,
      voucher_discount: 0,
      total: 8_500,
      distance_km: 0,
      quoted_at: new Date().toISOString(),
    };
    await preparePickupCheckout();

    await waitFor(() => expect(screen.getAllByText(/8\.500/).length).toBeGreaterThan(0));
    expect(mockCheckout.rpc).toHaveBeenCalledWith('quote_marketplace_checkout', expect.objectContaining({
      p_delivery_type: 'PICKUP',
    }));
  });

  it('passes full region IDs to the quote resolver and labels a regional tariff fallback', async () => {
    mockCheckout.quote = {
      subtotal: 10_000,
      shipping_cost: 7_000,
      voucher_discount: 0,
      total: 17_000,
      distance_km: 2,
      quoted_at: new Date().toISOString(),
      shipping_contract: {
        contract: 'LOCAL_REGION_RATE_V1',
        fallback_used: true,
        scope_type: 'DISTRICT',
        scope_id: '320101',
        scope_name: 'Megamendung',
        distance_km: 2,
        base_fee: 4_000,
        per_km_fee: 1_000,
        zone_surcharge: 1_000,
        gross_shipping_cost: 7_000,
      },
    };
    await preparePickupCheckout();
    fireEvent.click(screen.getByRole('button', { name: 'Pilih alamat desa uji' }));

    await waitFor(() => expect(mockCheckout.rpc).toHaveBeenLastCalledWith('quote_marketplace_checkout', expect.objectContaining({
      p_delivery: expect.objectContaining({
        province_id: '32',
        city_id: '3201',
        district_id: '320101',
        village_id: '3201012001',
      }),
    })));
    expect(await screen.findByText('Tarif wilayah lebih spesifik belum tersedia. Menggunakan tarif DISTRICT Megamendung.')).toBeInTheDocument();
    expect(screen.getByText('Komponen jarak (2 km)')).toBeInTheDocument();
  });

  it('surfaces a server price-change rejection and keeps the cart after the quote becomes stale', async () => {
    mockCheckout.quote = {
      subtotal: 8_500,
      shipping_cost: 0,
      voucher_discount: 0,
      total: 8_500,
      distance_km: 0,
      quoted_at: new Date().toISOString(),
    };
    await preparePickupCheckout();
    await waitFor(() => expect(screen.getAllByText(/8\.500/).length).toBeGreaterThan(0));
    mockCheckout.checkoutError = 'Harga produk berubah; perbarui quote sebelum checkout';

    submitForm();

    await waitFor(() => expect(mockCheckout.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Gagal membuat pesanan',
      description: 'Harga produk berubah; perbarui quote sebelum checkout',
      variant: 'destructive',
    })));
    expect(mockCheckout.removeFromCart).not.toHaveBeenCalled();
    expect(screen.queryByText('Pesanan Berhasil!')).not.toBeInTheDocument();
  });

  it('hides manual transfer and blocks checkout when GDC QRIS is unavailable', async () => {
    mockCheckout.xenditEnabled = false;
    mockCheckout.gdcProfileActive = false;
    await preparePickupCheckout();

    expect(screen.queryByText('Transfer ke Bank SaDesa')).not.toBeInTheDocument();
    expect(screen.queryByText('QRIS Dinamis Universal')).not.toBeInTheDocument();
    const submitButton = document.querySelector('button[type="submit"]') as HTMLButtonElement | null;
    expect(submitButton?.disabled).toBe(true);
    fireEvent.click(document.getElementById('online')!);
    submitForm();
    expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'create_marketplace_checkout')).toBe(false);
  });

  it('allows guest checkout through GDC QRIS without offering manual transfer', async () => {
    mockCheckout.user = null;
    await preparePickupCheckout();

    expect(screen.getAllByText('QRIS Dinamis GDC').length).toBeGreaterThan(0);
    expect(screen.queryByText('Transfer ke Bank SaDesa')).not.toBeInTheDocument();
    const submitButton = document.querySelector('button[type="submit"]') as HTMLButtonElement | null;
    expect(submitButton?.disabled).toBe(false);
    submitForm();
    await waitFor(() => expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'create_guest_marketplace_checkout')).toBe(true));
  });

  it('opens guest payment details and preserves guest access after QRIS generation fails', async () => {
    mockCheckout.user = null;
    mockCheckout.createMpmPayment.mockRejectedValueOnce(new Error('Unauthorized'));
    await preparePickupCheckout();

    submitForm();

    await screen.findByTestId('payment-details-page');
    expect(mockCheckout.createMpmPayment).toHaveBeenNthCalledWith(1, 'order-1', 'guest-secret-token');
    expect(screen.getByTestId('current-location')).toHaveTextContent(
      '/payment/order-1?guest_token=guest-secret-token&provider=gdc-mpm',
    );
    expect(screen.queryByText('Pesanan Dibuat, Pembayaran Tertunda')).not.toBeInTheDocument();
  });

  it('opens signed-in payment details after QRIS generation fails', async () => {
    mockCheckout.createMpmPayment.mockRejectedValueOnce(new Error('Provider unavailable'));
    await preparePickupCheckout();

    submitForm();

    await screen.findByTestId('payment-details-page');
    expect(screen.getByTestId('current-location')).toHaveTextContent(
      '/payment/order-1?provider=gdc-mpm',
    );
    expect(mockCheckout.createMpmPayment).toHaveBeenCalledTimes(1);
  });

  it('creates a GDC QR order even when Xendit is disabled and does not offer manual transfer', async () => {
    mockCheckout.gdcProfileActive = true;
    mockCheckout.xenditEnabled = false;
    mockCheckout.merchantRows = [{ ...(mockCheckout.merchantRows[0] as Record<string, unknown>), qris_image_url: null, bank_name: null, bank_account_number: null, bank_account_name: null }];
    await preparePickupCheckout();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Transfer ke Bank SaDesa')).not.toBeInTheDocument();
    expect(screen.getAllByText('QRIS Dinamis GDC').length).toBeGreaterThan(0);
    expect(screen.getByText(/Scan QRIS setelah pesanan dibuat/)).toBeInTheDocument();
    const submitButton = document.querySelector('button[type="submit"]') as HTMLButtonElement | null;
    expect(submitButton?.disabled).toBe(false);

    submitForm();
    await waitFor(() => expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'create_marketplace_checkout')).toBe(true));
    expect(mockCheckout.rpc).toHaveBeenCalledWith('create_marketplace_checkout', expect.objectContaining({
      p_payment_method: 'TRANSFER',
      p_payment_channel: 'QRIS_MPM_GDC',
    }));
    expect(mockCheckout.createMpmPayment).toHaveBeenCalledWith('order-1', undefined);
  });

  it('routes checkout through GDC QRIS without a universal QRIS or invoice fallback', async () => {
    mockCheckout.gdcProfileActive = true;
    await preparePickupCheckout();
    submitForm();

    await waitFor(() => expect(mockCheckout.rpc).toHaveBeenCalledWith('create_marketplace_checkout', expect.objectContaining({
      p_payment_method: 'TRANSFER',
      p_payment_channel: 'QRIS_MPM_GDC',
    })));
    expect(mockCheckout.createPaymentInvoice).not.toHaveBeenCalled();
    expect(mockCheckout.rpc).toHaveBeenCalledWith('create_marketplace_checkout', expect.objectContaining({
      p_payment_method: 'TRANSFER',
      p_payment_channel: 'QRIS_MPM_GDC',
    }));
  });

  it('rejects checkout when current server stock is lower than the cart demand', async () => {
    mockCheckout.stockRows = [{ id: 'product-1', name: 'Produk Demo', stock: 0 }];
    await preparePickupCheckout();

    submitForm();

    await waitFor(() => expect(mockCheckout.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Stok tidak mencukupi',
      variant: 'destructive',
    })));
    expect(mockCheckout.rpc.mock.calls.some(([name]) => name === 'create_marketplace_checkout')).toBe(false);
    expect(mockCheckout.removeFromCart).not.toHaveBeenCalled();
  });
});
