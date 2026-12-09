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

const serviceCardStyles: Record<HomepageServiceCardId, string> = {
  food: 'bg-category-kuliner/10 text-category-kuliner ring-category-kuliner/20',
  ojek: 'bg-success/10 text-success ring-success/20',
  shopping: 'bg-warning/10 text-warning ring-warning/20',
  tourism: 'bg-category-wisata/10 text-category-wisata ring-category-wisata/20',
  services: 'bg-info/10 text-info ring-info/20',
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
      <div className="mb-3 flex items-end justify-between gap-3 px-1">
        <div>
          <p className="text-overline font-semibold uppercase tracking-[0.14em] text-muted-foreground">Jelajah lokal</p>
          <h2 id="homepage-services-title" className="font-heading text-ui font-bold tracking-tight text-foreground">Temukan yang dekat</h2>
        </div>
        <Link
          to="/products"
          className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-primary/15 bg-card px-3 text-caption font-semibold text-primary transition hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Lihat semua
          <span aria-hidden="true">→</span>
        </Link>
      </div>
      <div className="grid grid-cols-5 overflow-hidden rounded-2xl border border-border/70 bg-card p-1 shadow-sm">
        {HOMEPAGE_SERVICE_CARDS.map((card) => {
          const Icon = serviceCardIcons[card.id];
          const imageUrl = imageOverrides[card.id];
          const svgIcon = imageUrl ? isSvgUrl(imageUrl) : false;
          const descriptionId = `homepage-service-description-${card.id}`;
          const iconStyle = serviceCardStyles[card.id];

          return (
            <Link
              key={card.id}
              to={card.href}
              aria-label={card.title}
              aria-describedby={descriptionId}
              className={cn(
                'group relative flex min-h-[6.75rem] min-w-0 flex-col items-center justify-between gap-1.5 border-r border-border/60 px-1 py-3 text-center transition-[background-color,transform] duration-200 last:border-r-0 hover:bg-muted/50 active:bg-muted focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-[7.25rem] sm:px-2 sm:py-3.5',
              )}
            >
              <span aria-hidden="true" className={cn('relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full ring-1 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:scale-[1.04] group-active:scale-95 sm:h-12 sm:w-12', iconStyle)}>
                <Icon className="h-5 w-5 stroke-[1.8] sm:h-6 sm:w-6" />
                {imageUrl && (
                  <img
                    src={svgIcon ? imageUrl : optimizeSupabaseImage(imageUrl, 240)}
                    {...(!svgIcon && { srcSet: getOptimizedImageSrcSet(imageUrl, [240, 360, 480, 640]) })}
                    sizes="4.4rem"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={(event) => { event.currentTarget.hidden = true; }}
                    className={cn('absolute h-11 w-11 rounded-full object-contain p-2.5 sm:h-12 sm:w-12', iconStyle)}
                  />
                )}
              </span>
              <span className="flex min-h-[2.4rem] flex-col items-center justify-center px-0.5">
                <span className="line-clamp-2 break-words text-overline font-semibold leading-[1.2] tracking-tight text-foreground">
                  {card.title}
                </span>
                <span id={descriptionId} className="sr-only text-caption leading-tight text-muted-foreground sm:not-sr-only sm:mt-1 sm:line-clamp-1">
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
