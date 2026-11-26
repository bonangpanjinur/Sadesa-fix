import { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Loader2, MapPin, ExternalLink, Home } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link } from 'react-router-dom';
import type { Tourism } from '@/types';
import { getTourismPath } from '@/lib/tourismRoutes';

// Fix for default marker icons in Leaflet with Vite
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

// @ts-expect-error Leaflet internal private field, not in typings
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

const tourismIcon = new L.DivIcon({
  className: 'tourism-map-marker',
  html: '<span style="display:block;width:26px;height:26px;border:3px solid white;border-radius:50% 50% 50% 2px;transform:rotate(-45deg);background:#16734b;box-shadow:0 2px 8px rgba(15,50,30,.35)"></span>',
  iconSize: [26, 26],
  iconAnchor: [13, 25],
  popupAnchor: [0, -25],
});

const villageIcon = new L.DivIcon({
  className: 'tourism-map-marker',
  html: '<span style="display:block;width:26px;height:26px;border:3px solid white;border-radius:50% 50% 50% 2px;transform:rotate(-45deg);background:#df7842;box-shadow:0 2px 8px rgba(15,50,30,.35)"></span>',
  iconSize: [26, 26],
  iconAnchor: [13, 25],
  popupAnchor: [0, -25],
});

function hasCoordinates(latitude: number, longitude: number) {
  return Number.isFinite(latitude)
    && Number.isFinite(longitude)
    && latitude >= -90
    && latitude <= 90
    && longitude >= -180
    && longitude <= 180
    && (latitude !== 0 || longitude !== 0);
}

export interface VillageCenter {
  name: string;
  lat: number;
  lng: number;
  image?: string;
}

interface TourismMapProps {
  tourismSpots: Tourism[];
  villageCenter?: VillageCenter | null;
  height?: string;
}

function MapBoundsUpdater({ spots, villageCenter }: { spots: Tourism[]; villageCenter?: VillageCenter | null }) {
  const map = useMap();

  useEffect(() => {
    const allPoints: [number, number][] = [];

    if (villageCenter && hasCoordinates(villageCenter.lat, villageCenter.lng)) {
      allPoints.push([villageCenter.lat, villageCenter.lng]);
    }

    spots.forEach((s) => {
      if (hasCoordinates(s.locationLat, s.locationLng)) {
        allPoints.push([s.locationLat, s.locationLng]);
      }
    });

    if (allPoints.length === 0) return;

    if (allPoints.length === 1) {
      map.setView(allPoints[0], 14);
    } else {
      const bounds = L.latLngBounds(allPoints);
      map.fitBounds(bounds, { padding: [30, 30] });
    }
  }, [spots, villageCenter, map]);

  return null;
}

export function TourismMap({ tourismSpots, villageCenter, height = '300px' }: TourismMapProps) {
  const [loading, setLoading] = useState(true);

  const validSpots = tourismSpots.filter((s) => hasCoordinates(s.locationLat, s.locationLng));

  const hasVillageCenter = villageCenter && hasCoordinates(villageCenter.lat, villageCenter.lng);
  const hasAnyPoint = validSpots.length > 0 || hasVillageCenter;

  // Default center (Indonesia)
  const defaultCenter: [number, number] = hasVillageCenter
    ? [villageCenter!.lat, villageCenter!.lng]
    : validSpots.length > 0
      ? [validSpots[0].locationLat, validSpots[0].locationLng]
      : [-6.2088, 106.8456];

  useEffect(() => {
    const timer = setTimeout(() => setLoading(false), 300);
    return () => clearTimeout(timer);
  }, []);

  if (!hasAnyPoint) {
    return (
      <div
        className="flex items-center justify-center bg-muted rounded-xl text-muted-foreground"
        style={{ height }}
      >
        <div className="text-center">
          <MapPin className="h-8 w-8 mx-auto mb-2 opacity-50" />
          <p className="text-sm">Belum ada titik lokasi wisata</p>
          {tourismSpots.length > 0 && (
            <p className="mt-1 max-w-[260px] text-xs text-muted-foreground">
              {tourismSpots.length} destinasi belum memiliki koordinat. Admin desa dapat menambahkan lokasi Google Maps.
            </p>
          )}
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div
        className="flex items-center justify-center bg-muted rounded-xl"
        style={{ height }}
      >
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="relative rounded-xl overflow-hidden border border-border" style={{ height }}>
      <MapContainer
        center={defaultCenter}
        zoom={13}
        style={{ height: '100%', width: '100%' }}
        zoomControl={true}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapBoundsUpdater spots={validSpots} villageCenter={villageCenter} />

        {/* Village Center Marker (Red) */}
        {hasVillageCenter && (
          <Marker
            position={[villageCenter!.lat, villageCenter!.lng]}
            icon={villageIcon}
          >
            <Popup>
              <div className="text-sm min-w-[180px]">
                <p className="font-bold mb-1">📍 {villageCenter!.name}</p>
                <p className="text-xs text-muted-foreground">Pusat Desa Wisata</p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Tourism Spots Markers (Blue) */}
        {validSpots.map((spot) => (
          <Marker
            key={spot.id}
            position={[spot.locationLat, spot.locationLng]}
            icon={tourismIcon}
          >
            <Popup>
              <div className="text-sm min-w-[180px]">
                <p className="font-bold mb-1">{spot.name}</p>
                <p className="text-xs line-clamp-2 mb-2">
                  {spot.description}
                </p>
                {spot.viewCount != null && spot.viewCount > 0 && (
                  <p className="text-xs mb-2">
                    👁 {spot.viewCount.toLocaleString('id-ID')} views
                  </p>
                )}
                <Link to={getTourismPath(spot)}>
                  <Button size="sm" variant="outline" className="w-full text-xs">
                    <ExternalLink className="h-3 w-3 mr-1.5" />
                    Lihat Detail
                  </Button>
                </Link>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {/* Legend & count badge */}
      <div className="absolute bottom-3 left-3 z-[1000] bg-background/90 backdrop-blur-sm px-3 py-1.5 rounded-full text-xs font-medium shadow-md border border-border flex items-center gap-3">
        {hasVillageCenter && (
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#df7842] inline-block" />
            Desa
          </span>
        )}
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#16734b] inline-block" />
          {validSpots.length} Wisata
        </span>
        {tourismSpots.length > validSpots.length && (
          <span className="hidden border-l border-border pl-3 text-muted-foreground sm:inline">
            {tourismSpots.length - validSpots.length} tanpa titik
          </span>
        )}
      </div>
    </div>
  );
}
