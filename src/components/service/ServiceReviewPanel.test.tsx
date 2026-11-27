import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ServiceReviewPanel } from './ServiceReviewPanel';

const baseProps = {
  requestId: 'request-1',
  requestTitle: 'Perbaikan atap rumah',
  requestStatus: 'COMPLETED',
  review: null,
  featureAvailable: true,
  onSubmit: vi.fn(),
};

describe('ServiceReviewPanel', () => {
  it('only offers a review after the request reaches COMPLETED', () => {
    render(<ServiceReviewPanel {...baseProps} requestStatus="WAITING_CONFIRMATION" />);
    expect(screen.queryByRole('button', { name: 'Kirim ulasan' })).not.toBeInTheDocument();
  });

  it('keeps request history usable and explains when the repository migration is not active', () => {
    render(<ServiceReviewPanel {...baseProps} featureAvailable={false} />);
    expect(screen.getByRole('status')).toHaveTextContent('migration database belum diterapkan');
    expect(screen.queryByRole('button', { name: 'Kirim ulasan' })).not.toBeInTheDocument();
  });

  it('requires a 1–5 rating and submits an optional trimmed comment', () => {
    const onSubmit = vi.fn();
    render(<ServiceReviewPanel {...baseProps} onSubmit={onSubmit} />);
    const submit = screen.getByRole('button', { name: 'Kirim ulasan' });
    expect(submit).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '4 bintang' }));
    expect(submit).toBeEnabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Ulasan jasa, opsional' }), { target: { value: '  Pekerjaan rapi  ' } });
    fireEvent.click(submit);

    expect(onSubmit).toHaveBeenCalledWith('request-1', 4, 'Pekerjaan rapi');
  });

  it('shows the moderation result and prevents a second submission while pending or approved', () => {
    const { rerender } = render(<ServiceReviewPanel {...baseProps} review={{
      id: 'review-1', rating: 5, comment: null, status: 'PENDING', moderation_note: null,
    }} />);
    expect(screen.getByText('Menunggu moderasi')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kirim ulasan' })).not.toBeInTheDocument();

    rerender(<ServiceReviewPanel {...baseProps} review={{
      id: 'review-1', rating: 5, comment: null, status: 'APPROVED', moderation_note: null,
    }} />);
    expect(screen.getByText('Disetujui')).toBeInTheDocument();
    expect(screen.getByText(/sudah dihitung dalam rating provider/i)).toBeInTheDocument();
  });

  it('shows the rejection note and supports one revised resubmission', () => {
    const onSubmit = vi.fn();
    render(<ServiceReviewPanel {...baseProps} onSubmit={onSubmit} review={{
      id: 'review-1', rating: 2, comment: 'Kurang lengkap', status: 'REJECTED', moderation_note: 'Hindari menyertakan data pribadi.',
    }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Hindari menyertakan data pribadi.');
    const submit = screen.getByRole('button', { name: 'Kirim ulang ulasan' });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(onSubmit).toHaveBeenCalledWith('request-1', 2, 'Kurang lengkap');
  });
});
