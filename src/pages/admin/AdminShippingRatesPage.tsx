import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminFilterBar, AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import { toast } from 'sonner';
import { Calculator, Check, ChevronRight, Clock3, FileCheck2, History, Loader2, MapPin, Plus, RefreshCw, Send, Truck, X } from 'lucide-react';

type RateStatus = 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'REJECTED' | 'APPROVED' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';
type ScopeType = 'GLOBAL' | 'PROVINCE' | 'CITY' | 'REGENCY' | 'DISTRICT' | 'VILLAGE';

interface RateCard {
  id: string;
  name: string;
  scope_type: ScopeType;
  scope_id: string | null;
  merchant_id: string | null;
  delivery_type: 'INTERNAL' | 'EXPEDITION';
  pricing_model: 'DISTANCE_BAND' | 'FLAT' | 'WEIGHT_BASED';
  version: number;
  status: RateStatus;
  priority: number;
  effective_from: string;
  effective_until: string | null;
  free_shipping_min_order: number | null;
  approval_note: string | null;
  rejection_reason: string | null;
  parent_rate_card_id: string | null;
  created_at: string;
  updated_at: string;
}

interface RateBand {
  id?: string;
  min_distance_km: number;
  max_distance_km: number;
  base_fee: number;
  per_km_fee: number;
  flat_fee: number | null;
  zone_surcharge: number;
  min_fee: number | null;
  max_fee: number | null;
  eta_min_minutes: number | null;
  eta_max_minutes: number | null;
}

interface AuditLog {
  id: string;
  action: string;
  before_value: Record<string, unknown> | null;
  after_value: Record<string, unknown> | null;
  actor_role: string | null;
  reason: string | null;
  created_at: string;
}

interface RegionOption { region_type: string; region_code: string; region_name: string; }

const EMPTY_BAND: RateBand = { min_distance_km: 0, max_distance_km: 3, base_fee: 5000, per_km_fee: 1500, flat_fee: null, zone_surcharge: 0, min_fee: null, max_fee: null, eta_min_minutes: 20, eta_max_minutes: 40 };
const STATUS_LABELS: Record<RateStatus, string> = { DRAFT: 'Draft', SUBMITTED: 'Diajukan', UNDER_REVIEW: 'Ditinjau', REJECTED: 'Ditolak', APPROVED: 'Disetujui', SCHEDULED: 'Terjadwal', PUBLISHED: 'Aktif', ARCHIVED: 'Arsip' };
const STATUS_VARIANTS: Record<RateStatus, 'default' | 'secondary' | 'destructive' | 'outline' | 'warning'> = { DRAFT: 'secondary', SUBMITTED: 'warning', UNDER_REVIEW: 'warning', REJECTED: 'destructive', APPROVED: 'default', SCHEDULED: 'outline', PUBLISHED: 'default', ARCHIVED: 'secondary' };
const SCOPE_LABELS: Record<ScopeType, string> = { GLOBAL: 'Global', PROVINCE: 'Provinsi', CITY: 'Kota', REGENCY: 'Kabupaten', DISTRICT: 'Kecamatan', VILLAGE: 'Desa' };

