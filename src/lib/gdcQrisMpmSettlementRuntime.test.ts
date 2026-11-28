import { describe, expect, it, vi } from 'vitest';
import {
  isLatePaymentSettlementRejection,
  reconcileMarketplacePayment,
  type MarketplacePayment,
  type MarketplaceSettlementPort,
  type ProviderQueryResult,
} from '../../supabase/functions/_shared/gdcMarketplaceSettlement';

const payment: MarketplacePayment = {
  id: 'payment-test-1',
  order_id: 'order-test-1',
  partner_reference_no: 'partner-ref-test',
  external_id: 'external-test',
  provider_external_id: 'provider-external-test',
  reference_no: 'gdc-ref-test',
  amount: 25000,
  status: 'PENDING',
  error_code: null,
};

const paid: ProviderQueryResult = {
  responseCode: '2005100',
  latestTransactionStatus: '00',
  paidTime: '2026-11-27T10:00:00.000Z',
  amount: { value: '25000.00', currency: 'IDR' },
};

function mockPort(overrides: Partial<MarketplaceSettlementPort> = {}) {
  const port: MarketplaceSettlementPort = {
    settle: vi.fn().mockResolvedValue({ error: null }),
    markForReview: vi.fn().mockResolvedValue(undefined),
    markFailed: vi.fn().mockResolvedValue(undefined),
    findSettledFinancialEvent: vi.fn().mockResolvedValue('event-test-1'),
    postMerchantCredit: vi.fn().mockResolvedValue(undefined),
    recordAudit: vi.fn().mockResolvedValue(undefined),
    now: () => '2026-11-27T10:01:00.000Z',
    ...overrides,
  };
  return port;
}

describe('GDC marketplace settlement runtime (fully mocked)', () => {
  it('recognizes only a locally expired payment rejected by the canonical deadline guard', () => {
    expect(isLatePaymentSettlementRejection({ status: 'EXPIRED', error_code: 'PAYMENT_DEADLINE_EXPIRED' }, { code: '22023' })).toBe(true);
    expect(isLatePaymentSettlementRejection({ status: 'PENDING', error_code: 'PAYMENT_DEADLINE_EXPIRED' }, { code: '22023' })).toBe(false);
    expect(isLatePaymentSettlementRejection({ status: 'EXPIRED', error_code: 'PAYMENT_DEADLINE_EXPIRED' }, { code: '40001' })).toBe(false);
    expect(isLatePaymentSettlementRejection({ status: 'EXPIRED', error_code: 'OTHER_REVIEW' }, { code: '22023' })).toBe(false);
  });

  it('settles a valid paid response through the canonical RPC, records audit, then posts the mock credit event', async () => {
    const port = mockPort();

    await expect(reconcileMarketplacePayment(payment, paid, port)).resolves.toBe('settled');
    expect(port.settle).toHaveBeenCalledWith({
      p_order_id: payment.order_id,
      p_partner_reference_no: payment.partner_reference_no,
      p_reference_no: payment.reference_no,
      p_external_id: payment.provider_external_id,
      p_currency: 'IDR',
      p_paid_amount: 25000,
      p_paid_at: paid.paidTime,
    });
    expect(port.recordAudit).toHaveBeenCalledWith(expect.objectContaining({
      orderId: payment.order_id,
      paymentId: payment.id,
      providerAmount: 25000,
      source: 'reconcile',
      result: 'SETTLED',
      settledAt: '2026-11-27T10:01:00.000Z',
    }));
    expect(port.findSettledFinancialEvent).toHaveBeenCalledWith(payment.id);
    expect(port.postMerchantCredit).toHaveBeenCalledWith('event-test-1');
    expect(port.markForReview).not.toHaveBeenCalled();
  });

  it('rejects amount or currency mismatch before calling settlement and flags only the mocked payment row', async () => {
    const port = mockPort();
    const mismatched = { ...paid, amount: { value: '24999.99', currency: 'IDR' } };

    await expect(reconcileMarketplacePayment(payment, mismatched, port)).rejects.toThrow('GDC amount mismatch');
    expect(port.markForReview).toHaveBeenCalledWith(payment, 'GDC_RECONCILIATION_MISMATCH_NEEDS_REVIEW');
    expect(port.settle).not.toHaveBeenCalled();
    expect(port.recordAudit).not.toHaveBeenCalled();
    expect(port.postMerchantCredit).not.toHaveBeenCalled();

    const wrongCurrencyPort = mockPort();
    await expect(reconcileMarketplacePayment(payment, { ...paid, amount: { value: '25000.00', currency: 'USD' } }, wrongCurrencyPort)).rejects.toThrow('GDC amount mismatch');
    expect(wrongCurrencyPort.settle).not.toHaveBeenCalled();
  });

  it('flags an expired order for manual review when the canonical RPC rejects settlement eligibility', async () => {
    const expiredPayment = { ...payment, status: 'EXPIRED', error_code: 'PAYMENT_DEADLINE_EXPIRED' };
    const port = mockPort({ settle: vi.fn().mockResolvedValue({ error: { code: '22023', message: 'not eligible' } }) });

    await expect(reconcileMarketplacePayment(expiredPayment, paid, port)).resolves.toBe('flagged');
    expect(port.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ result: 'FAILED', errorCode: 'SETTLEMENT_REJECTED' }));
    expect(port.markForReview).toHaveBeenCalledWith(expiredPayment, 'PAID_AFTER_EXPIRY_NEEDS_REVIEW');
    expect(port.postMerchantCredit).not.toHaveBeenCalled();
  });

  it('preserves a non-late settlement RPC error and does not post credit', async () => {
    const port = mockPort({ settle: vi.fn().mockResolvedValue({ error: { code: '40001', message: 'retry' } }) });

    await expect(reconcileMarketplacePayment(payment, paid, port)).rejects.toMatchObject({ code: '40001' });
    expect(port.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ result: 'FAILED', errorCode: 'SETTLEMENT_REJECTED' }));
    expect(port.markForReview).not.toHaveBeenCalled();
    expect(port.postMerchantCredit).not.toHaveBeenCalled();
  });

  it('marks provider-declined pending payments failed and leaves pending results untouched', async () => {
    const failedPort = mockPort();
    await expect(reconcileMarketplacePayment(payment, { latestTransactionStatus: '06' }, failedPort)).resolves.toBe('failed');
    expect(failedPort.markFailed).toHaveBeenCalledWith(payment);
    expect(failedPort.settle).not.toHaveBeenCalled();

    const pendingPort = mockPort();
    await expect(reconcileMarketplacePayment(payment, { latestTransactionStatus: '03' }, pendingPort)).resolves.toBe('pending');
    expect(pendingPort.markFailed).not.toHaveBeenCalled();
    expect(pendingPort.markForReview).not.toHaveBeenCalled();
    expect(pendingPort.settle).not.toHaveBeenCalled();
  });

  it('does not call merchant credit when the canonical settlement event is absent', async () => {
    const port = mockPort({ findSettledFinancialEvent: vi.fn().mockResolvedValue(null) });

    await expect(reconcileMarketplacePayment(payment, paid, port)).resolves.toBe('settled');
    expect(port.postMerchantCredit).not.toHaveBeenCalled();
  });
});
