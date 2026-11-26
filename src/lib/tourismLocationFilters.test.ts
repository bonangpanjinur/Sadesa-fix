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
    expect(provinces.regencies.map((option) => option.label)).toEqual([
      'Kabupaten Bandung · Jawa Barat',
      'Kabupaten Bogor · Jawa Barat',
      'Kabupaten Semarang · Jawa Tengah',
    ]);
    expect(provinces.districts).toEqual([]);
    expect(provinces.villages).toEqual([]);

    const regencies = getTourismLocationOptions(villages, tourismSpots, {
      ...emptySelection,
      province: 'Jawa Barat',
    });
    expect(regencies.regencies.map((option) => option.label)).toEqual(['Kabupaten Bandung', 'Kabupaten Bogor']);

    const bogorRegency = regencies.regencies.find((option) => option.label === 'Kabupaten Bogor');
    expect(bogorRegency).toBeDefined();
    const districts = getTourismLocationOptions(villages, tourismSpots, {
      ...emptySelection,
      province: 'Jawa Barat',
      regency: bogorRegency!.value,
    });
    expect(districts.districts.map((option) => option.label)).toEqual(['Ciawi · Kabupaten Bogor', 'Megamendung · Kabupaten Bogor']);

    const ciawiDistrict = districts.districts.find((option) => option.label.startsWith('Ciawi'));
    expect(ciawiDistrict).toBeDefined();
    const desa = getTourismLocationOptions(villages, tourismSpots, {
      ...emptySelection,
      province: 'Jawa Barat',
      regency: bogorRegency!.value,
      district: ciawiDistrict!.value,
    });
    expect(desa.villages.map((village) => village.id)).toEqual(['bogor-ciawi']);
  });

  it('filters by province, a directly selected city, district, or exact village', () => {
    const regencies = getTourismLocationOptions(villages, tourismSpots, emptySelection).regencies;
    const bogorRegency = regencies.find((option) => option.label.startsWith('Kabupaten Bogor'))!;
    const districts = getTourismLocationOptions(villages, tourismSpots, {
      ...emptySelection,
      regency: bogorRegency.value,
    }).districts;
    const ciawiDistrict = districts.find((option) => option.label.startsWith('Ciawi'))!;

    expect(filterTourismByLocation(tourismSpots, villages, {
      ...emptySelection,
      province: 'jawa barat',
    }).map((spot) => spot.villageId)).toEqual(['bogor-ciawi', 'bogor-mega', 'bandung-cileunyi']);

    expect(filterTourismByLocation(tourismSpots, villages, {
      ...emptySelection,
      regency: bogorRegency.value,
    }).map((spot) => spot.villageId)).toEqual(['bogor-ciawi', 'bogor-mega']);

    expect(filterTourismByLocation(tourismSpots, villages, {
      ...emptySelection,
      regency: bogorRegency.value,
      district: ciawiDistrict.value,
    }).map((spot) => spot.villageId)).toEqual(['bogor-ciawi']);

    expect(filterTourismByLocation(tourismSpots, villages, {
      ...emptySelection,
      villageId: 'semarang-ambarawa',
    }).map((spot) => spot.villageId)).toEqual(['semarang-ambarawa']);
  });

  it('keeps legacy desa without province searchable by regency and district', () => {
    const legacyVillage: Village = {
      id: 'raksasari',
      name: 'Raksasari',
      regency: 'Kabupaten Tasikmalaya',
      district: 'Taraju',
      description: '',
      image: '',
      isActive: true,
    };
    const legacyTourism: Tourism = {
      id: 'situ-cilangla',
      villageId: legacyVillage.id,
      villageName: legacyVillage.name,
      name: 'Situ Cilangla',
      description: '',
      image: '',
      locationLat: 0,
      locationLng: 0,
      waLink: '',
      facilities: [],
      isActive: true,
    };
    const legacyOptions = getTourismLocationOptions([legacyVillage], [legacyTourism], emptySelection);
    expect(legacyOptions.provinces).toEqual([]);
    expect(legacyOptions.regencies).toEqual([{
      value: '::kabupaten tasikmalaya',
      label: 'Kabupaten Tasikmalaya · Provinsi belum diisi',
    }]);

    const tarajuOption = getTourismLocationOptions([legacyVillage], [legacyTourism], {
      ...emptySelection,
      regency: legacyOptions.regencies[0].value,
    }).districts[0];
    expect(tarajuOption.label).toBe('Taraju · Kabupaten Tasikmalaya');
    expect(filterTourismByLocation([legacyTourism], [legacyVillage], {
      ...emptySelection,
      regency: legacyOptions.regencies[0].value,
      district: tarajuOption.value,
    })).toEqual([legacyTourism]);
  });
});
