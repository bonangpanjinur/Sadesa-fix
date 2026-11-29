import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { copyAdminApplicationValue } from '@/lib/adminApplicationData';

export function AdminCopyButton({ label, value }: { label: string; value: string | null | undefined }) {
  const [copied, setCopied] = useState(false);
  const disabled = !value?.trim();

  const copy = async () => {
    if (disabled || !value) return;
    try {
      await copyAdminApplicationValue(value);
      setCopied(true);
      toast.success(`${label} disalin.`);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Gagal menyalin ${label.toLowerCase()}.`);
    }
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-8 w-8 shrink-0"
      aria-label={`Salin ${label.toLowerCase()}`}
      title={`Salin ${label.toLowerCase()}`}
      disabled={disabled}
      onClick={() => void copy()}
    >
      {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
    </Button>
  );
}