function asRows<T>(data: unknown): T[] { return Array.isArray(data) ? data as T[] : []; }
function toNumber(value: unknown, fallback = 0): number { const parsed = typeof value === 'number' ? value : Number(value); return Number.isFinite(parsed) ? parsed : fallback; }
function formatDate(value: string | null | undefined): string { return value ? new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-'; }
function calculateShipping(band: RateBand, distance: number, subtotal: number, pricingModel: RateCard['pricing_model'], freeShippingMinOrder: number | null) {
  const raw = pricingModel === 'FLAT' ? (band.flat_fee ?? band.base_fee) : band.base_fee + Math.round(Math.max(distance, 0) * band.per_km_fee) + band.zone_surcharge;
  const gross = Math.min(band.max_fee ?? Number.MAX_SAFE_INTEGER, Math.max(band.min_fee ?? 0, Math.max(raw, 0)));
  const freeShipping = freeShippingMinOrder !== null && subtotal >= freeShippingMinOrder;
  return { gross, discount: freeShipping ? gross : 0, shipping: freeShipping ? 0 : gross };
}

export default function AdminShippingRatesPage() {
  const [cards, setCards] = useState<RateCard[]>([]);
  const [bandsByCard, setBandsByCard] = useState<Record<string, RateBand[]>>({});
  const [regions, setRegions] = useState<RegionOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | RateStatus>('ALL');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | ScopeType>('ALL');
  const [selected, setSelected] = useState<RateCard | null>(null);
  const [selectedLogs, setSelectedLogs] = useState<AuditLog[]>([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [comparisonDraft, setComparisonDraft] = useState<RateCard | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', scope_type: 'GLOBAL' as ScopeType, scope_id: '', delivery_type: 'INTERNAL', pricing_model: 'DISTANCE_BAND', version: '1', free_shipping_min_order: '', bands: [EMPTY_BAND] as RateBand[] });
  const [simulation, setSimulation] = useState({ distance: '4.8', subtotal: '125000' });

  const loadData = useCallback(async (showRefresh = false) => {
    if (showRefresh) setRefreshing(true); else setLoading(true);
    setErrorMessage(null);
    try {
      const [cardsResult, bandsResult, regionsResult] = await Promise.all([
        supabase.from('shipping_rate_cards').select('*').order('updated_at', { ascending: false }),
        supabase.from('shipping_rate_card_bands').select('*').order('min_distance_km', { ascending: true }),
        supabase.from('shipping_regions').select('region_type, region_code, region_name').eq('is_active', true).order('region_name', { ascending: true }),
      ]);
      if (cardsResult.error) throw cardsResult.error;
      if (bandsResult.error) throw bandsResult.error;
      if (regionsResult.error) throw regionsResult.error;
      const nextCards = asRows<RateCard>(cardsResult.data);
      const grouped = asRows<RateBand & { rate_card_id: string }>(bandsResult.data).reduce<Record<string, RateBand[]>>((acc, band) => { const { rate_card_id, ...rest } = band; (acc[rate_card_id] ||= []).push(rest); return acc; }, {});
      setCards(nextCards);
      setBandsByCard(grouped);
      setRegions(asRows<RegionOption>(regionsResult.data));
    } catch (error) {
      console.error('Failed to load shipping rates:', error);
      setErrorMessage('Gagal memuat rate card. Periksa koneksi dan permission database.');
      toast.error('Gagal memuat tarif wilayah');
    } finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  const loadDetails = async (card: RateCard) => {
    setSelected(card); setDetailOpen(true); setSelectedLogs([]);
    const { data, error } = await supabase.from('shipping_rate_card_audit_logs').select('id, action, before_value, after_value, actor_role, reason, created_at').eq('rate_card_id', card.id).order('created_at', { ascending: false });
    if (error) toast.error(`Gagal memuat audit: ${error.message}`); else setSelectedLogs(asRows<AuditLog>(data));
  };

  const runAction = async (action: 'submit' | 'approve' | 'reject' | 'publish', card: RateCard) => {
    const key = `${action}:${card.id}`; setBusyAction(key);
    try {
      let result: { error: { message: string } | null };
      if (action === 'submit') result = await supabase.rpc('submit_shipping_rate', { p_rate_card_id: card.id, p_reason: 'Diajukan dari konsol manajemen tarif' });
      else if (action === 'approve') result = await supabase.rpc('approve_shipping_rate', { p_rate_card_id: card.id, p_approval_note: 'Disetujui dari konsol manajemen tarif' });
      else if (action === 'reject') result = await supabase.rpc('reject_shipping_rate', { p_rate_card_id: card.id, p_rejection_reason: 'Perlu revisi sebelum dapat diterbitkan' });
      else result = await supabase.rpc('publish_shipping_rate', { p_rate_card_id: card.id, p_effective_from: new Date().toISOString() });
      if (result.error) throw new Error(result.error.message);
      toast.success(`Rate card berhasil ${action === 'submit' ? 'diajukan' : action === 'approve' ? 'disetujui' : action === 'reject' ? 'ditolak' : 'diterbitkan'}`);
      await loadData(true);
      if (selected?.id === card.id) await loadDetails({ ...card, status: action === 'submit' ? 'SUBMITTED' : action === 'approve' ? 'APPROVED' : action === 'reject' ? 'REJECTED' : 'PUBLISHED' });
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Aksi workflow gagal'); } finally { setBusyAction(null); }
  };

  const createDraft = async () => {
    if (!form.name.trim()) { toast.error('Nama rate card wajib diisi'); return; }
    if (form.scope_type !== 'GLOBAL' && !form.scope_id) { toast.error('Pilih wilayah tarif'); return; }
    setBusyAction('create');
    try {
      const result = await supabase.rpc('create_shipping_rate_draft', { p_name: form.name.trim(), p_scope_type: form.scope_type, p_scope_id: form.scope_type === 'GLOBAL' ? null : form.scope_id, p_delivery_type: form.delivery_type, p_pricing_model: form.pricing_model, p_version: Math.max(1, Number(form.version) || 1), p_bands: form.bands, p_free_shipping_min_order: form.free_shipping_min_order ? Number(form.free_shipping_min_order) : null });
      if (result.error) throw new Error(result.error.message);
      toast.success('Draft rate card berhasil dibuat'); setCreateOpen(false); setForm({ ...form, name: '', scope_id: '', version: '1', bands: [EMPTY_BAND] }); await loadData(true);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Gagal membuat draft'); } finally { setBusyAction(null); }
  };

  const filteredCards = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return cards.filter((card) => {
      const regionName = regions.find((region) => region.region_type === card.scope_type && region.region_code === card.scope_id)?.region_name ?? '';
      return (statusFilter === 'ALL' || card.status === statusFilter) && (scopeFilter === 'ALL' || card.scope_type === scopeFilter) && (!normalized || `${card.name} ${card.scope_id ?? ''} ${regionName} ${card.delivery_type}`.toLowerCase().includes(normalized));
    });
  }, [cards, query, regions, scopeFilter, statusFilter]);

  const selectedBands = selected ? (bandsByCard[selected.id] ?? []) : [];
  const simulationBand = selectedBands.find((band) => toNumber(simulation.distance) >= band.min_distance_km && toNumber(simulation.distance) < band.max_distance_km);
  const simulationResult = selected && simulationBand ? calculateShipping(simulationBand, toNumber(simulation.distance), toNumber(simulation.subtotal), selected.pricing_model, selected.free_shipping_min_order) : null;
  const regionName = (card: RateCard) => card.scope_type === 'GLOBAL' ? 'Tarif Global' : regions.find((region) => region.region_type === card.scope_type && region.region_code === card.scope_id)?.region_name ?? card.scope_id ?? '-';
  const comparisonActive = comparisonDraft ? cards.filter((card) => card.status === 'PUBLISHED' && card.scope_type === comparisonDraft.scope_type && card.scope_id === comparisonDraft.scope_id && card.merchant_id === comparisonDraft.merchant_id && card.delivery_type === comparisonDraft.delivery_type).sort((a, b) => b.version - a.version)[0] : null;
  const comparisonBands = comparisonActive && comparisonDraft ? { active: bandsByCard[comparisonActive.id] ?? [], draft: bandsByCard[comparisonDraft.id] ?? [] } : null;
  const compareValue = (draftValue: number | null | undefined, activeValue: number | null | undefined) => { const delta = (draftValue ?? 0) - (activeValue ?? 0); return `${delta > 0 ? '+' : ''}${formatPrice(delta)}`; };

  return <AdminLayout title="Manajemen Tarif Wilayah" subtitle="Kelola rate card ongkir, approval, versi aktif, dan simulasi kalkulasi">
    <div className="space-y-6">
      <Card className="border-primary/20 bg-primary/[0.03]"><CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-start gap-3"><div className="rounded-lg bg-primary/10 p-2 text-primary"><Truck className="h-5 w-5" /></div><div><p className="font-semibold">Tarif berbasis wilayah dengan sumber server-side</p><p className="text-sm text-muted-foreground">Rate card aktif dipakai resolver checkout. Draft dan tarif terjadwal tidak memengaruhi order sampai diterbitkan.</p></div></div><Button onClick={() => setCreateOpen(true)} className="shrink-0"><Plus className="mr-2 h-4 w-4" />Buat Draft Tarif</Button></CardContent></Card>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4"><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Total rate card</p><p className="text-2xl font-bold">{cards.length}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Aktif</p><p className="text-2xl font-bold text-emerald-600">{cards.filter((card) => card.status === 'PUBLISHED').length}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Menunggu approval</p><p className="text-2xl font-bold text-amber-600">{cards.filter((card) => ['SUBMITTED', 'UNDER_REVIEW'].includes(card.status)).length}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Terjadwal</p><p className="text-2xl font-bold">{cards.filter((card) => card.status === 'SCHEDULED').length}</p></CardContent></Card></div>
      <Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2"><MapPin className="h-5 w-5 text-primary" />Daftar Rate Card</CardTitle><CardDescription>Filter berdasarkan status lifecycle dan scope wilayah.</CardDescription></CardHeader><AdminFilterBar search={query} onSearchChange={setQuery} searchPlaceholder="Cari nama, kode wilayah, atau delivery type..." hasFilters={statusFilter !== 'ALL' || scopeFilter !== 'ALL'} onReset={() => { setStatusFilter('ALL'); setScopeFilter('ALL'); }} actions={<Button variant="outline" size="sm" onClick={() => void loadData(true)} disabled={refreshing} className="gap-2"><RefreshCw className={refreshing ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />Segarkan</Button>}><Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as 'ALL' | RateStatus)}><SelectTrigger className="w-[150px]"><SelectValue placeholder="Status" /></SelectTrigger><SelectContent><SelectItem value="ALL">Semua status</SelectItem>{Object.keys(STATUS_LABELS).map((status) => <SelectItem key={status} value={status}>{STATUS_LABELS[status as RateStatus]}</SelectItem>)}</SelectContent></Select><Select value={scopeFilter} onValueChange={(value) => setScopeFilter(value as 'ALL' | ScopeType)}><SelectTrigger className="w-[150px]"><SelectValue placeholder="Scope" /></SelectTrigger><SelectContent><SelectItem value="ALL">Semua wilayah</SelectItem>{Object.keys(SCOPE_LABELS).map((scope) => <SelectItem key={scope} value={scope}>{SCOPE_LABELS[scope as ScopeType]}</SelectItem>)}</SelectContent></Select></AdminFilterBar><CardContent>{loading ? <AdminStatePanel type="loading" title="Memuat tarif wilayah" /> : errorMessage ? <AdminStatePanel type="error" description={errorMessage} actionLabel="Coba lagi" onAction={() => void loadData(true)} /> : filteredCards.length === 0 ? <AdminStatePanel type="empty" title={query || statusFilter !== 'ALL' || scopeFilter !== 'ALL' ? 'Tidak ada rate card yang cocok' : 'Belum ada rate card'} description="Buat draft pertama untuk mulai mengelola tarif ongkir berbasis wilayah." actionLabel="Buat Draft Tarif" onAction={() => setCreateOpen(true)} /> : <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Rate card</TableHead><TableHead>Scope</TableHead><TableHead>Model</TableHead><TableHead>Status</TableHead><TableHead>Diperbarui</TableHead><TableHead className="text-right">Aksi</TableHead></TableRow></TableHeader><TableBody>{filteredCards.map((card) => <TableRow key={card.id}><TableCell><button className="text-left hover:text-primary" onClick={() => void loadDetails(card)}><p className="font-semibold">{card.name}</p><p className="text-xs text-muted-foreground">v{card.version} · {card.delivery_type}</p></button></TableCell><TableCell><p className="font-medium">{regionName(card)}</p><p className="text-xs text-muted-foreground">{SCOPE_LABELS[card.scope_type]}</p></TableCell><TableCell>{card.pricing_model === 'DISTANCE_BAND' ? 'Band jarak' : card.pricing_model === 'FLAT' ? 'Flat' : 'Berat'}</TableCell><TableCell><Badge variant={STATUS_VARIANTS[card.status]}>{STATUS_LABELS[card.status]}</Badge></TableCell><TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDate(card.updated_at)}</TableCell><TableCell><div className="flex justify-end gap-1"><Button variant="ghost" size="sm" onClick={() => { setSelected(card); setSimulatorOpen(true); }} title="Simulasi" aria-label={`Simulasi ${card.name}`}><Calculator className="h-4 w-4" /></Button>{card.status === 'DRAFT' || card.status === 'REJECTED' ? <><Button variant="ghost" size="sm" onClick={() => setComparisonDraft(card)} title="Bandingkan dengan tarif aktif" aria-label={`Bandingkan ${card.name}`}><ChevronRight className="h-4 w-4 rotate-90" /></Button><Button variant="outline" size="sm" onClick={() => void runAction('submit', card)} disabled={busyAction !== null}><Send className="mr-1 h-3.5 w-3.5" />Ajukan</Button></> : card.status === 'SUBMITTED' || card.status === 'UNDER_REVIEW' ? <><Button size="sm" onClick={() => void runAction('approve', card)} disabled={busyAction !== null}><Check className="mr-1 h-3.5 w-3.5" />Setujui</Button><Button variant="destructive" size="sm" onClick={() => void runAction('reject', card)} disabled={busyAction !== null}><X className="mr-1 h-3.5 w-3.5" />Tolak</Button></> : card.status === 'APPROVED' ? <Button size="sm" onClick={() => void runAction('publish', card)} disabled={busyAction !== null}><FileCheck2 className="mr-1 h-3.5 w-3.5" />Terbitkan</Button> : <Button variant="ghost" size="sm" onClick={() => void loadDetails(card)}><ChevronRight className="h-4 w-4" /></Button>}</div></TableCell></TableRow>)}</TableBody></Table></div>}</CardContent></Card>
    </div>

    <Dialog open={detailOpen} onOpenChange={setDetailOpen}><DialogContent className="max-h-[90vh] w-[calc(100%-1rem)] max-w-3xl overflow-y-auto"><DialogHeader><DialogTitle>{selected?.name}</DialogTitle><DialogDescription>{selected && `${regionName(selected)} · versi ${selected.version} · ${STATUS_LABELS[selected.status]}`}</DialogDescription></DialogHeader>{selected && <div className="grid gap-5 lg:grid-cols-[1fr_1fr]"><div className="space-y-4"><Card><CardHeader><CardTitle className="text-sm">Band kalkulasi</CardTitle></CardHeader><CardContent>{selectedBands.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada band.</p> : <div className="space-y-2">{selectedBands.map((band, index) => <div className="rounded-lg border p-3 text-sm" key={band.id ?? index}><div className="flex justify-between font-medium"><span>{band.min_distance_km}–{band.max_distance_km} km</span><span>{formatPrice(band.base_fee)} + {formatPrice(band.per_km_fee)}/km</span></div><p className="mt-1 text-xs text-muted-foreground">Surcharge {formatPrice(band.zone_surcharge)} · Batas {band.min_fee ? formatPrice(band.min_fee) : '-'}–{band.max_fee ? formatPrice(band.max_fee) : '-'} · ETA {band.eta_min_minutes ?? '-'}–{band.eta_max_minutes ?? '-'} menit</p></div>)}</div>}</CardContent></Card><div className="rounded-lg border border-primary/20 bg-primary/[0.04] p-4"><p className="text-sm font-semibold">Kebijakan tarif</p><p className="mt-1 text-xs text-muted-foreground">Gratis ongkir mulai subtotal {selected.free_shipping_min_order !== null ? formatPrice(selected.free_shipping_min_order) : 'tidak diatur'}.</p><p className="mt-2 text-xs text-muted-foreground">Berlaku: {formatDate(selected.effective_from)} sampai {formatDate(selected.effective_until)}</p></div></div><div><Card><CardHeader><CardTitle className="flex items-center gap-2 text-sm"><History className="h-4 w-4" />Audit lifecycle</CardTitle></CardHeader><CardContent className="space-y-3">{selectedLogs.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada audit atau sedang memuat.</p> : selectedLogs.map((log) => <div className="border-l-2 border-primary/30 pl-3" key={log.id}><div className="flex items-center justify-between gap-2"><Badge variant="outline">{log.action}</Badge><span className="text-[11px] text-muted-foreground">{formatDate(log.created_at)}</span></div><p className="mt-1 text-xs text-muted-foreground">{log.actor_role ?? 'system'} · {log.reason ?? 'Tanpa catatan'}</p></div>)}</CardContent></Card></div></div>}</DialogContent></Dialog>

    <Dialog open={simulatorOpen} onOpenChange={setSimulatorOpen}><DialogContent className="w-[calc(100%-1rem)] max-w-lg"><DialogHeader><DialogTitle className="flex items-center gap-2"><Calculator className="h-5 w-5 text-primary" />Simulasi kalkulasi ongkir</DialogTitle><DialogDescription>{selected?.name} · simulasi tidak mengubah rate card atau order.</DialogDescription></DialogHeader>{selected && <div className="space-y-4"><div className="grid grid-cols-2 gap-3"><div className="space-y-2"><Label htmlFor="simulation-distance">Jarak (km)</Label><Input id="simulation-distance" type="number" min="0" step="0.1" value={simulation.distance} onChange={(event) => setSimulation({ ...simulation, distance: event.target.value })} /></div><div className="space-y-2"><Label htmlFor="simulation-subtotal">Subtotal</Label><Input id="simulation-subtotal" type="number" min="0" value={simulation.subtotal} onChange={(event) => setSimulation({ ...simulation, subtotal: event.target.value })} /></div></div>{simulationBand && simulationResult ? <div className="rounded-xl border border-primary/30 bg-primary/[0.04] p-4"><div className="flex items-center justify-between"><span className="text-sm text-muted-foreground">Band {simulationBand.min_distance_km}–{simulationBand.max_distance_km} km</span><Badge>{selected.delivery_type}</Badge></div><div className="mt-4 space-y-2 text-sm"><div className="flex justify-between"><span>Tarif dasar + jarak</span><span>{formatPrice(simulationResult.gross)}</span></div><div className="flex justify-between"><span>Subsidi gratis ongkir</span><span className="text-emerald-600">-{formatPrice(simulationResult.discount)}</span></div><div className="flex justify-between border-t pt-2 text-base font-bold"><span>Dibayar pembeli</span><span>{formatPrice(simulationResult.shipping)}</span></div></div></div> : <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Tidak ada band yang cocok untuk jarak ini.</div>}</div>}</DialogContent></Dialog>
    <Dialog open={!!comparisonDraft} onOpenChange={(open) => !open && setComparisonDraft(null)}><DialogContent className="max-h-[92vh] w-[calc(100%-1rem)] max-w-5xl overflow-y-auto"><DialogHeader><DialogTitle>Bandingkan draft dengan tarif aktif</DialogTitle><DialogDescription>{comparisonDraft && `${comparisonDraft.name} · ${regionName(comparisonDraft)} · versi ${comparisonDraft.version}`}</DialogDescription></DialogHeader>{comparisonDraft && (comparisonActive && comparisonBands ? <div className="space-y-5"><div className="grid gap-3 sm:grid-cols-2"><div className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.04] p-4"><p className="text-xs uppercase tracking-wide text-muted-foreground">Tarif aktif</p><p className="mt-1 font-semibold">{comparisonActive.name}</p><p className="text-sm text-muted-foreground">Versi {comparisonActive.version} · {formatDate(comparisonActive.updated_at)}</p></div><div className="rounded-lg border border-primary/30 bg-primary/[0.04] p-4"><p className="text-xs uppercase tracking-wide text-muted-foreground">Draft usulan</p><p className="mt-1 font-semibold">{comparisonDraft.name}</p><p className="text-sm text-muted-foreground">Versi {comparisonDraft.version} · {STATUS_LABELS[comparisonDraft.status]}</p></div></div><div className="grid gap-4 lg:grid-cols-2">{comparisonBands.draft.map((draftBand, index) => { const activeBand = comparisonBands.active[index]; return <Card key={draftBand.id ?? index}><CardHeader className="pb-2"><CardTitle className="text-sm">Band {index + 1}: {draftBand.min_distance_km}–{draftBand.max_distance_km} km</CardTitle><CardDescription>{activeBand ? `Aktif: ${activeBand.min_distance_km}–${activeBand.max_distance_km} km` : 'Band baru pada draft'}</CardDescription></CardHeader><CardContent className="space-y-2 text-sm"><div className="grid grid-cols-2 gap-2"><div><p className="text-xs text-muted-foreground">Tarif dasar</p><p className="font-medium">{formatPrice(draftBand.base_fee)} <span className="text-xs text-muted-foreground">({activeBand ? compareValue(draftBand.base_fee, activeBand.base_fee) : 'baru'})</span></p></div><div><p className="text-xs text-muted-foreground">Per km</p><p className="font-medium">{formatPrice(draftBand.per_km_fee)} <span className="text-xs text-muted-foreground">({activeBand ? compareValue(draftBand.per_km_fee, activeBand.per_km_fee) : 'baru'})</span></p></div><div><p className="text-xs text-muted-foreground">Surcharge</p><p className="font-medium">{formatPrice(draftBand.zone_surcharge)} <span className="text-xs text-muted-foreground">({activeBand ? compareValue(draftBand.zone_surcharge, activeBand.zone_surcharge) : 'baru'})</span></p></div><div><p className="text-xs text-muted-foreground">Batas min–max</p><p className="font-medium">{draftBand.min_fee !== null ? formatPrice(draftBand.min_fee) : '-'} – {draftBand.max_fee !== null ? formatPrice(draftBand.max_fee) : '-'}</p></div></div><div className="border-t pt-2 text-xs text-muted-foreground">ETA draft: {draftBand.eta_min_minutes ?? '-'}–{draftBand.eta_max_minutes ?? '-'} menit{activeBand && ` · aktif: ${activeBand.eta_min_minutes ?? '-'}–${activeBand.eta_max_minutes ?? '-'} menit`}</div></CardContent></Card>; })}</div><div className="rounded-lg border border-primary/20 bg-primary/[0.04] p-4 text-sm"><p className="font-semibold">Ringkasan perubahan</p><p className="mt-1 text-muted-foreground">{comparisonBands.draft.length} band draft dibandingkan dengan {comparisonBands.active.length} band aktif. Minimum gratis ongkir: {comparisonDraft.free_shipping_min_order !== null ? formatPrice(comparisonDraft.free_shipping_min_order) : 'tidak diatur'}{comparisonActive.free_shipping_min_order !== comparisonDraft.free_shipping_min_order && ` · aktif: ${comparisonActive.free_shipping_min_order !== null ? formatPrice(comparisonActive.free_shipping_min_order) : 'tidak diatur'}`}.</p></div></div> : <div className="rounded-lg border border-dashed p-8 text-center"><p className="font-medium">Tarif aktif pembanding tidak ditemukan</p><p className="mt-1 text-sm text-muted-foreground">Draft ini belum memiliki rate card PUBLISHED dengan scope dan delivery type yang sama.</p></div>)}<DialogFooter><Button variant="outline" onClick={() => setComparisonDraft(null)}>Tutup</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={createOpen} onOpenChange={setCreateOpen}><DialogContent className="max-h-[92vh] w-[calc(100%-1rem)] max-w-3xl overflow-y-auto"><DialogHeader><DialogTitle>Buat Draft Rate Card</DialogTitle><DialogDescription>Draft wajib diajukan dan disetujui sebelum tarif dipakai resolver checkout.</DialogDescription></DialogHeader><div className="space-y-5"><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2 sm:col-span-2"><Label htmlFor="rate-name">Nama rate card *</Label><Input id="rate-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Tarif Kecamatan Megamendung v1" maxLength={180} /></div><div className="space-y-2"><Label>Scope wilayah</Label><Select value={form.scope_type} onValueChange={(value) => setForm({ ...form, scope_type: value as ScopeType, scope_id: '' })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(SCOPE_LABELS).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label>Wilayah</Label><Select value={form.scope_id || 'none'} onValueChange={(value) => setForm({ ...form, scope_id: value === 'none' ? '' : value })} disabled={form.scope_type === 'GLOBAL'}><SelectTrigger><SelectValue placeholder={form.scope_type === 'GLOBAL' ? 'Tidak berlaku untuk global' : 'Pilih wilayah'} /></SelectTrigger><SelectContent>{form.scope_type === 'GLOBAL' ? <SelectItem value="none">Global</SelectItem> : regions.filter((region) => region.region_type === form.scope_type).map((region) => <SelectItem key={region.region_code} value={region.region_code}>{region.region_name} ({region.region_code})</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label>Delivery type</Label><Select value={form.delivery_type} onValueChange={(value) => setForm({ ...form, delivery_type: value })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="INTERNAL">Internal</SelectItem><SelectItem value="EXPEDITION">Ekspedisi</SelectItem></SelectContent></Select></div><div className="space-y-2"><Label>Model harga</Label><Select value={form.pricing_model} onValueChange={(value) => setForm({ ...form, pricing_model: value })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="DISTANCE_BAND">Band jarak</SelectItem><SelectItem value="FLAT">Flat</SelectItem><SelectItem value="WEIGHT_BASED">Berat</SelectItem></SelectContent></Select></div><div className="space-y-2"><Label>Versi</Label><Input type="number" min="1" value={form.version} onChange={(event) => setForm({ ...form, version: event.target.value })} /></div><div className="space-y-2"><Label>Gratis ongkir mulai subtotal</Label><Input type="number" min="0" value={form.free_shipping_min_order} onChange={(event) => setForm({ ...form, free_shipping_min_order: event.target.value })} placeholder="Opsional" /></div></div><div className="space-y-3"><div className="flex items-center justify-between"><div><p className="font-semibold">Band jarak</p><p className="text-xs text-muted-foreground">Band tidak boleh tumpang tindih.</p></div><Button type="button" variant="outline" size="sm" onClick={() => setForm({ ...form, bands: [...form.bands, { ...EMPTY_BAND, min_distance_km: form.bands.at(-1)?.max_distance_km ?? 0, max_distance_km: (form.bands.at(-1)?.max_distance_km ?? 0) + 4 }] })}><Plus className="mr-1 h-3.5 w-3.5" />Tambah band</Button></div>{form.bands.map((band, index) => <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-4" key={index}><div><Label className="text-xs">Min km</Label><Input type="number" step="0.1" value={band.min_distance_km} onChange={(event) => setForm({ ...form, bands: form.bands.map((item, i) => i === index ? { ...item, min_distance_km: Number(event.target.value) } : item) })} /></div><div><Label className="text-xs">Max km</Label><Input type="number" step="0.1" value={band.max_distance_km} onChange={(event) => setForm({ ...form, bands: form.bands.map((item, i) => i === index ? { ...item, max_distance_km: Number(event.target.value) } : item) })} /></div><div><Label className="text-xs">Tarif dasar</Label><Input type="number" min="0" value={band.base_fee} onChange={(event) => setForm({ ...form, bands: form.bands.map((item, i) => i === index ? { ...item, base_fee: Number(event.target.value) } : item) })} /></div><div><Label className="text-xs">Per km</Label><Input type="number" min="0" value={band.per_km_fee} onChange={(event) => setForm({ ...form, bands: form.bands.map((item, i) => i === index ? { ...item, per_km_fee: Number(event.target.value) } : item) })} /></div><div><Label className="text-xs">Surcharge</Label><Input type="number" min="0" value={band.zone_surcharge} onChange={(event) => setForm({ ...form, bands: form.bands.map((item, i) => i === index ? { ...item, zone_surcharge: Number(event.target.value) } : item) })} /></div><div><Label className="text-xs">Min fee</Label><Input type="number" min="0" value={band.min_fee ?? ''} onChange={(event) => setForm({ ...form, bands: form.bands.map((item, i) => i === index ? { ...item, min_fee: event.target.value ? Number(event.target.value) : null } : item) })} /></div><div><Label className="text-xs">Max fee</Label><Input type="number" min="0" value={band.max_fee ?? ''} onChange={(event) => setForm({ ...form, bands: form.bands.map((item, i) => i === index ? { ...item, max_fee: event.target.value ? Number(event.target.value) : null } : item) })} /></div><div className="flex items-end justify-end">{form.bands.length > 1 && <Button type="button" variant="ghost" className="text-destructive" onClick={() => setForm({ ...form, bands: form.bands.filter((_, i) => i !== index) })}>Hapus</Button>}</div></div>)}</div></div><DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>Batal</Button><Button onClick={() => void createDraft()} disabled={busyAction === 'create'}>{busyAction === 'create' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Simpan Draft</Button></DialogFooter></DialogContent></Dialog>
  </AdminLayout>;
}
