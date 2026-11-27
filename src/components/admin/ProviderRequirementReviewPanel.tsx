import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Download, ExternalLink, Eye, FileText } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { logAdminAction } from '@/lib/auditLog';
import { toast } from 'sonner';

type ProviderProfile = {
  id: string;
  service_skills?: { subcategory_id: string }[];
};
type Requirement = { id: string; category_id: string | null; label: string; field_type: string; is_required: boolean; accepted_mime_types: string[] | null; max_file_size_mb: number | null };
type Value = { requirement_id: string; text_value: string | null; json_value: unknown };
type FileRow = { requirement_id: string; storage_path: string; original_name: string; mime_type: string; size_bytes: number; created_at: string };
type Review = { requirement_id: string; status: 'PENDING' | 'APPROVED' | 'NEEDS_REVISION'; note: string | null; reviewed_by: string | null; reviewed_at: string | null };
type DocumentHistory = { requirement_id: string; previous_storage_path: string; replacement_storage_path: string; replaced_at: string; replaced_by: string | null };

function sizeLabel(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isInvalidDocument(requirement: Requirement, file: FileRow | undefined) {
  if (!file || requirement.field_type !== 'file') return false;
  const mimeInvalid = !file.mime_type || (Boolean(requirement.accepted_mime_types?.length) && !requirement.accepted_mime_types?.includes(file.mime_type));
  const sizeInvalid = file.size_bytes <= 0 || (requirement.max_file_size_mb !== null && file.size_bytes > requirement.max_file_size_mb * 1024 * 1024);
  return mimeInvalid || sizeInvalid;
}

type ReviewerMode = 'admin' | 'verifikator';

export function ProviderRequirementReviewPanel({ profile, reviewerMode = 'admin' }: { profile: ProviderProfile; reviewerMode?: ReviewerMode }) {
  const [preview, setPreview] = useState<{ url: string; file: FileRow } | null>(null);
  const [loadingPath, setLoadingPath] = useState<string | null>(null);
  const [savingReview, setSavingReview] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin-provider-requirement-review', profile.id],
    queryFn: async () => {
      const skillIds = (profile.service_skills || []).map((skill) => skill.subcategory_id);
      const [requirements, values, files, subcategories, reviews, history] = await Promise.all([
        supabase.from('service_provider_requirements').select('id,category_id,label,field_type,is_required,accepted_mime_types,max_file_size_mb').eq('is_active', true).order('sort_order').order('label'),
        supabase.from('service_provider_requirement_values').select('requirement_id,text_value,json_value').eq('profile_id', profile.id),
        supabase.from('service_provider_requirement_files').select('requirement_id,storage_path,original_name,mime_type,size_bytes,created_at').eq('profile_id', profile.id),
        skillIds.length ? supabase.from('service_subcategories').select('id,category_id').in('id', skillIds) : Promise.resolve({ data: [], error: null }),
        supabase.from('service_provider_requirement_reviews').select('requirement_id,status,note,reviewed_by,reviewed_at').eq('profile_id', profile.id),
        supabase.from('service_provider_document_history').select('requirement_id,previous_storage_path,replacement_storage_path,replaced_at,replaced_by').eq('profile_id', profile.id).order('replaced_at', { ascending: false }),
      ]);
      const error = requirements.error || values.error || files.error || subcategories.error || reviews.error || history.error;
      if (error) throw error;
      const categoryIds = new Set(((subcategories.data || []) as { category_id: string }[]).map((item) => item.category_id));
      return {
        requirements: ((requirements.data || []) as Requirement[]).filter((item) => !item.category_id || categoryIds.has(item.category_id)),
        values: (values.data || []) as Value[],
        files: (files.data || []) as FileRow[],
        reviews: (reviews.data || []) as Review[],
        history: (history.data || []) as DocumentHistory[],
      };
    },
    staleTime: 30_000,
  });

  async function openDocument(file: FileRow) {
    setLoadingPath(file.storage_path);
    let signedUrl: string | null = null;
    if (reviewerMode === 'verifikator') {
      signedUrl = await getVerifierDocumentUrl(file, 'PREVIEW');
    } else {
      const { data: signed } = await supabase.storage.from('service-provider-documents').createSignedUrl(file.storage_path, 300);
      signedUrl = signed?.signedUrl || null;
    }
    setLoadingPath(null);
    if (!signedUrl) return toast.error('Dokumen tidak dapat dibuka atau aksesnya gagal dicatat.');
    if (reviewerMode === 'admin') {
      void logAdminAction('PROVIDER_REQUIREMENT_DOCUMENT_PREVIEW', 'service_provider_requirement_file', file.requirement_id, null, {
        provider_profile_id: profile.id,
        requirement_id: file.requirement_id,
        file_type: file.mime_type,
      });
    }
    setPreview({ url: signedUrl, file });
  }

  async function getVerifierDocumentUrl(file: FileRow, action: 'PREVIEW' | 'DOWNLOAD' | 'OPEN_NEW_TAB'): Promise<string | null> {
    const { data, error } = await supabase.functions.invoke('service-provider-document-access', {
      body: { profileId: profile.id, requirementId: file.requirement_id, action },
    });
    if (error || !data?.signedUrl) return null;
    return data.signedUrl as string;
  }

  function logDocumentAction(file: FileRow, action: 'DOWNLOAD' | 'OPEN_NEW_TAB') {
    if (reviewerMode === 'verifikator') {
      const tab = window.open('about:blank', '_blank');
      if (!tab) return toast.error('Izinkan tab baru untuk membuka dokumen terverifikasi.');
      tab.opener = null;
      void getVerifierDocumentUrl(file, action).then((signedUrl) => {
        if (!signedUrl) {
          tab.close();
          toast.error('Aksi dokumen gagal atau tidak dapat dicatat.');
          return;
        }
        tab.location.replace(signedUrl);
      });
    } else {
      void logAdminAction(`PROVIDER_REQUIREMENT_DOCUMENT_${action}`, 'service_provider_requirement_file', file.requirement_id, null, {
        provider_profile_id: profile.id,
        requirement_id: file.requirement_id,
        file_type: file.mime_type,
      });
    }
  }

  async function setReview(requirementId: string, status: Review['status']) {
    const note = (notes[requirementId] || '').trim();
    if (status === 'NEEDS_REVISION' && note.length < 3) return toast.error('Isi alasan perbaikan minimal 3 karakter.');
    setSavingReview(requirementId);
    const reviewResult = reviewerMode === 'verifikator'
      ? await supabase.rpc('service_verifikator_review_provider_requirement' as never, {
        p_profile_id: profile.id,
        p_requirement_id: requirementId,
        p_status: status,
        p_note: note || null,
      } as never)
      : await supabase.from('service_provider_requirement_reviews').upsert({ profile_id: profile.id, requirement_id: requirementId, status, note: note || null, reviewed_by: (await supabase.auth.getUser()).data.user?.id || null, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'profile_id,requirement_id' });
    const { error } = reviewResult;
    setSavingReview(null);
    if (error) return toast.error(error.message || 'Status requirement gagal disimpan. Pastikan migration review sudah diterapkan.');
    toast.success(status === 'APPROVED' ? 'Requirement disetujui.' : status === 'NEEDS_REVISION' ? 'Permintaan perbaikan disimpan.' : 'Status dikembalikan ke pending.');
    await refetch();
  }

  if (isLoading) return <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Memuat status review per persyaratan...</div>;
  if (isError || !data) return <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900"><p>Panel requirement gagal dimuat. Pastikan migration status review sudah diterapkan.</p><Button className="mt-2" size="sm" variant="outline" onClick={() => void refetch()}>Coba lagi</Button></div>;

  const values = new Map(data.values.map((item) => [item.requirement_id, item]));
  const files = new Map(data.files.map((item) => [item.requirement_id, item]));
  const reviews = new Map(data.reviews.map((item) => [item.requirement_id, item]));
  const missing = data.requirements.filter((item) => item.is_required && (item.field_type === 'file' ? !files.has(item.id) : !String(values.get(item.id)?.text_value || values.get(item.id)?.json_value || '').trim()));
  const histories = new Map<string, DocumentHistory[]>();
  for (const row of data.history) histories.set(row.requirement_id, [...(histories.get(row.requirement_id) || []), row]);
  const invalid = data.requirements.filter((item) => isInvalidDocument(item, files.get(item.id)));
  const revisions = data.requirements.filter((item) => reviews.get(item.id)?.status === 'NEEDS_REVISION');

  return <div className="mt-3 rounded-2xl border border-blue-200 bg-blue-50/50 p-4"><div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start"><div><p className="flex items-center gap-2 font-semibold text-blue-950"><FileText className="h-4 w-4" />Review per persyaratan</p><p className="mt-1 text-xs text-blue-900/75">Provider akan melihat catatan per field dan dapat mengirim ulang hanya data yang perlu diperbaiki.</p></div><div className="flex flex-wrap gap-2"><Badge variant={missing.length ? 'warning' : 'default'}>{missing.length ? `${missing.length} wajib belum lengkap` : 'Data wajib lengkap'}</Badge>{revisions.length > 0 && <Badge variant="destructive">{revisions.length} perlu diperbaiki</Badge>}{invalid.length > 0 && <Badge variant="destructive">{invalid.length} file tidak valid</Badge>}</div></div><div className="mt-3 space-y-2">{data.requirements.map((requirement) => { const file = files.get(requirement.id); const value = values.get(requirement.id); const review = reviews.get(requirement.id); const isMissing = requirement.is_required && (requirement.field_type === 'file' ? !file : !String(value?.text_value || value?.json_value || '').trim()); const isInvalid = isInvalidDocument(requirement, file); const status = review?.status || 'PENDING'; return <div key={requirement.id} className="rounded-xl border border-blue-100 bg-white p-3"><div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{requirement.label}</p><Badge variant={isMissing || isInvalid || status === 'NEEDS_REVISION' ? 'destructive' : status === 'APPROVED' ? 'default' : 'secondary'}>{isMissing ? 'MISSING' : isInvalid ? 'INVALID' : status === 'APPROVED' ? 'APPROVED' : status === 'NEEDS_REVISION' ? 'NEEDS_REVISION' : requirement.is_required ? 'PENDING_REVIEW' : 'Opsional'}</Badge></div>{file ? <p className="mt-1 break-all text-xs text-muted-foreground">{file.original_name} · {file.mime_type} · {sizeLabel(file.size_bytes)} · {new Date(file.created_at).toLocaleString('id-ID')}</p> : value ? <p className="mt-1 break-words text-sm text-muted-foreground">Nilai: {String(value.text_value || value.json_value || '-')}</p> : <p className="mt-1 text-xs text-muted-foreground">Belum ada nilai atau dokumen.</p>}{review?.note && <p className="mt-2 rounded-lg bg-red-50 p-2 text-xs text-red-900"><b>Catatan reviewer:</b> {review.note}</p>}{review?.reviewed_at && <p className="mt-1 text-xs text-muted-foreground">Reviewer {review.reviewed_by || 'admin'} · {new Date(review.reviewed_at).toLocaleString('id-ID')}</p>}{(histories.get(requirement.id) || []).map((entry) => <p key={`${entry.previous_storage_path}:${entry.replaced_at}`} className="mt-1 break-all text-xs text-muted-foreground">Dokumen diganti {new Date(entry.replaced_at).toLocaleString('id-ID')} · {entry.replaced_by || 'provider'} · {entry.previous_storage_path}</p>)}</div><div className="flex flex-wrap gap-2 lg:justify-end">{file && <Button size="sm" variant="outline" className="gap-2" onClick={() => void openDocument(file)} disabled={loadingPath === file.storage_path}><Eye className="h-4 w-4" />{loadingPath === file.storage_path ? 'Menyiapkan...' : 'Preview'}</Button>}<Button size="sm" variant={status === 'APPROVED' ? 'default' : 'outline'} onClick={() => void setReview(requirement.id, 'APPROVED')} disabled={savingReview === requirement.id || isMissing || isInvalid} className="gap-1"><Check className="h-3.5 w-3.5" />Setujui</Button></div></div><div className="mt-3 flex flex-col gap-2 sm:flex-row"><Textarea value={notes[requirement.id] ?? review?.note ?? ''} onChange={(event) => setNotes((current) => ({ ...current, [requirement.id]: event.target.value }))} placeholder="Catatan jika perlu diperbaiki" maxLength={1000} rows={2} className="min-h-9 flex-1 text-xs" /><Button size="sm" variant="destructive" onClick={() => void setReview(requirement.id, 'NEEDS_REVISION')} disabled={savingReview === requirement.id || (notes[requirement.id] ?? review?.note ?? '').trim().length < 3}>Perlu diperbaiki</Button></div></div>; })}</div>{preview && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true"><div className="flex max-h-[95vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-background shadow-2xl"><div className="flex items-center justify-between gap-3 border-b p-4"><div className="min-w-0"><p className="truncate font-semibold">{preview.file.original_name}</p><p className="text-xs text-muted-foreground">{preview.file.mime_type} · signed URL berlaku 5 menit</p></div><div className="flex shrink-0 gap-2"><a href={preview.url} download={preview.file.original_name} onClick={(event) => { if (reviewerMode === 'verifikator') event.preventDefault(); logDocumentAction(preview.file, 'DOWNLOAD'); }} className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted"><Download className="h-4 w-4" />Unduh</a><a href={preview.url} target="_blank" rel="noreferrer" onClick={(event) => { if (reviewerMode === 'verifikator') event.preventDefault(); logDocumentAction(preview.file, 'OPEN_NEW_TAB'); }} className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted"><ExternalLink className="h-4 w-4" />Tab baru</a><Button variant="outline" size="sm" onClick={() => setPreview(null)}>Tutup</Button></div></div><div className="min-h-[320px] overflow-auto bg-muted/30 p-4">{preview.file.mime_type.startsWith('image/') ? <img src={preview.url} alt={preview.file.original_name} className="mx-auto max-h-[72vh] max-w-full rounded-lg object-contain" /> : preview.file.mime_type === 'application/pdf' ? <iframe src={preview.url} title={preview.file.original_name} className="h-[72vh] w-full rounded-lg border bg-white" /> : <div className="flex h-64 flex-col items-center justify-center gap-3 text-center"><FileText className="h-10 w-10 text-muted-foreground" /><p className="text-sm text-muted-foreground">Preview inline tidak tersedia.</p></div>}</div></div></div>}</div>;
}
