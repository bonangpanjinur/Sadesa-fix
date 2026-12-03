import { useQuery } from '@tanstack/react-query';
import { Bike, Mountain, ShoppingBasket, UtensilsCrossed, Wrench, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { getOptimizedImageSrcSet, optimizeSupabaseImage } from '@/components/ui/OptimizedImage';
import { cn } from '@/lib/utils';
import {
  EMPTY_HOMEPAGE_SERVICE_CARD_IMAGE_OVERRIDES,
  HOMEPAGE_SERVICE_CARDS,
  type HomepageServiceCardId,
  parseHomepageServiceCardImageOverrides,
} from '@/lib/homeServiceCards';

const serviceCardIcons: Record<HomepageServiceCardId, LucideIcon> = {
  food: UtensilsCrossed,
  ojek: Bike,
  shopping: ShoppingBasket,
  tourism: Mountain,
  services: Wrench,
};

const serviceCardDescriptions: Record<HomepageServiceCardId, string> = {
  food: 'Hidangan lokal',
  ojek: 'Antar & jemput',
  shopping: 'Produk unggulan warga',
  tourism: 'Jelajahi desa',
  services: 'Temukan jasa warga',
};

const serviceCardStyles: Record<HomepageServiceCardId, { tile: string; icon: string }> = {
  food: {
    tile: 'hover:bg-orange-50/70 active:bg-orange-100/70',
    icon: 'bg-orange-50 text-orange-700 ring-orange-100',
  },
  ojek: {
    tile: 'hover:bg-emerald-50/70 active:bg-emerald-100/70',
    icon: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  },
  shopping: {
    tile: 'hover:bg-amber-50/70 active:bg-amber-100/70',
    icon: 'bg-amber-50 text-amber-700 ring-amber-100',
  },
  tourism: {
    tile: 'hover:bg-cyan-50/70 active:bg-cyan-100/70',
    icon: 'bg-cyan-50 text-cyan-700 ring-cyan-100',
  },
  services: {
    tile: 'hover:bg-violet-50/70 active:bg-violet-100/70',
    icon: 'bg-violet-50 text-violet-700 ring-violet-100',
  },
};

function isSvgUrl(url: string) {
  return /\.svg(?:[?#]|$)/i.test(url) || url.includes('/service-icons/');
}

export function HomeServiceCards() {
  const { data: imageOverrides = EMPTY_HOMEPAGE_SERVICE_CARD_IMAGE_OVERRIDES } = useQuery({
    queryKey: ['homepage-service-card-images'],
    // This setting changes infrequently and is already invalidated by the
    // admin update flow. Avoid a refetch on every navigation back to Home.
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'homepage_service_card_images')
        .maybeSingle();

      if (error) {
        console.error('Error loading homepage service card images:', error);
        return { ...EMPTY_HOMEPAGE_SERVICE_CARD_IMAGE_OVERRIDES };
      }

      return parseHomepageServiceCardImageOverrides(data?.value);
    },
  });

  return (
    <section className="mx-4" aria-labelledby="homepage-services-title" data-feature-tour="buyer-discover">
      <div className="mb-2 flex items-end justify-between gap-3 px-1">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-700">Jelajah lokal</p>
          <h2 id="homepage-services-title" className="font-heading text-base font-extrabold tracking-[-0.02em] text-foreground">Temukan yang dekat</h2>
        </div>
        <Link
          to="/products"
          className="inline-flex min-h-8 shrink-0 items-center gap-0.5 rounded-full px-2 text-[10px] font-bold text-emerald-800 transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
        >
          Lihat semua
          <span aria-hidden="true">→</span>
        </Link>
      </div>
      <div className="grid grid-cols-5 overflow-hidden rounded-[1.55rem] border border-[#dfece1] bg-white shadow-[0_18px_40px_-26px_rgba(1,87,48,0.44)]">
        {HOMEPAGE_SERVICE_CARDS.map((card) => {
          const Icon = serviceCardIcons[card.id];
          const imageUrl = imageOverrides[card.id];
          const svgIcon = imageUrl ? isSvgUrl(imageUrl) : false;
          const descriptionId = `homepage-service-description-${card.id}`;
          const cardStyle = serviceCardStyles[card.id];

          return (
            <Link
              key={card.id}
              to={card.href}
              aria-label={card.title}
              aria-describedby={descriptionId}
              className={cn(
                'group relative flex min-h-[8.9rem] min-w-0 flex-col items-center justify-between gap-2 border-r border-[#e4ece5] px-1 py-4 text-center transition-[background-color,transform] duration-200 last:border-r-0 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#44a31b] sm:min-h-[9.65rem] sm:px-2 sm:py-5',
                cardStyle.tile,
              )}
            >
              <span aria-hidden="true" className={cn('relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full ring-1 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:scale-[1.04] group-active:scale-95 sm:h-[4.4rem] sm:w-[4.4rem]', cardStyle.icon)}>
                <Icon className="h-6 w-6 stroke-[1.8] sm:h-8 sm:w-8" />
                {imageUrl && (
                  <img
                    src={svgIcon ? imageUrl : optimizeSupabaseImage(imageUrl, 240)}
                    {...(!svgIcon && { srcSet: getOptimizedImageSrcSet(imageUrl, [240, 360, 480, 640]) })}
                    sizes="4.4rem"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={(event) => { event.currentTarget.hidden = true; }}
                    className={cn('absolute h-14 w-14 rounded-full object-contain p-3 sm:h-[4.4rem] sm:w-[4.4rem]', cardStyle.icon)}
                  />
                )}
              </span>
              <span className="flex min-h-[2.65rem] flex-col items-center justify-center px-0.5">
                <span className="line-clamp-2 text-[11px] font-extrabold leading-[1.18] tracking-[-0.025em] text-[#153c2c] sm:text-[13px]">
                  {card.title}
                </span>
                <span id={descriptionId} className="sr-only text-[10px] leading-tight text-[#5b7767] sm:not-sr-only sm:mt-1 sm:line-clamp-1">
                  {serviceCardDescriptions[card.id]}
                </span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
