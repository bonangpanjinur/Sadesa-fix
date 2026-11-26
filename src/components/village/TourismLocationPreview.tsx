interface TourismLocationPreviewProps {
  latitude: number;
  longitude: number;
  name: string;
}

function getOpenStreetMapEmbedUrl(latitude: number, longitude: number): string | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  if (latitude === 0 && longitude === 0) return null;

  const padding = 0.008;
  const bounds = [
    Math.max(-180, longitude - padding),
    Math.max(-90, latitude - padding),
    Math.min(180, longitude + padding),
    Math.min(90, latitude + padding),
  ].join(',');
  const params = new URLSearchParams({
    bbox: bounds,
    layer: 'mapnik',
    marker: `${latitude},${longitude}`,
  });

  return `https://www.openstreetmap.org/export/embed.html?${params.toString()}`;
}

export function TourismLocationPreview({ latitude, longitude, name }: TourismLocationPreviewProps) {
  const mapUrl = getOpenStreetMapEmbedUrl(latitude, longitude);
  if (!mapUrl) return null;

  return (
    <div className="mt-4 overflow-hidden rounded-2xl border border-[#d5e2d0] bg-white shadow-sm">
      <iframe
        title={`Peta lokasi ${name}`}
        src={mapUrl}
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
        className="block h-[220px] w-full border-0 sm:h-[260px]"
      />
      <div className="border-t border-[#edf1ea] px-3 py-2 text-[11px] text-[#718077]">
        Peta © OpenStreetMap contributors
      </div>
    </div>
  );
}
