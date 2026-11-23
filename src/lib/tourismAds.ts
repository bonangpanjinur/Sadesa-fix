import { supabase } from '@/integrations/supabase/client';

export type TourismAdProduct = {
  id: 'banner' | 'featured';
  name: string;
  description: string;
  price_idr: number;
  active: boolean;
};

export type TourismAdSlot = {
  slot_id: string;
  product_id: 'banner' | 'featured';
  product_name: string;
  description: string;
  price_idr: number;
  starts_at: string;
  ends_at: string;
  capacity: number;
  reserved: number;
  available: number;
};

export type TourismAd = {
  id: string;
  product_id: 'banner' | 'featured';
  title: string;
  description: string | null;
  image_url: string;
  target_url: string;
  tourism_id: string;
  village_id: string;
};

export type TourismAdCampaign = {
  id: string;
  request_id: string;
  owner_id: string;
  village_id: string;
  tourism_id: string;
  product_id: 'banner' | 'featured';
  slot_id: string;
  title: string;
  description: string | null;
  image_url: string;
  target_url: string;
  price_idr: number;
  status: 'pending_payment' | 'pending_review' | 'approved' | 'rejected' | 'cancelled' | 'expired';
  payment_proof_url: string | null;
  hold_expires_at: string;
  rejection_reason: string | null;
  view_count: number;
  click_count: number;
  created_at: string;
  slot?: { starts_at: string; ends_at: string };
  tourism?: { name: string } | null;
  villages?: { name: string } | null;
};

export async function fetchActiveTourismAds(productId: 'banner' | 'featured') {
  const { data, error } = await supabase.rpc('get_active_tourism_ads' as never, { p_product_id: productId } as never);
  if (error) throw error;
  return (data || []) as unknown as TourismAd[];
}

export async function fetchTourismAdSlots(productId: 'banner' | 'featured', from = new Date()) {
  const to = new Date(from.getTime() + 120 * 24 * 60 * 60 * 1000);
  const { data, error } = await supabase.rpc('get_tourism_ad_slots' as never, {
    p_product_id: productId,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
  } as never);
  if (error) throw error;
  return (data || []) as unknown as TourismAdSlot[];
}

export async function recordTourismAdEvent(campaignId: string, eventType: 'impression' | 'click') {
  const { error } = await supabase.rpc('record_tourism_ad_event' as never, {
    p_campaign_id: campaignId,
    p_event_type: eventType,
  } as never);
  if (error) console.warn('Tidak dapat mencatat interaksi iklan wisata:', error.message);
}

export async function createTourismAdCampaign(input: {
  requestId: string;
  villageId: string;
  tourismId: string;
  productId: 'banner' | 'featured';
  slotId: string;
  title: string;
  description: string;
  imageUrl: string;
  targetUrl: string;
}) {
  const { data, error } = await supabase.rpc('create_tourism_ad_campaign' as never, {
    p_request_id: input.requestId,
    p_village_id: input.villageId,
    p_tourism_id: input.tourismId,
    p_product_id: input.productId,
    p_slot_id: input.slotId,
    p_title: input.title,
    p_description: input.description,
    p_image_url: input.imageUrl,
    p_target_url: input.targetUrl,
  } as never);
  if (error) throw error;
  return data as unknown as { campaign_id: string; status: string; price_idr?: number; hold_expires_at?: string; idempotent_replay: boolean };
}

export async function submitTourismAdProof(campaignId: string, proofPath: string) {
  const { error } = await supabase.rpc('submit_tourism_ad_payment_proof' as never, {
    p_campaign_id: campaignId,
    p_proof_url: proofPath,
  } as never);
  if (error) throw error;
}
