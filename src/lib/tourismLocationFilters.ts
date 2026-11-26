import type { Tourism, Village } from '@/types';

export interface TourismLocationSelection {
  province: string;
  regency: string;
  district: string;
  villageId: string;
}

export interface TourismLocationOptions {
  provinces: string[];
  regencies: string[];
  districts: string[];
  villages: Village[];
}

function normalizeLocation(value: string | null | undefined) {
  return (value || '').trim().normalize('NFKC').toLocaleLowerCase('id');
}

function uniqueSorted(values: Array<string | null | undefined>) {
  const unique = new Map<string, string>();
  values.forEach((value) => {
    const label = (value || '').trim();
    const key = normalizeLocation(label);
    if (key && !unique.has(key)) unique.set(key, label);
  });
  return Array.from(unique.values()).sort((a, b) => a.localeCompare(b, 'id'));
}

function matchesLocation(village: Village, selection: TourismLocationSelection) {
  if (selection.province && normalizeLocation(village.province) !== normalizeLocation(selection.province)) return false;
  if (selection.regency && normalizeLocation(village.regency) !== normalizeLocation(selection.regency)) return false;
  if (selection.district && normalizeLocation(village.district) !== normalizeLocation(selection.district)) return false;
  if (selection.villageId && village.id !== selection.villageId) return false;
  return true;
}

/** Build searchable filter choices only from villages that host a published destination. */
export function getTourismLocationOptions(
  villages: Village[],
  tourismSpots: Tourism[],
  selection: TourismLocationSelection,
): TourismLocationOptions {
  const destinationVillageIds = new Set(tourismSpots.map((spot) => spot.villageId));
  const destinationVillages = villages.filter((village) => (
    destinationVillageIds.has(village.id)
    && Boolean(village.province?.trim())
    && Boolean(village.regency?.trim())
    && Boolean(village.district?.trim())
  ));
  const province = normalizeLocation(selection.province);
  const regency = normalizeLocation(selection.regency);
  const district = normalizeLocation(selection.district);

  const provinceVillages = province
    ? destinationVillages.filter((village) => normalizeLocation(village.province) === province)
    : destinationVillages;
  const regencyVillages = regency
    ? provinceVillages.filter((village) => normalizeLocation(village.regency) === regency)
    : provinceVillages;
  const districtVillages = district
    ? regencyVillages.filter((village) => normalizeLocation(village.district) === district)
    : regencyVillages;

  return {
    provinces: uniqueSorted(destinationVillages.map((village) => village.province)),
    regencies: selection.province ? uniqueSorted(provinceVillages.map((village) => village.regency)) : [],
    districts: selection.regency ? uniqueSorted(regencyVillages.map((village) => village.district)) : [],
    villages: selection.district
      ? districtVillages.sort((a, b) => a.name.localeCompare(b.name, 'id'))
      : [],
  };
}

/** Keep list and map results aligned for province, regency, district and village selections. */
export function filterTourismByLocation(
  tourismSpots: Tourism[],
  villages: Village[],
  selection: TourismLocationSelection,
) {
  if (!selection.province && !selection.regency && !selection.district && !selection.villageId) {
    return tourismSpots;
  }

  const villageById = new Map(villages.map((village) => [village.id, village]));
  return tourismSpots.filter((spot) => {
    const village = villageById.get(spot.villageId);
    return Boolean(village && matchesLocation(village, selection));
  });
}
