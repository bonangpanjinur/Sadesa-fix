import type { Tourism, Village } from '@/types';

export interface TourismLocationSelection {
  province: string;
  /** Stable composite key of province + regency; allows disambiguation when browsing all provinces. */
  regency: string;
  /** Stable composite key of province + regency + district. */
  district: string;
  villageId: string;
}

export interface TourismLocationOption {
  value: string;
  label: string;
}

export interface TourismLocationOptions {
  provinces: string[];
  regencies: TourismLocationOption[];
  districts: TourismLocationOption[];
  villages: Village[];
}

function normalizeLocation(value: string | null | undefined) {
  return (value || '').trim().normalize('NFKC').toLocaleLowerCase('id');
}

function getRegencyKey(village: Village) {
  return `${normalizeLocation(village.province)}::${normalizeLocation(village.regency)}`;
}

function getDistrictKey(village: Village) {
  return `${getRegencyKey(village)}::${normalizeLocation(village.district)}`;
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

function uniqueLocationOptions(
  villages: Village[],
  keyFor: (village: Village) => string,
  labelFor: (village: Village) => string,
): TourismLocationOption[] {
  const unique = new Map<string, string>();
  villages.forEach((village) => {
    const value = keyFor(village);
    const label = (labelFor(village) || '').trim();
    if (value && label && !unique.has(value)) unique.set(value, label);
  });
  return Array.from(unique, ([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'id'));
}

function matchesLocation(village: Village, selection: TourismLocationSelection) {
  if (selection.province && normalizeLocation(village.province) !== normalizeLocation(selection.province)) return false;
  if (selection.regency && getRegencyKey(village) !== selection.regency) return false;
  if (selection.district && getDistrictKey(village) !== selection.district) return false;
  if (selection.villageId && village.id !== selection.villageId) return false;
  return true;
}

/** Build searchable options from villages with destinations; legacy rows can omit province. */
export function getTourismLocationOptions(
  villages: Village[],
  tourismSpots: Tourism[],
  selection: TourismLocationSelection,
): TourismLocationOptions {
  const destinationVillageIds = new Set(tourismSpots.map((spot) => spot.villageId));
  const destinationVillages = villages.filter((village) => (
    destinationVillageIds.has(village.id)
    && Boolean(village.regency?.trim())
  ));
  const province = normalizeLocation(selection.province);
  const provinceVillages = province
    ? destinationVillages.filter((village) => normalizeLocation(village.province) === province)
    : destinationVillages;
  const regencyVillages = selection.regency
    ? destinationVillages.filter((village) => getRegencyKey(village) === selection.regency)
    : [];
  const districtVillages = selection.district
    ? regencyVillages.filter((village) => getDistrictKey(village) === selection.district)
    : [];

  return {
    provinces: uniqueSorted(destinationVillages.map((village) => village.province)),
    regencies: uniqueLocationOptions(
      provinceVillages,
      getRegencyKey,
      (village) => province
        ? village.regency
        : `${village.regency}${village.province?.trim() ? ` · ${village.province.trim()}` : ' · Provinsi belum diisi'}`,
    ),
    districts: selection.regency
      ? uniqueLocationOptions(
        regencyVillages.filter((village) => Boolean(village.district?.trim())),
        getDistrictKey,
        (village) => `${village.district.trim()} · ${village.regency.trim()}`,
      )
      : [],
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
