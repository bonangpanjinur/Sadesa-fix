// Core domain types for Desa Wisata & UMKM Platform

export interface Village {
  id: string;
  name: string;
  category?: string | null;
  province?: string;
  district: string;
  regency: string;
  subdistrict?: string;
  description: string;
  image: string;
  isActive: boolean;
  registrationStatus?: string;
  registeredAt?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  // Location coordinates
  locationLat?: number | null;
  locationLng?: number | null;
}

export interface Merchant {
  id: string;
  userId: string;
  name: string;
  address: string;
  villageId: string;
  villageName: string;
  openTime: string;
  closeTime: string;
  classificationPrice: PriceClassification;
  status: MerchantStatus;
  orderMode: OrderMode;
  ratingAvg: number;
  ratingCount: number;
  badge?: MerchantBadge;
  image?: string;
  phone?: string;
  isOpen: boolean;
  // Extended fields for admin
  registrationStatus?: string;
  registeredAt?: string;
  province?: string;
  city?: string;
  district?: string;
  subdistrict?: string;
  businessCategory?: string;
  businessDescription?: string;
  tradeGroup?: string;
  verifikatorCode?: string;
  halal_status?: HalalStatus;
  halal_certificate_url?: string;
  ktp_url?: string;
}

export type HalalStatus = 'NONE' | 'PENDING_VERIFICATION' | 'VERIFIED' | 'REQUESTED';

export interface MerchantReviewSummary {
  id: string;
  rating: number;
  comment?: string | null;
  createdAt?: string;
}

export interface Product {
  id: string;
  createdAt?: string;
  merchantId: string;
  merchantName: string;
  merchantImageUrl?: string | null;
  merchantSlug?: string | null;
  merchantAddress?: string | null;
  merchantRatingAvg?: number | null;
  merchantRatingCount?: number | null;
  merchantReviews?: MerchantReviewSummary[];
  merchantVillage?: string;
  name: string;
  description: string;
  price: number;
  originalPrice?: number;
  discountPercent?: number;
  stock: number;
  image: string;
  category: ProductCategory;
  /** Stable database identity; category slug is retained for legacy display only. */
  categoryId?: string | null;
  /** True only when the product has an uploaded legacy or gallery photo. */
  hasImage?: boolean;
  isActive: boolean;
  isPromo?: boolean;
  sold_count?: number;
  // Availability fields
  isAvailable?: boolean;
  isMerchantOpen?: boolean;
  hasQuota?: boolean;
  unavailableReason?: string;
  // Location coordinates (from merchant/village)
  locationLat?: number | null;
  locationLng?: number | null;
  halal_status?: HalalStatus;
}

export interface ProductTopping {
  id: string;
  name: string;
  price: number;
  stock: number;
  image?: string;
}

export interface CartTopping {
  product: ProductTopping;
  quantity: number;
}

export interface Tourism {
  id: string;
  createdAt?: string;
  villageId: string;
  villageName: string;
  name: string;
  description: string;
  image: string;
  locationLat: number;
  locationLng: number;
  address?: string | null;
  googleMapsUrl?: string | null;
  waLink: string;
  sosmedLink?: string;
  villageContactPhone?: string;
  villageSocialMedia?: Record<string, string>;
  facilities: string[];
  isActive: boolean;
  viewCount?: number;
}

export interface CartItem {
  product: Product;
  quantity: number;
  toppings?: CartTopping[];
}

export interface Order {
  id: string;
  merchantId: string;
  buyerId: string;
  status: OrderStatus;
  handledBy: 'ADMIN' | 'MERCHANT';
  deliveryType: DeliveryType;
  shippingCost: number;
  subtotal: number;
  total: number;
  items: OrderItem[];
  createdAt: Date;
}

export interface OrderItem {
  productId: string;
  productName: string;
  quantity: number;
  price: number;
}

// Enums
export type PriceClassification = 
  | 'UNDER_5K' 
  | 'FROM_5K_TO_10K' 
  | 'FROM_10K_TO_20K' 
  | 'ABOVE_20K';

export type MerchantStatus = 'ACTIVE' | 'INACTIVE';

export type OrderMode = 'SELF' | 'ADMIN_ASSISTED';

export type MerchantBadge = 'VERIFIED' | 'POPULAR' | 'NEW';

export type ProductCategory = string;

export type OrderStatus = 'NEW' | 'PROCESSED' | 'SENT' | 'DONE' | 'CANCELED';

export type DeliveryType = 'PICKUP' | 'INTERNAL' | 'EXPEDITION';

export type UserRole = 'ADMIN' | 'ADMIN_DESA' | 'MERCHANT' | 'BUYER' | 'VERIFIER' | 'COURIER';
