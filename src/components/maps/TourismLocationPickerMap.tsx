import { useEffect } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import type { GoogleMapsCoordinates } from '@/lib/googleMapsLocation';

// Keep the pin assets local so the admin preview does not depend on remote marker hosts.
const tourismLocationIcon = new L.Icon({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

interface TourismLocationPickerMapProps {
  center?: GoogleMapsCoordinates;
  location: GoogleMapsCoordinates | null;
  onLocationSelect: (coordinates: GoogleMapsCoordinates) => void;
}

function RecenterMap({ center, location }: Pick<TourismLocationPickerMapProps, 'center' | 'location'>) {
  const map = useMap();
  const centerLatitude = center?.latitude;
  const centerLongitude = center?.longitude;
  const locationLatitude = location?.latitude;
  const locationLongitude = location?.longitude;
  const hasLocation = locationLatitude != null && locationLongitude != null;

  useEffect(() => {
    const latitude = locationLatitude ?? centerLatitude ?? -7.3274;
    const longitude = locationLongitude ?? centerLongitude ?? 108.2207;
    map.setView([latitude, longitude], hasLocation ? 15 : 12, { animate: false });
  }, [centerLatitude, centerLongitude, locationLatitude, locationLongitude, hasLocation, map]);

  return null;
}

function SelectMapPoint({ onLocationSelect }: Pick<TourismLocationPickerMapProps, 'onLocationSelect'>) {
  useMapEvents({
    click: (event) => onLocationSelect({ latitude: event.latlng.lat, longitude: event.latlng.lng }),
  });
  return null;
}

export function TourismLocationPickerMap({ center, location, onLocationSelect }: TourismLocationPickerMapProps) {
  const initialCenter = location ?? center ?? { latitude: -7.3274, longitude: 108.2207 };

  return (
    <div className="overflow-hidden rounded-lg border bg-background">
      <MapContainer
        center={[initialCenter.latitude, initialCenter.longitude]}
        zoom={location ? 15 : 12}
        scrollWheelZoom={false}
        style={{ height: '17rem', width: '100%' }}
        aria-label="Peta untuk memilih titik destinasi wisata"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <RecenterMap center={center} location={location} />
        <SelectMapPoint onLocationSelect={onLocationSelect} />
        {location && (
          <Marker position={[location.latitude, location.longitude]} icon={tourismLocationIcon} />
        )}
      </MapContainer>
    </div>
  );
}
