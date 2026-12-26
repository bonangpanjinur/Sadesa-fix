import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProfileEditor } from './ProfileEditor';

vi.mock('@/components/common/AddressSelector', () => ({
  AddressSelector: () => null,
  formatFullAddress: () => '',
  createEmptyAddressData: () => ({
    province: '',
    provinceName: '',
    city: '',
    cityName: '',
    district: '',
    districtName: '',
    village: '',
    villageName: '',
    detail: '',
  }),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { storage: { from: vi.fn() }, from: vi.fn() },
}));
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

describe('ProfileEditor accessibility', () => {
  it('associates visible labels with profile inputs and names the avatar upload button', () => {
    render(
      <ProfileEditor
        userId="user-1"
        initialData={{ full_name: 'Ayu', phone: '081234567890', address: null }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Nama Lengkap')).toHaveValue('Ayu');
    const phoneInput = screen.getByLabelText(/No\. WhatsApp/);
    expect(phoneInput).toHaveValue('0812-3456-7890');
    expect(phoneInput).toBeRequired();
    expect(screen.getByText('*')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unggah foto profil' })).toBeInTheDocument();
  });

  it('menonaktifkan penyimpanan jika nomor WhatsApp kosong', () => {
    render(
      <ProfileEditor
        userId="user-1"
        initialData={{ full_name: 'Ayu', phone: null, address: null }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  it('mengambil nomor provider ketika data pendaftaran datang setelah editor dirender', async () => {
    const { rerender } = render(
      <ProfileEditor
        userId="user-1"
        initialData={{ full_name: 'Ayu', phone: null, address: null }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    rerender(
      <ProfileEditor
        userId="user-1"
        initialData={{ full_name: 'Ayu', phone: '081234567890', address: null }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await screen.findByDisplayValue('0812-3456-7890');
  });

  it('menampilkan field KTP untuk role bisnis', () => {
    render(
      <ProfileEditor
        userId="user-1"
        initialData={{ full_name: 'Ayu', phone: '081234567890', address: null }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        requireBusinessIdentity
      />,
    );

    expect(screen.getByLabelText(/Nomor KTP/)).toBeRequired();
  });

  it('tidak menampilkan atau mewajibkan KTP untuk buyer biasa', () => {
    render(
      <ProfileEditor
        userId="user-1"
        initialData={{ full_name: 'Ayu', phone: '081234567890', address: null }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText(/Nomor KTP/)).not.toBeInTheDocument();
  });
});
