import { Clock } from 'lucide-react';
import { getMerchantOperatingStatus, formatTime, type OperatingDaySchedule } from '@/lib/merchantOperatingHours';

interface MerchantStatusProps {
  isManuallyOpen: boolean;
  openTime: string | null;
  closeTime: string | null;
  merchantName?: string;
  size?: 'sm' | 'md';
  weeklySchedule?: OperatingDaySchedule[] | null;
}

export function MerchantClosedBanner({ isManuallyOpen, openTime, closeTime, merchantName, weeklySchedule }: MerchantStatusProps) {
  const status = getMerchantOperatingStatus(isManuallyOpen, openTime, closeTime, weeklySchedule);
  if (status.isCurrentlyOpen) return null;
  return (
    <div className="bg-destructive/10 border border-destructive/20 rounded-lg p-4">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-full bg-destructive/20 flex items-center justify-center flex-shrink-0"><Clock className="h-5 w-5 text-destructive" /></div>
        <div className="flex-1">
          <h4 className="font-bold text-destructive text-sm">{merchantName ? `${merchantName} sedang tutup` : 'Toko sedang tutup'}</h4>
          <p className="text-xs text-muted-foreground mt-1">{status.reason}</p>
          {status.nextOpenAt && <p className="text-xs text-muted-foreground mt-0.5">Buka kembali pukul <span className="font-medium">{formatTime(status.nextOpenAt)}</span></p>}
        </div>
      </div>
    </div>
  );
}

export function MerchantStatusBadge({ isManuallyOpen, openTime, closeTime, size = 'sm', weeklySchedule }: MerchantStatusProps) {
  const status = getMerchantOperatingStatus(isManuallyOpen, openTime, closeTime, weeklySchedule);
  const sizeClasses = size === 'sm' ? 'text-[10px] px-1.5 py-0.5' : 'text-xs px-2 py-1';
  return <span className={`inline-flex items-center gap-1 rounded-full font-medium ${sizeClasses} ${status.isCurrentlyOpen ? 'bg-primary/10 text-primary' : 'bg-destructive/10 text-destructive'}`}><span className={`w-1.5 h-1.5 rounded-full ${status.isCurrentlyOpen ? 'bg-primary animate-pulse' : 'bg-destructive'}`} />{status.isCurrentlyOpen ? 'Buka' : 'Tutup'}</span>;
}
