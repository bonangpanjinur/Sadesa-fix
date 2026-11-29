import { supabase } from '@/integrations/supabase/client';

const safeFilename = (value: string) => value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'data';

export async function copyAdminApplicationValue(value: string): Promise<void> {
  if (!navigator.clipboard?.writeText) {
    throw new Error('Fitur salin tidak tersedia di browser ini.');
  }
  await navigator.clipboard.writeText(value);
}

export function downloadAdminApplicationSummary(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = safeFilename(filename.endsWith('.txt') ? filename : `${filename}.txt`);
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function downloadSignedUrlToFile(signedUrl: string, filename: string): Promise<void> {
  const parsedUrl = new URL(signedUrl);
  if (parsedUrl.protocol !== 'https:' || !parsedUrl.pathname.includes('/storage/v1/object/sign/')) {
    throw new Error('Tautan dokumen privat tidak valid.');
  }
  const response = await fetch(parsedUrl.toString());
  if (!response.ok) throw new Error('Dokumen gagal diunduh. Coba muat ulang dan ulangi.');

  const objectUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = safeFilename(filename);
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function downloadPrivateStorageDocument(
  bucket: string,
  objectPath: string,
  filename: string,
  allowedPrefix?: string,
): Promise<void> {
  const normalizedPath = objectPath.trim();
  if (!normalizedPath || normalizedPath.startsWith('http') || normalizedPath.startsWith('/') || normalizedPath.split('/').includes('..')) {
    throw new Error('Lokasi dokumen privat tidak valid.');
  }
  if (allowedPrefix && !normalizedPath.startsWith(allowedPrefix)) {
    throw new Error('Dokumen tidak cocok dengan pengajuan yang dipilih.');
  }

  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(normalizedPath, 60);
  if (error || !data?.signedUrl) throw error || new Error('Tautan unduh dokumen tidak tersedia.');
  await downloadSignedUrlToFile(data.signedUrl, filename);
}
