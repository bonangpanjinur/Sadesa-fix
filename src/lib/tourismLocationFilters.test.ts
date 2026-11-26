import { describe, expect, it } from 'vitest';
import type { Tourism, Village } from '@/types';
import { filterTourismByLocation, getTourismLocationOptions } from './tourismLocationFilters';

const villages: Village[] = [
  { id: 'bogor-ciawi', name: 'Desa Ciawi', province: 'Jawa Barat', regency: 'Kabupaten Bogor', district: 'Ciawi', subdistrict: 'Ciawi', description: '', image: '', isActive: true },
  { id: 'bogor-mega', name: 'Desa Megamendung', province: 'Jawa Barat', regency: 'Kabupaten Bogor', district: 'Megamendung', subdistrict: 'Cipayung', description: '', image: '', isActive: true },
  { id: 'bandung-cileunyi', name: 'Desa Cileunyi', province: 'Jawa Barat', regency: 'Kabupaten Bandung', district: 'Cileunyi', subdistrict: 'Cileunyi Wetan', description: '', image: '', isActive: true },
  { id: 'semarang-ambarawa', name: 'Desa Ambarawa', province: 'Jawa Tengah', regency: 'Kabupaten Semarang', district: 'Ambarawa', subdistrict: 'Kupang', description: '', image: '', isActive: true },
  { id: 'without-tourism', name: 'Desa Tanpa Wisata', province: 'Jawa Barat', regency: 'Kabupaten Bogor', district: 'Ciawi', subdistrict: 'Banjarsari', description: '', image: '', isActive: true },
];

const tourismSpots: Tourism[] = villages.slice(0, 4).map((village, index) => ({
  id: `tourism-${index + 1}`,
  villageId: village.id,
  villageName: village.name,
  name: `Wisata ${village.name}`,
  description: '',
  image: '',
  locationLat: 0,
  locationLng: 0,
  waLink: '',
  facilities: [],
  isActive: true,
}));

const emptySelection = { province: '', regency: '', district: '', villageId: '' };

describe('tourism location filters', () => {
  it('offers location choices progressively and only for villages with destinations', () => {
    const provinces = getTourismLocationOptions(villages, tourismSpots, emptySelection);
    expect(provinces.provinces).toEqual(['Jawa Barat', 'Jawa Tengah']);
    expect(provinces.regencies).toEqual([]);
    expect(provinces.districts).toEqual([]);
    expect(provinces.villages).toEqual([]);

    const regencies = getTourismLocationOptions(villages, tourismSpots, {
      ...emptySelection,
      province: 'Jawa Barat',
    });
    expect(regencies.regencies).toEqual(['Kabupaten Bandung', 'Kabupaten Bogor']);

    const districts = getTourismLocationOptions(villages, tourismSpots, {
      ...emptySelection,
      province: 'Jawa Barat',
      regency: 'Kabupaten Bogor',
    });
    expect(districts.districts).toEqual(['Ciawi', 'Megamendung']);

    const desa = getTourismLocationOptions(villages, tourismSpots, {
      ...emptySelection,
      province: 'Jawa Barat',
      regency: 'Kabupaten Bogor',
      district: 'Ciawi',
    });
    expect(desa.villages.map((village) => village.id)).toEqual(['bogor-ciawi']);
  });

  it('filters destinations by province, regency, district, or exact village', () => {
    expect(filterTourismByLocation(tourismSpots, villages, {
      ...emptySelection,
      province: 'jawa barat',
    }).map((spot) => spot.villageId)).toEqual(['bogor-ciawi', 'bogor-mega', 'bandung-cileunyi']);

    expect(filterTourismByLocation(tourismSpots, villages, {
      ...emptySelection,
      province: 'Jawa Barat',
      regency: 'Kabupaten Bogor',
    }).map((spot) => spot.villageId)).toEqual(['bogor-ciawi', 'bogor-mega']);

    expect(filterTourismByLocation(tourismSpots, villages, {
      ...emptySelection,
      province: 'Jawa Barat',
      regency: 'Kabupaten Bogor',
      district: 'Ciawi',
    }).map((spot) => spot.villageId)).toEqual(['bogor-ciawi']);

    expect(filterTourismByLocation(tourismSpots, villages, {
      ...emptySelection,
      villageId: 'semarang-ambarawa',
    }).map((spot) => spot.villageId)).toEqual(['semarang-ambarawa']);
  });
});
