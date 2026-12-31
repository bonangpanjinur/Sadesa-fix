import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { formatPrice } from '@/lib/utils';
import { ArrowLeft, Users, Copy, Share2, Gift, CheckCircle, TrendingUp, Link } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

interface ReferralUsage {
  id: string;
  createdAt: string;
  referrerReward: number;
  referredReward: number;
  rewardStatus: 'pending' | 'confirmed' | 'cancelled';
}

interface ReferralDashboard {
  programEnabled: boolean;
  referralCode: string;
  hasAppliedCode: boolean;
  referrerReward: number;
  referredReward: number;
  totalEarned: number;
  usages: ReferralUsage[];
}

export default function ReferralPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [inputCode, setInputCode] = useState('');

  const {
    data: dashboard,
    isLoading,
    error: queryError,
    refetch,
  } = useQuery<ReferralDashboard>({
    queryKey: ['buyer-referral', user?.id],
    queryFn: async () => {
      if (!user?.id) throw new Error('Silakan masuk untuk membuka program referral.');
      const { data, error } = await supabase.rpc(
        'get_buyer_referral_dashboard' as never,
        {} as never,
      );
      if (error) throw error;
      if (!data) throw new Error('Data program referral tidak tersedia.');
      return data as unknown as ReferralDashboard;
    },
    enabled: !!user,
    staleTime: 60_000,
  });

  const submitMutation = useMutation({
    mutationFn: async (code: string) => {
      const normalizedCode = code.trim().toUpperCase();
      if (!normalizedCode) throw new Error('Masukkan kode referral terlebih dahulu.');
      const { error } = await supabase.rpc(
        'apply_buyer_referral_code' as never,
        { p_code: normalizedCode } as never,
      );
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Kode referral berhasil digunakan. Reward menunggu pesanan pertama selesai dan masa konfirmasi cashback.');
      setInputCode('');
      queryClient.invalidateQueries({ queryKey: ['buyer-referral', user?.id] });
    },
    onError: (err: unknown) => toast.error(err instanceof Error ? err.message : 'Gagal menggunakan kode referral.'),
  });

  const referralCode = dashboard?.referralCode ?? '';
  const usages = dashboard?.usages ?? [];

  const copyCode = async () => {
    if (!referralCode) return;
    try {
      await navigator.clipboard.writeText(referralCode);
      toast.success('Kode referral disalin.');
    } catch {
      toast.error('Kode gagal disalin dari browser ini.');
    }
  };

  const shareCode = async () => {
    if (!referralCode || !dashboard) return;
    const text = `Ajak teman belanja di SaDesa. Teman mendapat cashback ${formatPrice(dashboard.referredReward)} setelah pesanan pertamanya selesai. Gunakan kode referral saya: ${referralCode}.`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Referral SaDesa', text });
      } else {
        await navigator.clipboard.writeText(text);
        toast.success('Teks referral disalin ke clipboard.');
      }
    } catch {
      toast.error('Referral tidak dapat dibagikan dari browser ini.');
    }
  };

  const statusColor = (status: ReferralUsage['rewardStatus']) => {
    if (status === 'confirmed') return 'bg-emerald-100 text-emerald-700';
    if (status === 'pending') return 'bg-yellow-100 text-yellow-700';
    return 'bg-gray-100 text-gray-500';
  };
  const statusLabel = (status: ReferralUsage['rewardStatus']) => {
    if (status === 'confirmed') return 'Dikonfirmasi';
    if (status === 'pending') return 'Menunggu';
    return 'Dibatalkan';
  };

  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <Header />
      <div className="max-w-lg mx-auto px-4 py-4">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="mb-3 -ml-2">
          <ArrowLeft className="h-4 w-4 mr-1" /> Kembali
        </Button>
        <h1 className="text-xl font-bold text-gray-900 mb-4">Program Referral</h1>

        {isLoading ? (
          <div className="space-y-3" aria-label="Memuat program referral">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="h-28 bg-muted rounded-xl animate-pulse" />
            ))}
          </div>
        ) : !user ? (
          <Card>
            <CardContent className="p-5 text-sm text-muted-foreground">Silakan masuk untuk melihat program referral.</CardContent>
          </Card>
        ) : queryError && !dashboard ? (
          <Card>
            <CardContent className="p-5 space-y-3">
              <p className="font-medium">Data program referral gagal dimuat.</p>
              <p className="text-sm text-muted-foreground">
                {queryError instanceof Error ? queryError.message : 'Periksa koneksi, lalu coba lagi.'}
              </p>
              <Button variant="outline" onClick={() => void refetch()}>Coba lagi</Button>
            </CardContent>
          </Card>
        ) : dashboard ? (
          <div className="space-y-4">
            {!dashboard.programEnabled && (
              <Card className="border-amber-200 bg-amber-50">
                <CardContent className="p-4 text-sm text-amber-900">
                  Program referral sedang dijeda. Kode yang sudah ada tidak dapat digunakan sampai program dibuka kembali.
                </CardContent>
              </Card>
            )}

            <Card className="bg-gradient-to-br from-violet-500 to-purple-700 text-white border-0 shadow-lg">
              <CardContent className="p-5">
                <div className="flex items-center gap-2 mb-2">
                  <Gift className="h-5 w-5" />
                  <span className="font-semibold">Ajak Teman, Dapat Cashback</span>
                </div>
                <p className="text-sm opacity-90 mb-3">
                  Kamu mendapat <strong>{formatPrice(dashboard.referrerReward)}</strong> dan temanmu mendapat{' '}
                  <strong>{formatPrice(dashboard.referredReward)}</strong> setelah pesanan pertamanya selesai.
                  Cashback masuk setelah masa konfirmasi tiga hari.
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                  <TrendingUp className="h-4 w-4 opacity-70" />
                  <span className="text-sm opacity-80">Total cashback diterima: <strong>{formatPrice(dashboard.totalEarned)}</strong></span>
                  <span className="text-sm opacity-80">• {usages.filter((usage) => usage.rewardStatus === 'confirmed').length} teman berhasil</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Link className="h-4 w-4 text-violet-600" /> Kode Referral Kamu
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-2 bg-violet-50 border border-violet-200 rounded-lg px-4 py-3">
                  <span className="flex-1 text-xl font-bold tracking-widest text-violet-700 font-mono">{referralCode}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => void copyCode()}
                    disabled={!dashboard.programEnabled || !referralCode}
                    aria-label="Salin kode referral"
                    className="text-violet-600 hover:bg-violet-100"
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
                <Button
                  onClick={() => void shareCode()}
                  disabled={!dashboard.programEnabled || !referralCode}
                  className="w-full bg-violet-600 hover:bg-violet-700 text-white"
                >
                  <Share2 className="h-4 w-4 mr-2" /> Bagikan ke Teman
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">Punya Kode Referral?</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {dashboard.hasAppliedCode ? (
                  <p className="text-sm text-muted-foreground">Kamu sudah menggunakan kode referral. Penggunaan kode hanya dapat dilakukan satu kali.</p>
                ) : (
                  <>
                    <div className="flex gap-2">
                      <Input
                        placeholder="Masukkan kode referral teman"
                        value={inputCode}
                        onChange={(event) => setInputCode(event.target.value.toUpperCase())}
                        className="font-mono uppercase"
                        maxLength={16}
                        disabled={!dashboard.programEnabled || submitMutation.isPending}
                      />
                      <Button
                        onClick={() => submitMutation.mutate(inputCode)}
                        disabled={!dashboard.programEnabled || submitMutation.isPending || !inputCode.trim()}
                        className="shrink-0"
                      >
                        {submitMutation.isPending ? 'Memproses…' : 'Gunakan'}
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Kode hanya dapat digunakan sebelum pesanan pertama selesai. Reward diproses melalui cashback SaDesa.
                    </p>
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Users className="h-4 w-4 text-violet-600" /> Teman yang Diundang ({usages.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {usages.length === 0 ? (
                  <div className="text-center py-6">
                    <Users className="h-10 w-10 text-muted-foreground mx-auto mb-2 opacity-40" />
                    <p className="text-sm text-muted-foreground">Belum ada teman yang menggunakan kodemu.</p>
                    <p className="text-xs text-muted-foreground mt-1">Bagikan kode referralmu sekarang.</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {usages.map((usage) => (
                      <div key={usage.id} className="flex items-center justify-between py-2 border-b last:border-b-0">
                        <div className="flex items-center gap-2">
                          <CheckCircle className={`h-4 w-4 ${usage.rewardStatus === 'cancelled' ? 'text-gray-400' : 'text-emerald-500'}`} />
                          <div>
                            <p className="text-sm font-medium">Teman #{usage.id.substring(0, 8).toUpperCase()}</p>
                            <p className="text-xs text-muted-foreground">
                              {format(new Date(usage.createdAt), 'd MMM yyyy', { locale: idLocale })}
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-bold text-emerald-600">+{formatPrice(usage.referrerReward)}</p>
                          <span className={`text-xs px-1.5 py-0.5 rounded-full ${statusColor(usage.rewardStatus)}`}>
                            {statusLabel(usage.rewardStatus)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}
      </div>
      <BottomNav />
    </div>
  );
}
