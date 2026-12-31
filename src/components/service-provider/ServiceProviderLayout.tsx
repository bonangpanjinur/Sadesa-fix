import { ReactNode } from 'react';
import { BriefcaseBusiness, ClipboardList, LayoutDashboard, Settings2, Wallet, Wrench } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { NotificationDropdown } from '@/components/notifications/NotificationDropdown';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Props = {
  children: ReactNode;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
};

const navigation = [
  { label: 'Dashboard', href: '/services/provider', icon: LayoutDashboard },
  { label: 'Jasa saya', href: '/services/provider-listings', icon: Wrench },
  { label: 'Request pekerjaan', href: '/services/provider-history', icon: ClipboardList },
  { label: 'Metode payout', href: '/services/provider/payout', icon: Wallet },
  { label: 'Profil & keahlian', href: '/services/provider/register', icon: Settings2 },
];

function isCurrentPath(pathname: string, href: string) {
  return href === '/services/provider' ? pathname === href : pathname.startsWith(href);
}

export function ServiceProviderLayout({ children, title, subtitle, actions }: Props) {
  const { pathname } = useLocation();
  return (
    <div className="min-h-screen bg-muted/20 lg:flex">
      <aside className="hidden w-64 shrink-0 border-r bg-card lg:flex lg:flex-col">
        <div className="border-b px-5 py-6">
          <div className="flex items-center gap-2 text-emerald-700"><BriefcaseBusiness className="h-6 w-6" /><span className="font-heading text-lg font-black">SaDesa</span></div>
          <p className="mt-2 text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Ruang penyedia jasa</p>
        </div>
        <nav aria-label="Navigasi penyedia jasa" className="flex-1 space-y-1 p-3">
          {navigation.map(({ label, href, icon: Icon }) => {
            const active = isCurrentPath(pathname, href);
            return <Link key={href} to={href} className={cn('flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition-colors', active ? 'bg-emerald-50 text-emerald-800' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}><Icon className="h-4 w-4" />{label}</Link>;
          })}
        </nav>
        <div className="border-t p-4 text-xs leading-5 text-muted-foreground">Kelola profil, keahlian, jasa, request, dan payout dari satu tempat.</div>
      </aside>
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b bg-background/95 px-4 py-3 backdrop-blur sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0"><h1 className="truncate text-lg font-bold lg:text-xl">{title}</h1>{subtitle && <p className="hidden truncate text-xs text-muted-foreground sm:block">{subtitle}</p>}</div>
            <div className="flex shrink-0 items-center gap-2">{actions}<NotificationDropdown /></div>
          </div>
          <nav aria-label="Navigasi cepat penyedia jasa" className="mt-3 flex gap-1 overflow-x-auto pb-0.5 lg:hidden">
            {navigation.map(({ label, href, icon: Icon }) => <Link key={href} to={href} className={cn('flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold', isCurrentPath(pathname, href) ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-border text-muted-foreground')}><Icon className="h-3.5 w-3.5" />{label}</Link>)}
          </nav>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 pb-10 sm:px-6 lg:px-8">{children}</main>
        <div className="h-4 lg:hidden" />
      </div>
    </div>
  );
}
