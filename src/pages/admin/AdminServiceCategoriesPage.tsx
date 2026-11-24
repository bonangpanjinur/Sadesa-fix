import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, FolderTree, Loader2, Pencil, Plus, RefreshCw, Tags } from 'lucide-react';

type ServiceCategory = { id: string; name: string; slug: string; description: string | null; icon: string; is_active: boolean; sort_order: number };
type ServiceSubcategory = { id: string; category_id: string; name: string; slug: string; is_active: boolean; sort_order: number };
type Entity = (ServiceCategory & { kind: 'category' }) | (ServiceSubcategory & { kind: 'subcategory' });
const db = supabase as unknown as { from: typeof supabase.from };

function slugify(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function Content() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [categories, setCategories] = useState<ServiceCategory[]>([]);
  const [subcategories, setSubcategories] = useState<ServiceSubcategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Entity | null>(null);
  const [form, setForm] = useState({ kind: 'category' as 'category' | 'subcategory', name: '', slug: '', category_id: '', description: '', icon: 'Wrench', sort_order: '0', is_active: true });

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [categoryResult, subcategoryResult] = await Promise.all([
        db.from('service_categories').select('id,name,slug,description,icon,is_active,sort_order').order('sort_order', { ascending: true }).order('name', { ascending: true }),
        db.from('service_subcategories').select('id,category_id,name,slug,is_active,sort_order').order('sort_order', { ascending: true }).order('name', { ascending: true }),
      ]);
      if (categoryResult.error) throw categoryResult.error;
      if (subcategoryResult.error) throw subcategoryResult.error;
      setCategories((categoryResult.data || []) as ServiceCategory[]);
      setSubcategories((subcategoryResult.data || []) as ServiceSubcategory[]);
    } catch (error) {
      console.error('Error loading service taxonomy:', error);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const categoryMap = useMemo(() => new Map(categories.map((category) => [category.id, category])), [categories]);

  function openForm(entity?: Entity, kind: 'category' | 'subcategory' = 'category') {
    setEditing(entity || null);
    if (entity?.kind === 'category') setForm({ kind: 'category', name: entity.name, slug: entity.slug, category_id: '', description: entity.description || '', icon: entity.icon || 'Wrench', sort_order: String(entity.sort_order), is_active: entity.is_active });
    else if (entity?.kind === 'subcategory') setForm({ kind: 'subcategory', name: entity.name, slug: entity.slug, category_id: entity.category_id, description: '', icon: 'Wrench', sort_order: String(entity.sort_order), is_active: entity.is_active });
    else setForm({ kind, name: '', slug: '', category_id: categories[0]?.id || '', description: '', icon: 'Wrench', sort_order: String(kind === 'category' ? Math.max(0, ...categories.map((item) => item.sort_order)) + 1 : Math.max(0, ...subcategories.filter((item) => item.category_id === categories[0]?.id).map((item) => item.sort_order)) + 1), is_active: true });
    setDialogOpen(true);
  }

  async function save() {
    const name = form.name.trim();
    const slug = slugify(form.slug || name);
    const sortOrder = Number(form.sort_order);
    if (!name || !slug || !Number.isInteger(sortOrder) || sortOrder < 0 || (form.kind === 'subcategory' && !form.category_id)) {
      toast({ title: 'Periksa nama, slug, dan kategori induk.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      if (form.kind === 'category') {
        const payload = { name, slug, description: form.description.trim() || null, icon: form.icon.trim() || 'Wrench', sort_order: sortOrder, is_active: form.is_active };
        const result = editing
          ? await db.from('service_categories').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', editing.id)
          : await db.from('service_categories').insert(payload);
        if (result.error) throw result.error;
      } else {
        const payload = { name, slug, category_id: form.category_id, sort_order: sortOrder, is_active: form.is_active };
        const result = editing
          ? await db.from('service_subcategories').update(payload).eq('id', editing.id)
          : await db.from('service_subcategories').insert(payload);
        if (result.error) throw result.error;
      }
      toast({ title: editing ? 'Perubahan disimpan.' : 'Kategori jasa ditambahkan.' });
      setDialogOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['service-categories'] });
      await load();
    } catch (error) {
      console.error('Error saving service taxonomy:', error);
      toast({ title: 'Gagal menyimpan kategori jasa', description: error instanceof Error ? error.message : 'Periksa kembali data dan coba lagi.', variant: 'destructive' });
    } finally { setSaving(false); }
  }

  async function toggle(entity: Entity) {
    const table = entity.kind === 'category' ? 'service_categories' : 'service_subcategories';
    const { error } = await db.from(table).update({ is_active: !entity.is_active }).eq('id', entity.id);
    if (error) {
      console.error('Error changing service taxonomy status:', error);
      toast({ title: 'Gagal mengubah status', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: entity.is_active ? 'Dinonaktifkan tanpa menghapus data.' : 'Diaktifkan kembali.' });
      await queryClient.invalidateQueries({ queryKey: ['service-categories'] });
      if (entity.kind === 'category') setCategories((rows) => rows.map((row) => row.id === entity.id ? { ...row, is_active: !row.is_active } : row));
      else setSubcategories((rows) => rows.map((row) => row.id === entity.id ? { ...row, is_active: !row.is_active } : row));
    }
  }

  const rows: Entity[] = [...categories.map((item) => ({ ...item, kind: 'category' as const })), ...subcategories.map((item) => ({ ...item, kind: 'subcategory' as const }))];
  return <AdminLayout title="Kategori Jasa" subtitle="Kelola kategori dan subkategori layanan tanpa menghapus referensi historis">
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><p className="text-sm text-muted-foreground">Kategori nonaktif tetap tersimpan agar listing dan keahlian lama tidak kehilangan referensi.</p><div className="flex gap-2"><Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" />Muat ulang</Button><Button onClick={() => openForm(undefined, 'category')}><Plus className="mr-2 h-4 w-4" />Tambah kategori</Button><Button variant="secondary" onClick={() => openForm(undefined, 'subcategory')} disabled={!categories.length}><Plus className="mr-2 h-4 w-4" />Tambah subkategori</Button></div></div>
      <div className="grid gap-4 sm:grid-cols-3"><Card><CardContent className="flex items-center gap-3 p-5"><FolderTree className="h-5 w-5 text-primary"/><div><p className="text-xs text-muted-foreground">Kategori</p><p className="text-xl font-bold">{categories.length}</p></div></CardContent></Card><Card><CardContent className="flex items-center gap-3 p-5"><Tags className="h-5 w-5 text-primary"/><div><p className="text-xs text-muted-foreground">Subkategori</p><p className="text-xl font-bold">{subcategories.length}</p></div></CardContent></Card><Card><CardContent className="flex items-center gap-3 p-5"><AlertCircle className="h-5 w-5 text-muted-foreground"/><div><p className="text-xs text-muted-foreground">Nonaktif</p><p className="text-xl font-bold">{rows.filter((row) => !row.is_active).length}</p></div></CardContent></Card></div>
      <Card><CardHeader><CardTitle>Taksonomi jasa</CardTitle></CardHeader><CardContent className="p-0">
        {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin"/>Memuat kategori jasa…</div> : loadError ? <div className="py-12 text-center"><p className="font-medium">Kategori jasa gagal dimuat</p><p className="mt-1 text-sm text-muted-foreground">Periksa koneksi dan hak akses admin, lalu coba lagi.</p><Button className="mt-4" variant="outline" onClick={() => void load()}>Coba lagi</Button></div> : !rows.length ? <div className="py-14 text-center"><FolderTree className="mx-auto h-9 w-9 text-muted-foreground/50"/><p className="mt-3 font-medium">Belum ada kategori jasa</p><p className="mt-1 text-sm text-muted-foreground">Tambahkan kategori untuk mulai mengelompokkan layanan.</p></div> : <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Jenis</TableHead><TableHead>Nama</TableHead><TableHead>Induk</TableHead><TableHead>Slug</TableHead><TableHead>Urutan</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Aksi</TableHead></TableRow></TableHeader><TableBody>{categories.map((category) => <TableRow key={category.id}><TableCell><Badge variant="secondary">Kategori</Badge></TableCell><TableCell><div className="font-medium">{category.name}</div><div className="text-xs text-muted-foreground">{category.description}</div></TableCell><TableCell>—</TableCell><TableCell><code className="text-xs">{category.slug}</code></TableCell><TableCell>{category.sort_order}</TableCell><TableCell><div className="flex items-center gap-2"><Switch checked={category.is_active} onCheckedChange={() => void toggle({ ...category, kind: 'category' })}/><span className="text-xs">{category.is_active ? 'Aktif' : 'Nonaktif'}</span></div></TableCell><TableCell className="text-right"><Button size="icon" variant="ghost" aria-label={`Edit ${category.name}`} onClick={() => openForm({ ...category, kind: 'category' })}><Pencil className="h-4 w-4"/></Button></TableCell></TableRow>)}{subcategories.map((subcategory) => <TableRow key={subcategory.id} className="bg-muted/10"><TableCell><Badge variant="outline">Subkategori</Badge></TableCell><TableCell className="pl-6 font-medium">{subcategory.name}</TableCell><TableCell>{categoryMap.get(subcategory.category_id)?.name || 'Kategori tidak ditemukan'}</TableCell><TableCell><code className="text-xs">{subcategory.slug}</code></TableCell><TableCell>{subcategory.sort_order}</TableCell><TableCell><div className="flex items-center gap-2"><Switch checked={subcategory.is_active} onCheckedChange={() => void toggle({ ...subcategory, kind: 'subcategory' })}/><span className="text-xs">{subcategory.is_active ? 'Aktif' : 'Nonaktif'}</span></div></TableCell><TableCell className="text-right"><Button size="icon" variant="ghost" aria-label={`Edit ${subcategory.name}`} onClick={() => openForm({ ...subcategory, kind: 'subcategory' })}><Pencil className="h-4 w-4"/></Button></TableCell></TableRow>)}</TableBody></Table></div>}
      </CardContent></Card>
    </div>
    <Dialog open={dialogOpen} onOpenChange={(open) => !saving && setDialogOpen(open)}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>{editing ? 'Edit' : 'Tambah'} {form.kind === 'category' ? 'kategori jasa' : 'subkategori jasa'}</DialogTitle><DialogDescription>Slug dibuat dari nama secara otomatis dan dapat disunting. Data tidak dihapus saat dinonaktifkan.</DialogDescription></DialogHeader><div className="space-y-4 py-2"><div className="space-y-2"><Label htmlFor="service-tax-name">Nama</Label><Input id="service-tax-name" autoFocus value={form.name} onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value, slug: previous.slug || slugify(event.target.value) }))} /></div><div className="space-y-2"><Label htmlFor="service-tax-slug">Slug</Label><Input id="service-tax-slug" value={form.slug} disabled={editing?.kind === 'category' && editing.slug === 'sewa'} onChange={(event) => setForm((previous) => ({ ...previous, slug: slugify(event.target.value) }))}/>{editing?.kind === 'category' && editing.slug === 'sewa' && <p className="text-xs text-muted-foreground">Slug `sewa` dilindungi karena transaksi penyewaan belum tersedia.</p>}</div><div className="space-y-2"><Label htmlFor="service-tax-order">Urutan tampil</Label><Input id="service-tax-order" type="number" min="0" step="1" value={form.sort_order} onChange={(event) => setForm((previous) => ({ ...previous, sort_order: event.target.value }))}/></div>{form.kind === 'subcategory' ? <div className="space-y-2"><Label htmlFor="service-tax-parent">Kategori induk</Label><select id="service-tax-parent" value={form.category_id} onChange={(event) => setForm((previous) => ({ ...previous, category_id: event.target.value }))} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">Pilih kategori…</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}{!category.is_active ? ' (nonaktif)' : ''}</option>)}</select><p className="text-xs text-muted-foreground">Kategori nonaktif tetap tersedia untuk mempertahankan penempatan data historis.</p></div> : <><div className="space-y-2"><Label htmlFor="service-tax-description">Deskripsi</Label><Input id="service-tax-description" value={form.description} onChange={(event) => setForm((previous) => ({ ...previous, description: event.target.value }))}/></div><div className="space-y-2"><Label htmlFor="service-tax-icon">Ikon (nama ikon)</Label><Input id="service-tax-icon" value={form.icon} onChange={(event) => setForm((previous) => ({ ...previous, icon: event.target.value }))}/></div></>}<div className="flex items-center justify-between rounded-lg border p-3"><div><Label htmlFor="service-tax-active">Aktif</Label><p className="text-xs text-muted-foreground">Menonaktifkan tidak menghapus referensi layanan terdahulu.</p></div><Switch id="service-tax-active" checked={form.is_active} onCheckedChange={(checked) => setForm((previous) => ({ ...previous, is_active: checked }))}/></div></div><DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Batal</Button><Button onClick={() => void save()} disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{editing ? 'Simpan perubahan' : 'Tambah'}</Button></DialogFooter></DialogContent></Dialog>
  </AdminLayout>;
}

export default function AdminServiceCategoriesPage() { return <ProtectedRoute allowedRoles={['admin']}><Content /></ProtectedRoute>; }
