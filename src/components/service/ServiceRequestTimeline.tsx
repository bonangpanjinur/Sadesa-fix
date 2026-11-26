import { CheckCircle2, Circle, Clock3, XCircle } from 'lucide-react';
import { buildServiceTimeline, getServiceNextAction, type ServiceRequestUiState } from '@/lib/serviceRequestUi';

export function ServiceRequestTimeline({ request, actor }: { request: ServiceRequestUiState; actor: 'requester' | 'provider' }) {
  const timeline = buildServiceTimeline(request);
  return <div className="space-y-3 rounded-2xl border bg-white/70 p-4">
    <div className="flex items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-wide text-emerald-700">Status & langkah berikutnya</p><p className="mt-1 text-sm font-semibold text-foreground">{getServiceNextAction(request, actor)}</p></div>
      {request.completion_due_at && ['APPROVED_TO_START', 'IN_PROGRESS', 'WAITING_CONFIRMATION'].includes(request.status) && <p className="text-right text-[11px] text-muted-foreground">Batas kerja<br /><b>{new Date(request.completion_due_at).toLocaleDateString('id-ID')}</b></p>}
    </div>
    <ol className="grid gap-2 sm:grid-cols-5">
      {timeline.map((item) => { const Icon = item.tone === 'danger' ? XCircle : item.tone === 'pending' ? Circle : item.tone === 'current' ? Clock3 : CheckCircle2; return <li key={item.key} className={`rounded-xl border p-2.5 ${item.tone === 'current' ? 'border-emerald-300 bg-emerald-50' : item.tone === 'danger' ? 'border-red-200 bg-red-50' : 'border-border bg-muted/20'}`}><Icon className={`h-4 w-4 ${item.tone === 'danger' ? 'text-red-600' : item.tone === 'pending' ? 'text-muted-foreground' : 'text-emerald-700'}`} /><p className="mt-1 text-xs font-bold">{item.label}</p><p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{item.description}</p></li>; })}
    </ol>
    {request.cancellation_reason && <p className="text-xs text-red-700">Alasan pembatalan: {request.cancellation_reason}</p>}
  </div>;
}
