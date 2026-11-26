import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileCog, Loader2, Pencil, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

const db = supabase as unknown as { from: typeof supabase.from };
type Category = { id: string; name: string; slug: string };
type Requirement = { id: string; category_id: string | null; data_key: string; label: string; description: string | null; field_type: string; is_required: boolean; accepted_mime_types: string[]; max_file_size_mb: number; sort_order: number; is_active: boolean };
const emptyForm = { category_id: '', data_key: '', label: '', description: '', field_type: 'text', is_required: false, accepted_mime_types: 'image/jpeg,image/png,application/pdf', max_file_size_mb: '10', sort_order: '0', is_active: true };

function Content() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Requirement | null>(null);
  const [form, setForm] = useState(emptyForm);

  const load = useCallback(async () => {
    setLoading(true);
    const [categoryResult, requirementResult] = await Promise.all([
      db.from('service_categories').select('id,name,slug').order('sort_order'),
      db.from('service_provider_requirements').select('id,category_id,data_key,label,description,field_type,is_required,accepted_mime_types,max_file_size_mb,sort_order,is_active').order('sort_order').order('label'),
    ]);
    if (categoryResult.error || requirementResult.error) toast.error('Konfigurasi persyaratan gagal dimuat.');
    setCategories((categoryResult.data || []) as Category[]);
    setRequirements((requirementResult.data || []) as Requirement[]);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const categoryMap = useMemo(() => new Map(categories.map((category) => [category.id, category.name])), [categories]);

  function openForm(requirement?: Requirement) {
    setEditing(requirement || null);
    setForm(requirement ? {
      category_id: requirement.category_id || '', data_key: requirement.data_key, label: requirement.label, description: requirement.description || '', field_type: requirement.field_type,
      is_required: requirement.is_required, accepted_mime_types: requirement.accepted_mime_types.join(','), max_file_size_mb: String(requirement.max_file_size_mb), sort_order: String(requirement.sort_order), is_active: requirement.is_active,
    } : { ...emptyForm, sort_order: String(Math.max(0, ...requirements.map((item) => item.sort_order)) + 1) });
    setOpen(true);
  }
  async function save() {
    const dataKey = form.data_key.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    const payload = { category_id: form.category_id || null, data_key: dataKey, label: form.label.trim(), description: form.description.trim() || null, field_type: form.field_type, is_required: form.is_required, accepted_mime_types: form.field_type === 'file' ? form.accepted_mime_types.split(',').map((value) => value.trim()).filter(Boolean) : [], max_file_size_mb: Math.max(1, Math.min(25, Number(form.max_file_size_mb) || 10)), sort_order: Math.max(0, Number(form.sort_order) || 0), is_active: form.is_active };
    if (!payload.data_key || !payload.label) { toast.error('Kode field dan label wajib diisi.'); return; }
    setSaving(true);
    const result = editing ? await db.from('service_provider_requirements').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', editing.id) : await db.from('service_provider_requirements').insert(payload);
    setSaving(false);
    if (result.error) { toast.error(result.error.message); return; }
    toast.success(editing ? 'Persyaratan diperbarui.' : 'Persyaratan ditambahkan.');
    setOpen(false);
    await load();
  }
  return <AdminLayout title="Persyaratan Provider" subtitle="Atur dokumen, field, dan aturan pendaftaran per kategori jasa">
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div className="flex items-start gap-3"><span className="rounded-xl bg-primary/10 p-2 text-primary"><ShieldCheck className="h-5 w-5" /></span><p className="max-w-2xl text-sm text-muted-foreground">Field global berlaku untuk semua jasa. Field berkategori hanya muncul ketika provider memilih keahlian pada kategori tersebut. Menonaktifkan field tidak menghapus data historis.</p></div><div className="flex gap-2"><Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" />Muat ulang</Button><Button onClick={() => openForm()}><Plus className="mr-2 h-4 w-4" />Tambah field</Button></div></div>
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><FileCog className="h-5 w-5" />Aturan onboarding dinamis</CardTitle></CardHeader><CardContent className="p-0">
        {loading ? <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin" /></div> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-4">Field</th><th className="p-4">Kategori</th><th className="p-4">Tipe</th><th className="p-4">Wajib</th><th className="p-4">Status</th><th className="p-4 text-right">Aksi</th></tr></thead><tbody>{requirements.map((requirement) => <tr key={requirement.id} className="border-b last:border-0"><td className="p-4"><p className="font-semibold">{requirement.label}</p><p className="text-xs text-muted-foreground">{requirement.data_key}</p></td><td className="p-4">{requirement.category_id ? categoryMap.get(requirement.category_id) || 'Kategori tidak ditemukan' : <Badge variant="secondary">Semua kategori</Badge>}</td><td className="p-4 uppercase">{requirement.field_type}</td><td className="p-4">{requirement.is_required ? <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100">Wajib</Badge> : <Badge variant="outline">Opsional</Badge>}</td><td className="p-4">{requirement.is_active ? 'Aktif' : 'Nonaktif'}</td><td className="p-4 text-right"><Button size="icon" variant="ghost" aria-label={`Edit ${requirement.label}`} onClick={() => openForm(requirement)}><Pencil className="h-4 w-4" /></Button></td></tr>)}</tbody></table></div>}
      </CardContent></Card>
    </div>
    <Dialog open={open} onOpenChange={(value) => !saving && setOpen(value)}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{editing ? 'Edit persyaratan' : 'Tambah persyaratan'}</DialogTitle><DialogDescription>Perubahan ini langsung menentukan field yang muncul pada pendaftaran provider berikutnya.</DialogDescription></DialogHeader><div className="space-y-4"><div className="space-y-2"><Label>Kode field</Label><Input placeholder="contoh: equipment_photo" value={form.data_key} onChange={(event) => setForm((previous) => ({ ...previous, data_key: event.target.value }))} /><p className="text-xs text-muted-foreground">Gunakan kode stabil tanpa spasi agar data lama tetap terbaca.</p></div><div className="space-y-2"><Label>Label</Label><Input value={form.label} onChange={(event) => setForm((previous) => ({ ...previous, label: event.target.value }))} /></div><div className="space-y-2"><Label>Kategori</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.category_id} onChange={(event) => setForm((previous) => ({ ...previous, category_id: event.target.value }))}><option value="">Semua kategori</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Tipe field</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.field_type} onChange={(event) => setForm((previous) => ({ ...previous, field_type: event.target.value }))}><option value="text">Teks</option><option value="textarea">Teks panjang</option><option value="number">Angka</option><option value="select">Pilihan</option><option value="file">Upload dokumen</option></select></div><div className="space-y-2"><Label>Urutan</Label><Input type="number" min="0" value={form.sort_order} onChange={(event) => setForm((previous) => ({ ...previous, sort_order: event.target.value }))} /></div></div><div className="space-y-2"><Label>Petunjuk</Label><Textarea value={form.description} onChange={(event) => setForm((previous) => ({ ...previous, description: event.target.value }))} /></div>{form.field_type === 'file' && <><div className="space-y-2"><Label>Format file (pisahkan koma)</Label><Input value={form.accepted_mime_types} onChange={(event) => setForm((previous) => ({ ...previous, accepted_mime_types: event.target.value }))} /></div><div className="space-y-2"><Label>Maksimum ukuran (MB)</Label><Input type="number" min="1" max="25" value={form.max_file_size_mb} onChange={(event) => setForm((previous) => ({ ...previous, max_file_size_mb: event.target.value }))} /></div></>}<div className="flex items-center justify-between rounded-lg border p-3"><div><Label>Wajib diisi</Label><p className="text-xs text-muted-foreground">Provider harus melengkapi sebelum dapat diverifikasi.</p></div><Switch checked={form.is_required} onCheckedChange={(checked) => setForm((previous) => ({ ...previous, is_required: checked }))} /></div><div className="flex items-center justify-between rounded-lg border p-3"><div><Label>Aktif</Label></div><Switch checked={form.is_active} onCheckedChange={(checked) => setForm((previous) => ({ ...previous, is_active: checked }))} /></div></div><DialogFooter><Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Batal</Button><Button onClick={() => void save()} disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan'}</Button></DialogFooter></DialogContent></Dialog>
  </AdminLayout>;
}
export default function AdminServiceRequirementsPage() { return <ProtectedRoute allowedRoles={['admin']}><Content /></ProtectedRoute>; }
