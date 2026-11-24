import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { 
  ArrowLeft, 
  Share2, 
  MapPin, 
  Star, 
  Clock, 
  Check,
  MessageCircle,
  Instagram,
  Eye,
  ChevronRight,
  Phone,
  ExternalLink,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fetchTourismById } from '@/lib/api';
import { safeGoBack } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import type { Tourism } from '@/types';

function safeWebUrl(value?: string | null): string | null {
  const input = value?.trim();
  if (!input) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function safeTelephoneHref(value?: string | null): string | null {
  const input = value?.trim();
  if (!input) return null;
  const sanitized = input.replace(/[^\d+]/g, '');
  const digits = sanitized.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? `tel:${sanitized}` : null;
}

export default function TourismDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [tourism, setTourism] = useState<Tourism | null>(null);
  const [villageId, setVillageId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadData() {
      if (!id) return;
      try {
        const data = await fetchTourismById(id);
        setTourism(data);
        
        // Get village_id from tourism table
        const { data: tourismData } = await supabase
          .from('tourism')
          .select('village_id')
          .eq('id', id)
          .maybeSingle();
        
        if (tourismData) {
          setVillageId(tourismData.village_id);
        }
      } catch (error) {
        console.error('Error loading tourism:', error);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [id]);

  if (loading) {
    return (
      <div className="mobile-shell flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }
  
  if (!tourism) {
    return (
      <div className="mobile-shell flex items-center justify-center min-h-screen">
        <div className="text-center">
          <p className="text-muted-foreground mb-4">Wisata tidak ditemukan</p>
          <Button onClick={() => navigate('/')}>Kembali</Button>
        </div>
      </div>
    );
  }

  const whatsappUrl = safeWebUrl(tourism.waLink);
  const phoneHref = safeTelephoneHref(tourism.villageContactPhone);
  const villageSocialLink = Object.values(tourism.villageSocialMedia || {}).find(value => safeWebUrl(value));
  const socialUrl = safeWebUrl(tourism.sosmedLink) || safeWebUrl(villageSocialLink);
  const hasCoordinates = Number.isFinite(tourism.locationLat)
    && Number.isFinite(tourism.locationLng)
    && (tourism.locationLat !== 0 || tourism.locationLng !== 0);
  const mapsUrl = safeWebUrl(tourism.googleMapsUrl) || (hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${tourism.locationLat},${tourism.locationLng}`
    : null);

  return (
    <div className="mobile-shell bg-card flex flex-col min-h-screen relative">
      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto pb-24">
        {/* Hero Image */}
        <div className="relative h-72">
          <img 
            src={tourism.image} 
            alt={tourism.name}
            className="w-full h-full object-cover"
          />
          
          {/* Top Navigation */}
          <div className="absolute top-0 left-0 w-full p-4 flex justify-between items-center z-20">
            <button 
              onClick={() => safeGoBack(navigate)}
              className="w-10 h-10 bg-foreground/20 backdrop-blur rounded-full flex items-center justify-center text-primary-foreground hover:bg-foreground/40 transition border border-primary-foreground/20"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <button className="w-10 h-10 bg-foreground/20 backdrop-blur rounded-full flex items-center justify-center text-primary-foreground hover:bg-foreground/40 transition border border-primary-foreground/20">
              <Share2 className="h-5 w-5" />
            </button>
          </div>
          
          {/* Gradient overlay */}
          <div className="absolute bottom-0 left-0 w-full h-24 bg-gradient-to-t from-card to-transparent" />
        </div>
        
        {/* Content */}
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="px-6 -mt-6 relative z-10"
        >
          <div className="flex justify-between items-start mb-2">
            <div>
              <h2 className="text-2xl font-bold text-foreground leading-tight">
                {tourism.name}
              </h2>
              {villageId ? (
                <Link 
                  to={`/village/${tourism.villageName.toLowerCase().replace(/\s+/g, '-')}`}
                  className="flex items-center gap-1.5 mt-2 group"
                >
                  <MapPin className="h-3.5 w-3.5 text-primary" />
                  <span className="text-sm text-muted-foreground group-hover:text-primary transition">
                    {tourism.villageName}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary transition" />
                </Link>
              ) : (
                <div className="flex items-center gap-1.5 mt-2">
                  <MapPin className="h-3.5 w-3.5 text-primary" />
                  <span className="text-sm text-muted-foreground">
                    {tourism.villageName}
                  </span>
                </div>
              )}
            </div>
            
            {tourism.viewCount && (
              <div className="bg-brand-light px-3 py-1.5 rounded-xl flex items-center gap-1.5 border border-primary/20">
                <Eye className="h-4 w-4 text-primary" />
                <span className="text-sm font-bold text-primary">
                  {tourism.viewCount.toLocaleString('id-ID')}
                </span>
              </div>
            )}
          </div>

          {/* Info Cards */}
          <div className="flex gap-3 my-6">
            <div className="flex-1 bg-secondary rounded-2xl p-3 text-center border border-border">
              <Clock className="h-4 w-4 text-muted-foreground mx-auto mb-1" />
              <div className="font-bold text-sm text-foreground">Perlu konfirmasi</div>
              <div className="text-[10px] text-muted-foreground">Jam kunjungan</div>
            </div>
            <div className="flex-1 bg-secondary rounded-2xl p-3 text-center border border-border">
              <Star className="h-4 w-4 text-gold mx-auto mb-1" />
              <div className="font-bold text-sm text-foreground">Tanya pengelola</div>
              <div className="text-[10px] text-muted-foreground">Harga dan tiket</div>
            </div>
          </div>

          <h3 className="font-bold text-foreground mb-2">Tentang Wisata</h3>
          <p className="text-sm text-muted-foreground leading-relaxed mb-6">
            {tourism.description || 'Informasi destinasi belum dilengkapi. Silakan hubungi pengelola untuk keterangan lebih lanjut.'}
          </p>

          <div className="bg-secondary rounded-2xl p-4 mb-6 border border-border">
            <h3 className="font-bold text-foreground mb-3">Kontak dan lokasi</h3>
            {tourism.address && <p className="mb-3 text-sm text-muted-foreground">{tourism.address}</p>}
            <div className="flex flex-wrap gap-2">
              {phoneHref && (
                <Button asChild variant="outline" size="sm">
                  <a href={phoneHref}><Phone className="h-4 w-4 mr-2" />Telepon pengelola</a>
                </Button>
              )}
              {whatsappUrl && (
                <Button asChild variant="outline" size="sm">
                  <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                    <MessageCircle className="h-4 w-4 mr-2" />WhatsApp
                  </a>
                </Button>
              )}
              {socialUrl && (
                <Button asChild variant="outline" size="sm">
                  <a href={socialUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="h-4 w-4 mr-2" />Media sosial
                  </a>
                </Button>
              )}
              {mapsUrl && (
                <Button asChild variant="outline" size="sm">
                  <a href={mapsUrl} target="_blank" rel="noopener noreferrer">
                    <MapPin className="h-4 w-4 mr-2" />Buka peta
                  </a>
                </Button>
              )}
            </div>
            {!phoneHref && !whatsappUrl && !socialUrl && (
              <p className="text-sm text-muted-foreground">
                Kontak destinasi belum tersedia.{' '}
                <Link to={`/village/${tourism.villageId}`} className="font-semibold text-primary underline underline-offset-2">
                  Lihat kontak desa
                </Link>
              </p>
            )}
            {!hasCoordinates && (
              <p className="mt-3 text-xs text-muted-foreground">
                Lokasi peta belum dicantumkan; hubungi pengelola sebelum berkunjung.
              </p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              Wisata ini ditampilkan sebagai informasi. Pemesanan dan pembayaran belum dibuka.
            </p>
          </div>

          {tourism.facilities.length > 0 && (
            <>
              <h3 className="font-bold text-foreground mb-3">Fasilitas</h3>
              <div className="grid grid-cols-2 gap-3 mb-10">
                {tourism.facilities.map((facility, idx) => (
                  <div 
                    key={idx}
                    className="flex items-center gap-2 text-sm text-muted-foreground"
                  >
                    <Check className="h-4 w-4 text-primary" />
                    {facility}
                  </div>
                ))}
              </div>
            </>
          )}
        </motion.div>
      </div>

      {/* Sticky CTA */}
      <div className="absolute bottom-0 w-full bg-card border-t border-border p-4 px-6 shadow-lg flex gap-3 z-20">
        {whatsappUrl ? (
          <Button asChild className="flex-1 bg-primary text-primary-foreground shadow-brand font-bold">
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
              <MessageCircle className="h-5 w-5 mr-2" />Hubungi lewat WhatsApp
            </a>
          </Button>
        ) : phoneHref ? (
          <Button asChild className="flex-1 bg-primary text-primary-foreground shadow-brand font-bold">
            <a href={phoneHref}><Phone className="h-5 w-5 mr-2" />Telepon pengelola</a>
          </Button>
        ) : socialUrl ? (
          <Button asChild className="flex-1 bg-primary text-primary-foreground shadow-brand font-bold">
            <a href={socialUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-5 w-5 mr-2" />Hubungi melalui media sosial
            </a>
          </Button>
        ) : (
          <Button asChild variant="outline" className="flex-1 font-bold">
            <Link to={`/village/${tourism.villageId}`}>Lihat kontak desa</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
