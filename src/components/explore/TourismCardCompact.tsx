import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Eye, MapPin, Mountain } from 'lucide-react';
import type { Tourism } from '@/types';
import { getTourismPath } from '@/lib/tourismRoutes';
import { getTourismCategoryMeta, getTourismCategorySlugs } from '@/lib/tourismCategories';

interface TourismCardCompactProps {
  tourism: Tourism;
  index?: number;
}

export function TourismCardCompact({ tourism }: TourismCardCompactProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const facilities = tourism.facilities?.filter(Boolean) ?? [];
  const categories = getTourismCategorySlugs(tourism);

  return (
    <div className="h-full">
      <Link
        to={getTourismPath(tourism)}
        aria-label={`Lihat detail ${tourism.name}`}
        className="group flex h-full min-h-[138px] gap-3 rounded-2xl border border-[#e3ebe2] bg-white p-2.5 shadow-[0_8px_24px_-20px_rgba(24,55,42,0.55)] transition duration-200 hover:-translate-y-0.5 hover:border-[#b9d6b2] hover:shadow-[0_14px_30px_-20px_rgba(24,55,42,0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b7549] focus-visible:ring-offset-2 sm:gap-4 sm:p-3"
      >
        <div className="relative h-[116px] w-[112px] shrink-0 overflow-hidden rounded-xl bg-[#edf4eb] sm:h-[124px] sm:w-[150px]">
          {!imageFailed && tourism.image ? (
            <img
              src={tourism.image}
              alt={tourism.name}
              loading="lazy"
              onError={() => setImageFailed(true)}
              className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[#7ca873]">
              <Mountain className="h-8 w-8" aria-hidden="true" />
            </div>
          )}
          <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-[#23623c] shadow-sm backdrop-blur">
            Desa wisata
          </span>
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
          <div className="min-w-0">
            <h3 className="line-clamp-2 text-sm font-extrabold leading-snug text-[#18372a] transition-colors group-hover:text-[#0b7549] sm:text-base">
              {tourism.name}
            </h3>
            <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[#718077] sm:text-xs">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#0b7549]" aria-hidden="true" />
              <span className="truncate">{tourism.villageName || 'Desa wisata'}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {categories.slice(0, 3).map((category) => <span key={category} className="rounded-full bg-[#fff4d9] px-2 py-1 text-[9px] font-bold text-[#87651d]">{getTourismCategoryMeta(category).label}</span>)}
            </div>
            {tourism.description && (
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#64736a] sm:text-xs">
                {tourism.description}
              </p>
            )}
          </div>

          <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <div className="flex min-w-0 flex-wrap gap-1">
              {facilities.slice(0, 2).map((facility) => (
                <span key={facility} className="max-w-[100px] truncate rounded-full bg-[#f0f6ee] px-2 py-1 text-[9px] font-semibold text-[#527149] sm:text-[10px]">
                  {facility}
                </span>
              ))}
              {facilities.length > 2 && (
                <span className="rounded-full bg-[#f0f6ee] px-2 py-1 text-[9px] font-semibold text-[#527149] sm:text-[10px]">
                  +{facilities.length - 2}
                </span>
              )}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {tourism.viewCount != null && tourism.viewCount > 0 && (
                <span className="inline-flex items-center gap-1 text-[10px] text-[#718077]">
                  <Eye className="h-3 w-3" aria-hidden="true" />
                  {tourism.viewCount.toLocaleString('id-ID')}
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0b7549] sm:text-[11px]">
                Detail <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>
      </Link>
    </div>
  );
}
