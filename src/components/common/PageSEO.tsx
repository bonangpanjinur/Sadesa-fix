import { useEffect } from 'react';

export interface PageSEOProps {
  title: string;
  description: string;
  image?: string | null;
  canonicalPath?: string;
  /** Optional Schema.org JSON-LD object (Product, LocalBusiness, TouristAttraction, Service, etc.). */
  structuredData?: Record<string, unknown> | null;
}

const STRUCTURED_DATA_ID = 'sadesa-page-jsonld';

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = content;
}

function upsertCanonical(href: string) {
  let el = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  el.href = href;
}

/**
 * Sets per-page SEO metadata (title, description, OpenGraph, canonical, JSON-LD)
 * for Merchant, Produk, Desa Wisata, and Penyedia Jasa (per daerah & keahlian).
 */
export function PageSEO({ title, description, image, canonicalPath, structuredData }: PageSEOProps) {
  useEffect(() => {
    const fullTitle = title.includes('SaDesa') ? title : `${title} | SaDesa`;
    const trimmedDesc = description.replace(/\s+/g, ' ').trim().slice(0, 160);
    const canonicalUrl = canonicalPath
      ? `${window.location.origin}${canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`}`
      : `${window.location.origin}${window.location.pathname}`;

    document.title = fullTitle;
    upsertMeta('name', 'description', trimmedDesc);
    upsertMeta('property', 'og:title', fullTitle);
    upsertMeta('property', 'og:description', trimmedDesc);
    upsertMeta('property', 'og:url', canonicalUrl);
    if (image) {
      upsertMeta('property', 'og:image', image);
    }
    upsertCanonical(canonicalUrl);

    const existing = document.getElementById(STRUCTURED_DATA_ID);
    if (existing) existing.remove();

    if (structuredData) {
      const script = document.createElement('script');
      script.id = STRUCTURED_DATA_ID;
      script.type = 'application/ld+json';
      script.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        ...structuredData,
      });
      document.head.appendChild(script);
    }

    return () => {
      document.getElementById(STRUCTURED_DATA_ID)?.remove();
    };
  }, [title, description, image, canonicalPath, structuredData]);

  return null;
}

/** Helper to build Schema.org JSON-LD for a Penyedia Jasa (with daerah & keahlian). */
export function buildServiceProviderJsonLd(params: {
  name: string;
  description: string;
  area?: string | null;
  skills?: string[];
  image?: string | null;
  url: string;
  ratingValue?: number | null;
  reviewCount?: number | null;
}): Record<string, unknown> {
  const data: Record<string, unknown> = {
    '@type': 'Service',
    name: params.name,
    description: params.description,
    url: params.url,
    provider: {
      '@type': 'LocalBusiness',
      name: params.name,
      ...(params.image ? { image: params.image } : {}),
    },
  };
  if (params.area) data.areaServed = { '@type': 'Place', name: params.area };
  if (params.skills && params.skills.length > 0) data.serviceType = params.skills;
  if (params.ratingValue && params.reviewCount && params.reviewCount > 0) {
    data.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: params.ratingValue,
      reviewCount: params.reviewCount,
    };
  }
  return data;
}
