import type { Tourism } from '@/types';

export type TourismCategorySlug =
  | 'alam'
  | 'kuliner'
  | 'budaya'
  | 'petualangan'
  | 'edukasi'
  | 'religi'
  | 'keluarga';

export interface TourismCategoryMeta {
  slug: TourismCategorySlug;
  label: string;
  description: string;
  keywords: string[];
}

export const TOURISM_CATEGORIES: TourismCategoryMeta[] = [
  { slug: 'alam', label: 'Alam', description: 'Pemandangan, air, dan ruang terbuka', keywords: ['alam', 'curug', 'air terjun', 'situ', 'sungai', 'danau', 'pantai', 'bukit', 'gunung', 'hutan', 'kebun', 'sawah', 'goa', 'mata air', 'pemandangan'] },
  { slug: 'kuliner', label: 'Kuliner', description: 'Rasa lokal dan oleh-oleh desa', keywords: ['kuliner', 'makan', 'minum', 'kopi', 'teh', 'dapur', 'warung', 'jajanan', 'masakan', 'oleh-oleh', 'keripik', 'sambal', 'pangan'] },
  { slug: 'budaya', label: 'Budaya', description: 'Tradisi, seni, dan cerita warga', keywords: ['budaya', 'tradisi', 'adat', 'seni', 'tari', 'musik', 'kesenian', 'sejarah', 'heritage', 'kerajinan', 'batik', 'anyaman', 'festival'] },
  { slug: 'petualangan', label: 'Petualangan', description: 'Aktivitas seru untuk menjelajah', keywords: ['petualangan', 'adventure', 'camping', 'kemah', 'tracking', 'trekking', 'offroad', 'arung', 'rafting', 'outbound', 'panjat', 'sepeda'] },
  { slug: 'edukasi', label: 'Edukasi', description: 'Belajar langsung dari kehidupan desa', keywords: ['edukasi', 'belajar', 'edukatif', 'workshop', 'pelatihan', 'peternakan', 'pertanian', 'perkebunan', 'membatik', 'memasak', 'homestay'] },
  { slug: 'religi', label: 'Religi', description: 'Wisata ziarah dan ruang refleksi', keywords: ['religi', 'ziarah', 'masjid', 'makam', 'pesantren', 'gereja', 'pura', 'vihara', 'ibadah'] },
  { slug: 'keluarga', label: 'Keluarga', description: 'Aktivitas santai untuk semua usia', keywords: ['keluarga', 'taman', 'playground', 'kolam', 'anak', 'rekreasi', 'piknik', 'agrowisata'] },
];

const fallbackCategory: TourismCategorySlug = 'alam';

export function getTourismCategorySlugs(tourism: Pick<Tourism, 'name' | 'description' | 'facilities'>): TourismCategorySlug[] {
  const haystack = [tourism.name, tourism.description, ...(tourism.facilities || [])]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('id');
  const matched = TOURISM_CATEGORIES
    .filter((category) => category.keywords.some((keyword) => haystack.includes(keyword)))
    .map((category) => category.slug);
  return matched.length > 0 ? matched : [fallbackCategory];
}

export function getTourismCategoryMeta(slug: TourismCategorySlug): TourismCategoryMeta {
  return TOURISM_CATEGORIES.find((category) => category.slug === slug) || TOURISM_CATEGORIES[0];
}
