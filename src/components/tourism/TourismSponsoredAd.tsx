import { useEffect, useRef } from 'react';
import { Badge } from '@/components/ui/badge';
import { recordTourismAdEvent, type TourismAd } from '@/lib/tourismAds';

interface TourismSponsoredAdProps {
  ad: TourismAd;
  variant: 'banner' | 'featured';
}

export function TourismSponsoredAd({ ad, variant }: TourismSponsoredAdProps) {
  const ref = useRef<HTMLElement | null>(null);
  const tracked = useRef(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || tracked.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5) && !tracked.current) {
        tracked.current = true;
        void recordTourismAdEvent(ad.id, 'impression');
        observer.disconnect();
      }
    }, { threshold: [0.5] });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ad.id]);

  const content = (
    <>
      <div className={variant === 'banner' ? 'relative aspect-[16/6] overflow-hidden bg-muted sm:aspect-[16/5]' : 'relative aspect-[16/8] overflow-hidden bg-muted'}>
        <img src={ad.image_url} alt={ad.title} loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
        <Badge className="absolute left-3 top-3 bg-background/95 text-foreground shadow-sm hover:bg-background/95">Iklan</Badge>
      </div>
      <div className="p-3 sm:p-4">
        <p className="font-semibold text-foreground line-clamp-1">{ad.title}</p>
        {ad.description && <p className="mt-1 text-sm text-muted-foreground line-clamp-2">{ad.description}</p>}
        <span className="mt-2 inline-flex text-sm font-medium text-primary">Jelajahi wisata <span aria-hidden="true" className="ml-1">→</span></span>
      </div>
    </>
  );

  return (
    <article ref={ref} className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <a
        href={ad.target_url}
        target="_blank"
        rel="noopener noreferrer sponsored"
        onClick={() => { void recordTourismAdEvent(ad.id, 'click'); }}
        className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        aria-label={`Iklan: ${ad.title}. Buka tujuan iklan di tab baru`}
      >
        {content}
      </a>
    </article>
  );
}
