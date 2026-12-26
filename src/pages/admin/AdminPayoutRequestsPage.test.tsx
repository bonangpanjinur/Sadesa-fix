import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import AdminPayoutRequestsPage from './AdminPayoutRequestsPage';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  invoke: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: mocks.from,
    rpc: mocks.rpc,
    functions: { invoke: mocks.invoke },
  },
}));
vi.mock('@/components/admin/AdminLayout', () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('sonner', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess, warning: mocks.toastWarning },
}));

function payoutRequest(status: 'PENDING' | 'APPROVED') {
  return {
    request_id: 'c939837d-82e8-40de-bd3f-5e65eb60ec82',
    entity_type: 'MERCHANT' as const,
    owner_id: 'merchant-1',
    owner_name: 'Merchant Uji',
    bank_name: '002',
    account_number: '••••1234',
    account_name: 'Merchant Uji',
    principal_amount_rupiah: 1000,
    fee_amount_rupiah: 0,
    transfer_amount_rupiah: 1000,
    status,
    created_at: '2026-12-23T02:00:00.000Z',
    transfer_reference: null,
  };
}

function arrange(status: 'PENDING' | 'APPROVED') {
  mocks.rpc.mockImplementation((procedure: string) => Promise.resolve(
    procedure === 'admin_list_unified_payout_requests'
      ? { data: [payoutRequest(status)], error: null }
      : { data: 'OK', error: null },
  ));
  mocks.from.mockImplementation(() => ({
    select: vi.fn(() => ({
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    })),
  }));
  render(<AdminPayoutRequestsPage />);
}

async function submitReason(action: 'approve' | 'start', reason: string) {
  const dialog = await screen.findByRole('dialog');
  const textarea = within(dialog).getByLabelText('Alasan perubahan status');
  fireEvent.change(textarea, { target: { value: reason } });
  const buttonName = action === 'approve' ? 'Catat alasan & setujui' : 'Catat alasan & mulai checker';
  const submit = within(dialog).getByRole('button', { name: buttonName });
  fireEvent.click(submit);
}

describe('AdminPayoutRequestsPage merchant transition reasons', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires a 5–300 character reason before merchant approval and sends it to the approval RPC', async () => {
    arrange('PENDING');
    fireEvent.click(await screen.findByRole('button', { name: 'Setujui' }));

    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Catat alasan & setujui' });
    expect(submit).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Alasan perubahan status'), { target: { value: 'ok' } });
    expect(submit).toBeDisabled();

    const reason = 'Saldo dan rekening merchant telah diverifikasi.';
    await submitReason('approve', reason);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_approve_unified_payout', {
      p_entity_type: 'MERCHANT',
      p_request_id: 'c939837d-82e8-40de-bd3f-5e65eb60ec82',
      p_note: reason,
    }));
  });

  it('requires a reason for the merchant checker transition and sends it to the start RPC', async () => {
    arrange('APPROVED');
    fireEvent.click(await screen.findByRole('button', { name: 'Mulai sebagai checker' }));

    const reason = 'Checker memeriksa kembali nominal dan data penerima.';
    await submitReason('start', reason);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_start_unified_payout', {
      p_entity_type: 'MERCHANT',
      p_request_id: 'c939837d-82e8-40de-bd3f-5e65eb60ec82',
      p_note: reason,
    }));
  });
});
