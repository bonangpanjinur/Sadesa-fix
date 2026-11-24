import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileCog, FolderTree, Loader2, Pencil, Plus, RefreshCw, ShieldCheck, Tags, Wrench } from 'lucide-react';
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
type Category = { id: string; name: string; slug: string; description: string | null; icon: string; is_active: boolean; sort_order: number };
type Subcategory = { id: string; category_id: string; name: string; slug: string; is_active: boolean; sort_order: number };
type Requirement = { id: string; category_id: string | null; data_key: string; label: string; description: string | null; field_type: string; is_required: boolean; accepted_mime_types: string[]; max_file_size_mb: number; sort_order: number; is_active: boolean; validation_rules?: { options?: string[] } };
type Panel = 'categories' | 'requirements';
const emptyCategory = { kind: 'category' as 'category' | 'subcategory', name: '', slug: '', category_id: '', description: '', icon: 'Wrench', sort_order: '0', is_active: true };
const emptyRequirement = { category_id: '', data_key: '', label: '', description: '', field_type: 'text', is_required: false, accepted_mime_types: 'image/jpeg,image/png,application/pdf', select_options: '', max_file_size_mb: '10', sort_order: '0', is_active: true };

function slugify(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function isSubcategory(entity: Category | Subcategory): entity is Subcategory {
  return 'category_id' in entity;
}

function Content() {
  const [panel, setPanel] = useState<Panel>('categories');
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<'category' | 'requirement' | null>(null);
  const [editingCategory, setEditingCategory] = useState<Category | Subcategory | null>(null);
  const [editingRequirement, setEditingRequirement] = useState<Requirement | null>(null);
  const [categoryForm, setCategoryForm] = useState(emptyCategory);
  const [requirementForm, setRequirementForm] = useState(emptyRequirement);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [categoryResult, subcategoryResult, requirementResult] = await Promise.all([
      db.from('service_categories').select('id,name,slug,description,icon,is_active,sort_order').order('sort_order').order('name'),
      db.from('service_subcategories').select('id,category_id,name,slug,is_active,sort_order').order('sort_order').order('name'),
      db.from('service_provider_requirements').select('id,category_id,data_key,label,description,field_type,is_required,validation_rules,accepted_mime_types,max_file_size_mb,sort_order,is_active').order('sort_order').order('label'),
    ]);
    if (categoryResult.error || subcategoryResult.error || requirementResult.error) toast.error('Dashboard kategori jasa gagal dimuat.');
    setCategories((categoryResult.data || []) as Category[]);
    setSubcategories((subcategoryResult.data || []) as Subcategory[]);
    setRequirements((requirementResult.data || []) as Requirement[]);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const categoryMap = useMemo(() => new Map(categories.map((category) => [category.id, category])), [categories]);
  const activeCategories = categories.filter((category) => category.is_active).length;
  const activeRequirements = requirements.filter((requirement) => requirement.is_active).length;

  function openCategoryForm(entity?: Category | Subcategory, kind: 'category' | 'subcategory' = 'category') {
    setEditingCategory(entity || null);
    if (entity && isSubcategory(entity)) setCategoryForm({ kind: 'subcategory', name: entity.name, slug: entity.slug, category_id: entity.category_id, description: '', icon: 'Wrench', sort_order: String(entity.sort_order), is_active: entity.is_active });
    else if (entity) {
      const category = entity as Category;
      setCategoryForm({ kind: 'category', name: category.name, slug: category.slug, category_id: '', description: category.description || '', icon: category.icon, sort_order: String(category.sort_order), is_active: category.is_active });
    }
    else setCategoryForm({ ...emptyCategory, kind, category_id: kind === 'subcategory' ? categories[0]?.id || '' : '', sort_order: String(Math.max(0, ...(kind === 'category' ? categories : subcategories).map((item) => item.sort_order)) + 1) });
    setDialog('category');
  }

  function openRequirementForm(requirement?: Requirement) {
    setEditingRequirement(requirement || null);
    setRequirementForm(requirement ? { category_id: requirement.category_id || '', data_key: requirement.data_key, label: requirement.label, description: requirement.description || '', field_type: requirement.field_type, is_required: requirement.is_required, accepted_mime_types: requirement.accepted_mime_types.join(','), select_options: requirement.validation_rules?.options?.join('\n') || '', max_file_size_mb: String(requirement.max_file_size_mb), sort_order: String(requirement.sort_order), is_active: requirement.is_active } : { ...emptyRequirement, sort_order: String(Math.max(0, ...requirements.map((item) => item.sort_order)) + 1) });
    setDialog('requirement');
  }

  async function saveCategory() {
    const name = categoryForm.name.trim();
    const slug = slugify(categoryForm.slug || name);
    const commonPayload = { name, slug, sort_order: Math.max(0, Number(categoryForm.sort_order) || 0), is_active: categoryForm.is_active };
    if (!name || !slug || (categoryForm.kind === 'subcategory' && !categoryForm.category_id)) { toast.error('Nama, slug, dan kategori induk wajib diisi.'); return; }
    setSaving(true);
    let saveError: { message: string } | null = null;
    if (categoryForm.kind === 'category') {
      const payload = { ...commonPayload, description: categoryForm.description.trim() || null, icon: categoryForm.icon.trim() || 'Wrench' };
      const result = editingCategory
        ? await db.from('service_categories').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', editingCategory.id)
        : await db.from('service_categories').insert(payload);
      saveError = result.error;
    } else {
      const payload = { ...commonPayload, category_id: categoryForm.category_id };
      const result = editingCategory
        ? await db.from('service_subcategories').update(payload).eq('id', editingCategory.id)
        : await db.from('service_subcategories').insert(payload);
      saveError = result.error;
    }
    setSaving(false);
    if (saveError) { toast.error(saveError.message); return; }
    toast.success(editingCategory ? 'Perubahan kategori disimpan.' : 'Kategori jasa ditambahkan.');
    setDialog(null);
    await load();
  }

  async function saveRequirement() {
    const dataKey = requirementForm.data_key.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    const options = requirementForm.select_options.split('\n').map((value) => value.trim()).filter(Boolean);
    const payload = { category_id: requirementForm.category_id || null, data_key: dataKey, label: requirementForm.label.trim(), description: requirementForm.description.trim() || null, field_type: requirementForm.field_type, is_required: requirementForm.is_required, validation_rules: requirementForm.field_type === 'select' ? { options } : {}, accepted_mime_types: requirementForm.field_type === 'file' ? requirementForm.accepted_mime_types.split(',').map((value) => value.trim()).filter(Boolean) : [], max_file_size_mb: Math.max(1, Math.min(25, Number(requirementForm.max_file_size_mb) || 10)), sort_order: Math.max(0, Number(requirementForm.sort_order) || 0), is_active: requirementForm.is_active };
    if (!payload.data_key || !payload.label || (payload.field_type === 'select' && options.length < 1)) { toast.error(payload.field_type === 'select' ? 'Kode field, label, dan minimal satu opsi wajib diisi.' : 'Kode field dan label wajib diisi.'); return; }
    setSaving(true);
    const result = editingRequirement ? await db.from('service_provider_requirements').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', editingRequirement.id) : await db.from('service_provider_requirements').insert(payload);
    setSaving(false);
    if (result.error) { toast.error(result.error.message); return; }
    toast.success(editingRequirement ? 'Field diperbarui.' : 'Field dinamis ditambahkan.');
    setDialog(null);
    await load();
  }

  async function toggleCategory(entity: Category | Subcategory) {
    const table = 'category_id' in entity ? 'service_subcategories' : 'service_categories';
    const { error } = await db.from(table).update({ is_active: !entity.is_active }).eq('id', entity.id);
    if (error) toast.error(error.message); else await load();
  }
  async function toggleRequirement(requirement: Requirement) {
    const { error } = await db.from('service_provider_requirements').update({ is_active: !requirement.is_active, updated_at: new Date().toISOString() }).eq('id', requirement.id);
    if (error) toast.error(error.message); else await load();
  }

  return <AdminLayout title="Dashboard Katalog Jasa" subtitle="Kelola kategori, subkategori, dan persyaratan provider secara visual">
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Card><CardContent className="flex items-center gap-3 p-4"><span className="rounded-xl bg-primary/10 p-2.5 text-primary"><FolderTree className="h-5 w-5" /></span><div><p className="text-xs text-muted-foreground">Kategori aktif</p><p className="text-2xl font-bold">{loading ? '—' : activeCategories}</p></div></CardContent></Card><Card><CardContent className="flex items-center gap-3 p-4"><span className="rounded-xl bg-emerald-100 p-2.5 text-emerald-800"><Tags className="h-5 w-5" /></span><div><p className="text-xs text-muted-foreground">Subkategori</p><p className="text-2xl font-bold">{loading ? '—' : subcategories.length}</p></div></CardContent></Card><Card><CardContent className="flex items-center gap-3 p-4"><span className="rounded-xl bg-blue-100 p-2.5 text-blue-800"><FileCog className="h-5 w-5" /></span><div><p className="text-xs text-muted-foreground">Field aktif</p><p className="text-2xl font-bold">{loading ? '—' : activeRequirements}</p></div></CardContent></Card><Card><CardContent className="flex items-center gap-3 p-4"><span className="rounded-xl bg-amber-100 p-2.5 text-amber-800"><ShieldCheck className="h-5 w-5" /></span><div><p className="text-xs text-muted-foreground">Field wajib</p><p className="text-2xl font-bold">{loading ? '—' : requirements.filter((item) => item.is_active && item.is_required).length}</p></div></CardContent></Card></div>
      <Card className="border-primary/20 bg-gradient-to-r from-primary/5 via-card to-emerald-50/60"><CardContent className="flex flex-col justify-between gap-4 p-5 md:flex-row md:items-center"><div><p className="flex items-center gap-2 font-semibold"><Wrench className="h-4 w-4 text-primary" />Pusat konfigurasi layanan</p><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Atur katalog jasa tanpa mengubah kode. Field global berlaku untuk semua kategori, sedangkan field kategori hanya muncul ketika provider memilih keahlian yang sesuai.</p></div><Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" />Segarkan data</Button></CardContent></Card>
      <div className="flex flex-wrap gap-2 rounded-xl border bg-card p-2"><Button variant={panel === 'categories' ? 'default' : 'ghost'} onClick={() => setPanel('categories')}><FolderTree className="mr-2 h-4 w-4" />Kategori & subkategori</Button><Button variant={panel === 'requirements' ? 'default' : 'ghost'} onClick={() => setPanel('requirements')}><FileCog className="mr-2 h-4 w-4" />Field dinamis</Button></div>
      {panel === 'categories' ? <Card><CardHeader><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><CardTitle>Struktur kategori jasa</CardTitle><p className="mt-1 text-sm text-muted-foreground">Nonaktifkan tanpa menghapus histori provider dan transaksi.</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => openCategoryForm(undefined, 'subcategory')} disabled={!categories.length}><Plus className="mr-2 h-4 w-4" />Subkategori</Button><Button onClick={() => openCategoryForm()}><Plus className="mr-2 h-4 w-4" />Kategori</Button></div></div></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-4">Nama</th><th className="p-4">Slug</th><th className="p-4">Subkategori</th><th className="p-4">Status</th><th className="p-4 text-right">Aksi</th></tr></thead><tbody>{categories.map((category) => <tr key={category.id} className="border-b align-top last:border-0"><td className="p-4"><p className="font-semibold">{category.name}</p><p className="text-xs text-muted-foreground">{category.description || 'Tanpa deskripsi'}</p></td><td className="p-4"><code className="text-xs">{category.slug}</code></td><td className="p-4"><div className="flex max-w-sm flex-wrap gap-1.5">{subcategories.filter((item) => item.category_id === category.id).map((item) => <Badge key={item.id} variant={item.is_active ? 'outline' : 'secondary'} className="gap-1">{item.name}<button type="button" className="ml-1 text-muted-foreground hover:text-foreground" onClick={() => openCategoryForm(item)} aria-label={`Edit ${item.name}`}>×</button></Badge>)}<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => { setCategoryForm({ ...emptyCategory, kind: 'subcategory', category_id: category.id }); setEditingCategory(null); setDialog('category'); }}>+ tambah</Button></div></td><td className="p-4"><Badge variant={category.is_active ? 'default' : 'secondary'}>{category.is_active ? 'Aktif' : 'Nonaktif'}</Badge></td><td className="p-4 text-right"><div className="flex justify-end gap-1"><Button size="icon" variant="ghost" aria-label={`Edit ${category.name}`} onClick={() => openCategoryForm(category)}><Pencil className="h-4 w-4" /></Button><Button size="sm" variant="outline" onClick={() => void toggleCategory(category)}>{category.is_active ? 'Nonaktifkan' : 'Aktifkan'}</Button></div></td></tr>)}</tbody></table></div></CardContent></Card> : <Card><CardHeader><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><CardTitle>Field onboarding provider</CardTitle><p className="mt-1 text-sm text-muted-foreground">Field global berlaku untuk semua jasa; field kategori mengikuti pilihan keahlian provider.</p></div><Button onClick={() => openRequirementForm()}><Plus className="mr-2 h-4 w-4" />Tambah field</Button></div></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-4">Field</th><th className="p-4">Cakupan</th><th className="p-4">Tipe</th><th className="p-4">Aturan</th><th className="p-4 text-right">Aksi</th></tr></thead><tbody>{requirements.map((requirement) => <tr key={requirement.id} className="border-b last:border-0"><td className="p-4"><p className="font-semibold">{requirement.label}</p><p className="text-xs text-muted-foreground">{requirement.data_key}</p></td><td className="p-4">{requirement.category_id ? categoryMap.get(requirement.category_id)?.name || 'Kategori tidak ditemukan' : <Badge variant="secondary">Semua kategori</Badge>}</td><td className="p-4 uppercase text-xs">{requirement.field_type}</td><td className="p-4"><div className="flex flex-wrap gap-1.5"><Badge variant={requirement.is_required ? 'default' : 'outline'}>{requirement.is_required ? 'Wajib' : 'Opsional'}</Badge><Badge variant={requirement.is_active ? 'outline' : 'secondary'}>{requirement.is_active ? 'Aktif' : 'Nonaktif'}</Badge></div></td><td className="p-4 text-right"><div className="flex justify-end gap-1"><Button size="icon" variant="ghost" aria-label={`Edit ${requirement.label}`} onClick={() => openRequirementForm(requirement)}><Pencil className="h-4 w-4" /></Button><Button size="sm" variant="outline" onClick={() => void toggleRequirement(requirement)}>{requirement.is_active ? 'Nonaktifkan' : 'Aktifkan'}</Button></div></td></tr>)}</tbody></table></div></CardContent></Card>}
    </div>
    <Dialog open={dialog === 'category'} onOpenChange={(value) => !saving && setDialog(value ? 'category' : null)}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{editingCategory ? 'Edit' : 'Tambah'} {categoryForm.kind === 'category' ? 'kategori jasa' : 'subkategori jasa'}</DialogTitle><DialogDescription>Perubahan tampil pada form provider dan katalog setelah data dimuat ulang.</DialogDescription></DialogHeader><div className="space-y-4"><div className="space-y-2"><Label>Nama</Label><Input autoFocus value={categoryForm.name} onChange={(event) => setCategoryForm((current) => ({ ...current, name: event.target.value, slug: current.slug || slugify(event.target.value) }))} /></div><div className="space-y-2"><Label>Slug</Label><Input value={categoryForm.slug} onChange={(event) => setCategoryForm((current) => ({ ...current, slug: slugify(event.target.value) }))} /></div>{categoryForm.kind === 'subcategory' ? <div className="space-y-2"><Label>Kategori induk</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={categoryForm.category_id} onChange={(event) => setCategoryForm((current) => ({ ...current, category_id: event.target.value }))}>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div> : <><div className="space-y-2"><Label>Deskripsi</Label><Textarea value={categoryForm.description} onChange={(event) => setCategoryForm((current) => ({ ...current, description: event.target.value }))} /></div><div className="space-y-2"><Label>Nama ikon</Label><Input value={categoryForm.icon} onChange={(event) => setCategoryForm((current) => ({ ...current, icon: event.target.value }))} /></div></>}<div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Urutan</Label><Input type="number" min="0" value={categoryForm.sort_order} onChange={(event) => setCategoryForm((current) => ({ ...current, sort_order: event.target.value }))} /></div><div className="flex items-end justify-between rounded-lg border p-3"><Label>Aktif</Label><Switch checked={categoryForm.is_active} onCheckedChange={(checked) => setCategoryForm((current) => ({ ...current, is_active: checked }))} /></div></div></div><DialogFooter><Button variant="outline" onClick={() => setDialog(null)} disabled={saving}>Batal</Button><Button onClick={() => void saveCategory()} disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan'}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={dialog === 'requirement'} onOpenChange={(value) => !saving && setDialog(value ? 'requirement' : null)}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{editingRequirement ? 'Edit field dinamis' : 'Tambah field dinamis'}</DialogTitle><DialogDescription>Field aktif akan muncul otomatis pada onboarding provider yang relevan.</DialogDescription></DialogHeader><div className="space-y-4"><div className="space-y-2"><Label>Kode field</Label><Input placeholder="equipment_photo" value={requirementForm.data_key} onChange={(event) => setRequirementForm((current) => ({ ...current, data_key: event.target.value }))} /></div><div className="space-y-2"><Label>Label</Label><Input value={requirementForm.label} onChange={(event) => setRequirementForm((current) => ({ ...current, label: event.target.value }))} /></div><div className="space-y-2"><Label>Cakupan kategori</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={requirementForm.category_id} onChange={(event) => setRequirementForm((current) => ({ ...current, category_id: event.target.value }))}><option value="">Semua kategori</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Tipe</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={requirementForm.field_type} onChange={(event) => setRequirementForm((current) => ({ ...current, field_type: event.target.value }))}><option value="text">Teks</option><option value="textarea">Teks panjang</option><option value="number">Angka</option><option value="select">Pilihan</option><option value="file">Upload dokumen</option></select></div><div className="space-y-2"><Label>Urutan</Label><Input type="number" min="0" value={requirementForm.sort_order} onChange={(event) => setRequirementForm((current) => ({ ...current, sort_order: event.target.value }))} /></div></div><div className="space-y-2"><Label>Petunjuk</Label><Textarea value={requirementForm.description} onChange={(event) => setRequirementForm((current) => ({ ...current, description: event.target.value }))} /></div>{requirementForm.field_type === 'select' && <div className="space-y-2"><Label>Opsi pilihan</Label><Textarea value={requirementForm.select_options} onChange={(event) => setRequirementForm((current) => ({ ...current, select_options: event.target.value }))} placeholder={'Satu opsi per baris\nContoh: Baru\nBekas\nTidak tersedia'} /><p className="text-xs text-muted-foreground">Provider akan melihat dropdown ini. Gunakan satu opsi per baris.</p></div>}{requirementForm.field_type === 'file' && <><div className="space-y-2"><Label>Format file</Label><Input value={requirementForm.accepted_mime_types} onChange={(event) => setRequirementForm((current) => ({ ...current, accepted_mime_types: event.target.value }))} /></div><div className="space-y-2"><Label>Maksimum ukuran (MB)</Label><Input type="number" min="1" max="25" value={requirementForm.max_file_size_mb} onChange={(event) => setRequirementForm((current) => ({ ...current, max_file_size_mb: event.target.value }))} /></div></>}<div className="flex items-center justify-between rounded-lg border p-3"><div><Label>Wajib diisi</Label><p className="text-xs text-muted-foreground">Approval provider akan tertahan jika belum lengkap.</p></div><Switch checked={requirementForm.is_required} onCheckedChange={(checked) => setRequirementForm((current) => ({ ...current, is_required: checked }))} /></div><div className="flex items-center justify-between rounded-lg border p-3"><Label>Aktif</Label><Switch checked={requirementForm.is_active} onCheckedChange={(checked) => setRequirementForm((current) => ({ ...current, is_active: checked }))} /></div></div><DialogFooter><Button variant="outline" onClick={() => setDialog(null)} disabled={saving}>Batal</Button><Button onClick={() => void saveRequirement()} disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan field'}</Button></DialogFooter></DialogContent></Dialog>
  </AdminLayout>;
}

export default function AdminServiceCatalogDashboardPage() { return <ProtectedRoute allowedRoles={['admin']}><Content /></ProtectedRoute>; }
