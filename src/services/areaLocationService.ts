import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cacheAreaPlacesList,
  cacheAreasList,
  cacheUserLocation,
  enqueueOfflineOperation,
  getCachedAreaPlacesList,
  getCachedAreasList,
  getCachedUserLocation,
  setLastSyncTime,
} from '../lib/offlineDb';
import type {
  AdenArea,
  AreaPlace,
  AreaPlaceCategory,
  LatLngPoint,
  LocationSource,
  UserLocationRecord,
  UserProfile,
} from '../types';
import { sanitizeString, writeAuditLog } from './userService';

// Helper to build a clean hexagonal boundary polygon around a center coordinate
export function buildPolygonAroundCenter(
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
  sides = 6
): LatLngPoint[] {
  const latDegPerMeter = 1 / 111320;
  const lngDegPerMeter = 1 / (111320 * Math.cos((centerLat * Math.PI) / 180));
  const points: LatLngPoint[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (2 * Math.PI * i) / sides;
    points.push({
      lat: Number((centerLat + radiusMeters * latDegPerMeter * Math.sin(angle)).toFixed(6)),
      lng: Number((centerLng + radiusMeters * lngDegPerMeter * Math.cos(angle)).toFixed(6)),
    });
  }
  return points;
}

export const DEFAULT_ADEN_AREAS_CATALOG: Omit<
  AdenArea,
  'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>[] = [
  {
    id: 'al-tawahi',
    name: 'التواهي',
    nameEn: 'Al-Tawahi',
    city: 'عدن',
    description: 'مديرية التواهي، جولد مور، والميناء السياحي غرب شبه جزيرة عدن.',
    centerLat: 12.7855,
    centerLng: 44.9912,
    radiusMeters: 2100,
    boundaryPoints: [
      { lat: 12.796, lng: 44.972 },
      { lat: 12.798, lng: 45.004 },
      { lat: 12.781, lng: 45.007 },
      { lat: 12.769, lng: 44.991 },
      { lat: 12.774, lng: 44.971 },
    ],
    color: '#0B4F4A',
    isActive: true,
  },
  {
    id: 'al-mualla',
    name: 'المعلا',
    nameEn: 'Al-Mualla',
    city: 'عدن',
    description: 'مديرية المعلا والشارع الرئيسي وميناء الحاويات التجاري.',
    centerLat: 12.7903,
    centerLng: 45.0185,
    radiusMeters: 1600,
    boundaryPoints: [
      { lat: 12.799, lng: 45.005 },
      { lat: 12.801, lng: 45.028 },
      { lat: 12.784, lng: 45.029 },
      { lat: 12.782, lng: 45.008 },
    ],
    color: '#0F766E',
    isActive: true,
  },
  {
    id: 'crater',
    name: 'كريتر',
    nameEn: 'Crater (Sirah)',
    city: 'عدن',
    description: 'مدينة عدن التاريخية (صيرة)، السوق المركزي، والعيدروس.',
    centerLat: 12.7768,
    centerLng: 45.0365,
    radiusMeters: 1900,
    boundaryPoints: [
      { lat: 12.791, lng: 45.029 },
      { lat: 12.788, lng: 45.049 },
      { lat: 12.768, lng: 45.047 },
      { lat: 12.765, lng: 45.028 },
    ],
    color: '#B45309',
    isActive: true,
  },
  {
    id: 'khormaksar',
    name: 'خور مكسر',
    nameEn: 'Khormaksar',
    city: 'عدن',
    description: 'مديرية خور مكسر، مطار عدن الدولي، وساحل أبين.',
    centerLat: 12.8165,
    centerLng: 45.0332,
    radiusMeters: 2800,
    boundaryPoints: [
      { lat: 12.842, lng: 45.018 },
      { lat: 12.844, lng: 45.048 },
      { lat: 12.799, lng: 45.045 },
      { lat: 12.801, lng: 45.018 },
    ],
    color: '#0369A1',
    isActive: true,
  },
  {
    id: 'al-mansoura',
    name: 'المنصورة',
    nameEn: 'Al-Mansoura',
    city: 'عدن',
    description: 'مديرية المنصورة، جولة كالتكس، وشارع التسعين.',
    centerLat: 12.8533,
    centerLng: 44.9724,
    radiusMeters: 2900,
    boundaryPoints: [
      { lat: 12.872, lng: 44.953 },
      { lat: 12.871, lng: 44.991 },
      { lat: 12.838, lng: 44.993 },
      { lat: 12.839, lng: 44.952 },
    ],
    color: '#1D4ED8',
    isActive: true,
  },
  {
    id: 'sheikh-othman',
    name: 'الشيخ عثمان',
    nameEn: 'Al-Sheikh Othman',
    city: 'عدن',
    description: 'مديرية الشيخ عثمان، الفرزة المركزية، والممدارة.',
    centerLat: 12.878,
    centerLng: 44.9802,
    radiusMeters: 2700,
    boundaryPoints: [
      { lat: 12.898, lng: 44.962 },
      { lat: 12.897, lng: 45.004 },
      { lat: 12.872, lng: 45.002 },
      { lat: 12.873, lng: 44.961 },
    ],
    color: '#6D28D9',
    isActive: true,
  },
  {
    id: 'dar-saad',
    name: 'دار سعد',
    nameEn: 'Dar Saad',
    city: 'عدن',
    description: 'مديرية دار سعد، البوابة الشمالية لمدينة عدن، والبساتين.',
    centerLat: 12.9125,
    centerLng: 44.9688,
    radiusMeters: 3000,
    boundaryPoints: [
      { lat: 12.936, lng: 44.948 },
      { lat: 12.935, lng: 44.991 },
      { lat: 12.899, lng: 44.99 },
      { lat: 12.899, lng: 44.949 },
    ],
    color: '#047857',
    isActive: true,
  },
  {
    id: 'al-buraiqeh',
    name: 'البريقة',
    nameEn: 'Al-Buraiqeh',
    city: 'عدن',
    description: 'مديرية البريقة، عدن الصغرى، والشعب وإنماء.',
    centerLat: 12.7685,
    centerLng: 44.872,
    radiusMeters: 4200,
    boundaryPoints: [
      { lat: 12.805, lng: 44.835 },
      { lat: 12.804, lng: 44.918 },
      { lat: 12.742, lng: 44.912 },
      { lat: 12.742, lng: 44.835 },
    ],
    color: '#BE123C',
    isActive: true,
  },
];

export const DEFAULT_ADEN_PLACES_CATALOG: Omit<
  AreaPlace,
  'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>[] = [
  // التواهي
  {
    id: 'tawahi-gold-mohur',
    areaId: 'al-tawahi',
    areaName: 'التواهي',
    name: 'جولد مور (الساحل الذهبي)',
    category: 'branch',
    description: 'ساحل ومنتجع جولد مور السياحي غرب التواهي.',
    lat: 12.7712,
    lng: 44.9785,
    isActive: true,
  },
  {
    id: 'tawahi-al-qaloua',
    areaId: 'al-tawahi',
    areaName: 'التواهي',
    name: 'القلوعة',
    category: 'branch',
    description: 'حي القلوعة والمدخل الشرقي للتواهي باتجاه المعلا.',
    lat: 12.7892,
    lng: 45.0045,
    isActive: true,
  },
  {
    id: 'tawahi-al-fath',
    areaId: 'al-tawahi',
    areaName: 'التواهي',
    name: 'الفتح',
    category: 'branch',
    description: 'حي الفتح المطل على خليج التواهي.',
    lat: 12.7795,
    lng: 44.9825,
    isActive: true,
  },
  {
    id: 'tawahi-bengsar',
    areaId: 'al-tawahi',
    areaName: 'التواهي',
    name: 'البنجسار',
    category: 'branch',
    description: 'حي البنجسار التجاري وشارع الفنادق بالتواهي.',
    lat: 12.7865,
    lng: 44.9875,
    isActive: true,
  },
  {
    id: 'tawahi-clock-tower',
    areaId: 'al-tawahi',
    areaName: 'التواهي',
    name: 'ساعة التواهي (بيج بن عدن)',
    category: 'landmark',
    description: 'برج الساعة التاريخي الشهير فوق هضبة التواهي.',
    lat: 12.7888,
    lng: 44.9852,
    isActive: true,
  },
  {
    id: 'tawahi-tourist-port',
    areaId: 'al-tawahi',
    areaName: 'التواهي',
    name: 'الميناء السياحي والرصيف',
    category: 'station',
    description: 'رصيف ميناء التواهي وموقف باصات التواهي الرئيسي.',
    lat: 12.7898,
    lng: 44.9815,
    isActive: true,
  },
  {
    id: 'tawahi-victoria-park',
    areaId: 'al-tawahi',
    areaName: 'التواهي',
    name: 'حديقة التواهي (فكتوريا)',
    category: 'landmark',
    description: 'الحديقة العامة وسط التواهي قرب الكورنيش.',
    lat: 12.7852,
    lng: 44.9858,
    isActive: true,
  },
  {
    id: 'tawahi-hojaif',
    areaId: 'al-tawahi',
    areaName: 'التواهي',
    name: 'حجيف وبوابة التواهي',
    category: 'street',
    description: 'طريق حجيف الرابط بين التواهي والمعلا.',
    lat: 12.7928,
    lng: 45.0022,
    isActive: true,
  },

  // المعلا
  {
    id: 'mualla-main-street',
    areaId: 'al-mualla',
    areaName: 'المعلا',
    name: 'الشارع الرئيسي (المعلا)',
    category: 'street',
    description: 'شارع المعلا الرئيسي والمباني التجارية.',
    lat: 12.7903,
    lng: 45.0185,
    isActive: true,
  },
  {
    id: 'mualla-dakka',
    areaId: 'al-mualla',
    areaName: 'المعلا',
    name: 'الدكة',
    category: 'branch',
    description: 'حي الدكة ومجمع المعلا.',
    lat: 12.7932,
    lng: 45.0155,
    isActive: true,
  },
  {
    id: 'mualla-castro',
    areaId: 'al-mualla',
    areaName: 'المعلا',
    name: 'كاسترو',
    category: 'branch',
    description: 'حي كاسترو في المعلا.',
    lat: 12.7868,
    lng: 45.0215,
    isActive: true,
  },
  {
    id: 'mualla-hafoun',
    areaId: 'al-mualla',
    areaName: 'المعلا',
    name: 'حافون',
    category: 'branch',
    description: 'حي حافون باتجاه العقبة المؤدية لكريتر.',
    lat: 12.7878,
    lng: 45.0255,
    isActive: true,
  },
  {
    id: 'mualla-port',
    areaId: 'al-mualla',
    areaName: 'المعلا',
    name: 'ميناء المعلا للحاويات',
    category: 'landmark',
    description: 'البوابة الرئيسية لميناء المعلا البحري.',
    lat: 12.7955,
    lng: 45.0165,
    isActive: true,
  },

  // كريتر
  {
    id: 'crater-central-market',
    areaId: 'crater',
    areaName: 'كريتر',
    name: 'السوق المركزي (البزاز)',
    category: 'landmark',
    description: 'قلب السوق التجاري وسط مدينة كريتر.',
    lat: 12.7768,
    lng: 45.0365,
    isActive: true,
  },
  {
    id: 'crater-sira',
    areaId: 'crater',
    areaName: 'كريتر',
    name: 'قلعة صيرة وساحل صيرة',
    category: 'landmark',
    description: 'قلعة صيرة التاريخية والمطاعم الساحلية.',
    lat: 12.7795,
    lng: 45.0485,
    isActive: true,
  },
  {
    id: 'crater-aidaroos',
    areaId: 'crater',
    areaName: 'كريتر',
    name: 'حي العيدروس',
    category: 'branch',
    description: 'حي العيدروس ومسجد العيدروس غرب كريتر.',
    lat: 12.7718,
    lng: 45.0315,
    isActive: true,
  },
  {
    id: 'crater-tanks',
    areaId: 'crater',
    areaName: 'كريتر',
    name: 'صهاريج عدن (الطويلة)',
    category: 'landmark',
    description: 'صهاريج عدن الأثرية في وادي الطويلة.',
    lat: 12.7688,
    lng: 45.0312,
    isActive: true,
  },
  {
    id: 'crater-arwa-st',
    areaId: 'crater',
    areaName: 'كريتر',
    name: 'شارع أروى',
    category: 'street',
    description: 'شارع الملكة أروى التجاري وسط كريتر.',
    lat: 12.7762,
    lng: 45.0388,
    isActive: true,
  },
  {
    id: 'crater-al-qatee',
    areaId: 'crater',
    areaName: 'كريتر',
    name: 'القطيع',
    category: 'branch',
    description: 'حي القطيع السكني وسط كريتر.',
    lat: 12.7752,
    lng: 45.0415,
    isActive: true,
  },

  // خور مكسر
  {
    id: 'khor-airport',
    areaId: 'khormaksar',
    areaName: 'خور مكسر',
    name: 'مطار عدن الدولي',
    category: 'landmark',
    description: 'صالة المسافرين ومواقف مطار عدن الدولي.',
    lat: 12.8295,
    lng: 45.0288,
    isActive: true,
  },
  {
    id: 'khor-abyan-beach',
    areaId: 'khormaksar',
    areaName: 'خور مكسر',
    name: 'ساحل أبين',
    category: 'street',
    description: 'الكورنيش البحري على امتداد ساحل أبين.',
    lat: 12.8185,
    lng: 45.0435,
    isActive: true,
  },
  {
    id: 'khor-university',
    areaId: 'khormaksar',
    areaName: 'خور مكسر',
    name: 'كليات جامعة عدن (خور مكسر)',
    category: 'landmark',
    description: 'كلية الطب والآداب والتربية في خور مكسر.',
    lat: 12.8112,
    lng: 45.0305,
    isActive: true,
  },
  {
    id: 'khor-jumhuriya-hosp',
    areaId: 'khormaksar',
    areaName: 'خور مكسر',
    name: 'مستشفى الجمهورية التعليمي',
    category: 'landmark',
    description: 'مستشفى الجمهورية في خور مكسر.',
    lat: 12.8058,
    lng: 45.0328,
    isActive: true,
  },
  {
    id: 'khor-areesha',
    areaId: 'khormaksar',
    areaName: 'خور مكسر',
    name: 'العريش',
    category: 'branch',
    description: 'منطقة العريش شرق خور مكسر.',
    lat: 12.8385,
    lng: 45.0392,
    isActive: true,
  },
  {
    id: 'khor-al-arood',
    areaId: 'khormaksar',
    areaName: 'خور مكسر',
    name: 'ساحة العروض',
    category: 'station',
    description: 'ساحة العروض وجولة الثقافة في خور مكسر.',
    lat: 12.8152,
    lng: 45.0365,
    isActive: true,
  },

  // المنصورة
  {
    id: 'mansoura-caltex',
    areaId: 'al-mansoura',
    areaName: 'المنصورة',
    name: 'جولة كالتكس',
    category: 'station',
    description: 'التقاطع الرئيسي الرابط بين المنصورة وخور مكسر والبريقة.',
    lat: 12.8425,
    lng: 44.9885,
    isActive: true,
  },
  {
    id: 'mansoura-90-street',
    areaId: 'al-mansoura',
    areaName: 'المنصورة',
    name: 'شارع التسعين',
    category: 'street',
    description: 'شارع التسعين الحيوي والمستشفيات والمولات.',
    lat: 12.8595,
    lng: 44.9702,
    isActive: true,
  },
  {
    id: 'mansoura-rimi',
    areaId: 'al-mansoura',
    areaName: 'المنصورة',
    name: 'حي ريمي',
    category: 'branch',
    description: 'حي ريمي بالمنصورة.',
    lat: 12.8512,
    lng: 44.9785,
    isActive: true,
  },
  {
    id: 'mansoura-cairo',
    areaId: 'al-mansoura',
    areaName: 'المنصورة',
    name: 'حي القاهرة',
    category: 'branch',
    description: 'حي القاهرة والشارع الرئيسي بالمنصورة.',
    lat: 12.8565,
    lng: 44.9742,
    isActive: true,
  },
  {
    id: 'mansoura-kabota',
    areaId: 'al-mansoura',
    areaName: 'المنصورة',
    name: 'كابوتا',
    category: 'branch',
    description: 'منطقة كابوتا وشارع الخمسين غرب المنصورة.',
    lat: 12.8455,
    lng: 44.9565,
    isActive: true,
  },

  // الشيخ عثمان
  {
    id: 'sheikh-central-station',
    areaId: 'sheikh-othman',
    areaName: 'الشيخ عثمان',
    name: 'الفرزة المركزية والسوق',
    category: 'station',
    description: 'محطة تجمع الباصات وسوق الشيخ عثمان العام.',
    lat: 12.8782,
    lng: 44.9802,
    isActive: true,
  },
  {
    id: 'sheikh-memdarah',
    areaId: 'sheikh-othman',
    areaName: 'الشيخ عثمان',
    name: 'الممدارة',
    category: 'branch',
    description: 'حي الممدارة شرق الشيخ عثمان.',
    lat: 12.8885,
    lng: 45.0012,
    isActive: true,
  },
  {
    id: 'sheikh-al-hashimi',
    areaId: 'sheikh-othman',
    areaName: 'الشيخ عثمان',
    name: 'حي الهاشمي',
    category: 'branch',
    description: 'جولة وحي الهاشمي بالشيخ عثمان.',
    lat: 12.8755,
    lng: 44.9845,
    isActive: true,
  },
  {
    id: 'sheikh-abdulqawi',
    areaId: 'sheikh-othman',
    areaName: 'الشيخ عثمان',
    name: 'حي عبدالقوي',
    category: 'branch',
    description: 'حي عبدالقوي شمال الشيخ عثمان.',
    lat: 12.8835,
    lng: 44.9765,
    isActive: true,
  },
  {
    id: 'sheikh-al-saila',
    areaId: 'sheikh-othman',
    areaName: 'الشيخ عثمان',
    name: 'السيلة',
    category: 'street',
    description: 'شارع وسوق السيلة في الشيخ عثمان.',
    lat: 12.8772,
    lng: 44.9775,
    isActive: true,
  },

  // دار سعد
  {
    id: 'darsaad-safina',
    areaId: 'dar-saad',
    areaName: 'دار سعد',
    name: 'جولة السفينة (دار سعد)',
    category: 'station',
    description: 'جولة السفينة والخط العام شمال عدن.',
    lat: 12.9055,
    lng: 44.9685,
    isActive: true,
  },
  {
    id: 'darsaad-basateen',
    areaId: 'dar-saad',
    areaName: 'دار سعد',
    name: 'البساتين',
    category: 'branch',
    description: 'منطقة البساتين السكنية في دار سعد.',
    lat: 12.9185,
    lng: 44.9775,
    isActive: true,
  },
  {
    id: 'darsaad-lahoum',
    areaId: 'dar-saad',
    areaName: 'دار سعد',
    name: 'اللحوم',
    category: 'branch',
    description: 'منطقة اللحوم شرق دار سعد.',
    lat: 12.9145,
    lng: 44.9835,
    isActive: true,
  },
  {
    id: 'darsaad-alkura',
    areaId: 'dar-saad',
    areaName: 'دار سعد',
    name: 'الكراع',
    category: 'station',
    description: 'جولة الكراع والبوابة الشمالية.',
    lat: 12.9265,
    lng: 44.9655,
    isActive: true,
  },

  // البريقة
  {
    id: 'buraiqeh-enma',
    areaId: 'al-buraiqeh',
    areaName: 'البريقة',
    name: 'مدينة إنماء',
    category: 'branch',
    description: 'مدينة إنماء السكنية والمرحلة الأولى والثانية.',
    lat: 12.8015,
    lng: 44.9112,
    isActive: true,
  },
  {
    id: 'buraiqeh-al-shaab',
    areaId: 'al-buraiqeh',
    areaName: 'البريقة',
    name: 'مدينة الشعب',
    category: 'branch',
    description: 'مدينة الشعب وكليات جامعة عدن غرباً.',
    lat: 12.7965,
    lng: 44.9015,
    isActive: true,
  },
  {
    id: 'buraiqeh-ghadeer',
    areaId: 'al-buraiqeh',
    areaName: 'البريقة',
    name: 'ساحل الغدير',
    category: 'landmark',
    description: 'ساحل الغدير السياحي في البريقة.',
    lat: 12.7485,
    lng: 44.8645,
    isActive: true,
  },
  {
    id: 'buraiqeh-refinery',
    areaId: 'al-buraiqeh',
    areaName: 'البريقة',
    name: 'مصفاة عدن والسوق',
    category: 'landmark',
    description: 'مركز البريقة التجاري ومصافي عدن.',
    lat: 12.7685,
    lng: 44.872,
    isActive: true,
  },
  {
    id: 'buraiqeh-salah-aldin',
    areaId: 'al-buraiqeh',
    areaName: 'البريقة',
    name: 'صلاح الدين',
    category: 'branch',
    description: 'منطقة صلاح الدين الساحلية غرب البريقة.',
    lat: 12.7585,
    lng: 44.8425,
    isActive: true,
  },
];

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export function isPointInPolygon(point: LatLngPoint, polygon: LatLngPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lat;
    const yi = polygon[i].lng;
    const xj = polygon[j].lat;
    const yj = polygon[j].lng;

    const intersect =
      yi > point.lng !== yj > point.lng &&
      point.lat < ((xj - xi) * (point.lng - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function findMatchingArea(
  lat: number,
  lng: number,
  areas: AdenArea[]
): { area: AdenArea | null; distanceKm: number | null } {
  const active = areas.filter((a) => a.isActive);
  if (active.length === 0) return { area: null, distanceKm: null };

  // First check exact polygon containment
  for (const area of active) {
    if (area.boundaryPoints.length >= 3 && isPointInPolygon({ lat, lng }, area.boundaryPoints)) {
      return {
        area,
        distanceKm: haversineDistanceKm(lat, lng, area.centerLat, area.centerLng),
      };
    }
  }

  // Fallback to nearest center within 15 km
  let best: AdenArea | null = null;
  let minKm = Infinity;
  for (const area of active) {
    const d = haversineDistanceKm(lat, lng, area.centerLat, area.centerLng);
    if (d < minKm) {
      minKm = d;
      best = area;
    }
  }
  if (best && minKm <= 15) {
    return { area: best, distanceKm: minKm };
  }
  return { area: null, distanceKm: null };
}

export async function fetchAreas(): Promise<AdenArea[]> {
  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedAreasList();
    if (cached.length > 0) return cached;
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })) as unknown as AdenArea[];
  }

  const path = 'areas';
  try {
    const q = query(collection(db, path), orderBy('name', 'asc'), limit(100));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as AdenArea);
    await cacheAreasList(list);
    await setLastSyncTime(new Date().toISOString());
    return list;
  } catch (_error) {
    const cached = await getCachedAreasList();
    if (cached.length > 0) return cached;
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })) as unknown as AdenArea[];
  }
}

export async function seedDefaultAdenAreas(actor: UserProfile): Promise<AdenArea[]> {
  const batch = writeBatch(db);
  const createdList: AdenArea[] = [];
  const existing = await fetchAreas();
  const existingIds = new Set(existing.map((a) => a.id));

  let addedCount = 0;
  for (const tpl of DEFAULT_ADEN_AREAS_CATALOG) {
    if (existingIds.has(tpl.id)) continue;
    addedCount += 1;
    const area: AdenArea = {
      ...tpl,
      createdBy: actor.uid,
      updatedBy: actor.uid,
    };
    batch.set(doc(db, 'areas', tpl.id), {
      ...area,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    createdList.push(area);
  }

  if (addedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'areas');
    }

    await writeAuditLog({
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole: actor.role,
      actionType: 'areas_seeded',
      targetType: 'area',
      targetId: 'aden_districts',
      previousValue: `${existing.length} مناطق`,
      newValue: `تمت إضافة ${addedCount} مناطق رئيسية لمدينة عدن`,
    });
  }

  return fetchAreas();
}

export function slugifyAreaId(nameEn: string, fallbackName: string): string {
  const base = (nameEn || fallbackName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (base.length >= 2) return base.slice(0, 48);
  return `area-${Date.now()}`;
}

export async function saveArea(
  actor: UserProfile,
  input: {
    id: string;
    name: string;
    nameEn: string;
    city: string;
    description: string;
    centerLat: number;
    centerLng: number;
    boundaryPoints: LatLngPoint[];
    radiusMeters: number;
    color: string;
    isActive: boolean;
  },
  isNew: boolean
): Promise<AdenArea> {
  const cleanName = sanitizeString(input.name, 80);
  if (cleanName.length < 2) throw new Error('اسم المنطقة يجب أن لا يقل عن حرفين.');
  if (input.centerLat < -90 || input.centerLat > 90 || input.centerLng < -180 || input.centerLng > 180) {
    throw new Error('إحداثيات المنطقة غير صالحة.');
  }

  const areaId = isNew
    ? slugifyAreaId(input.nameEn, cleanName)
    : sanitizeString(input.id, 64);

  const points =
    input.boundaryPoints.length >= 3
      ? input.boundaryPoints.slice(0, 30)
      : buildPolygonAroundCenter(input.centerLat, input.centerLng, input.radiusMeters);

  const path = `areas/${areaId}`;
  const existingDoc = isNew ? null : await getDoc(doc(db, 'areas', areaId));
  const createdBy =
    existingDoc && existingDoc.exists() ? (existingDoc.data().createdBy as string) : actor.uid;

  const payload: AdenArea = {
    id: areaId,
    name: cleanName,
    nameEn: sanitizeString(input.nameEn, 80),
    city: sanitizeString(input.city, 60) || 'عدن',
    description: sanitizeString(input.description, 300),
    centerLat: Number(input.centerLat.toFixed(6)),
    centerLng: Number(input.centerLng.toFixed(6)),
    boundaryPoints: points,
    radiusMeters: Math.max(100, Math.min(50000, Math.round(input.radiusMeters))),
    color: sanitizeString(input.color, 20) || '#0B4F4A',
    isActive: input.isActive,
    createdBy,
    updatedBy: actor.uid,
  };

  try {
    await setDoc(doc(db, 'areas', areaId), {
      ...payload,
      createdAt:
        existingDoc && existingDoc.exists() ? existingDoc.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: isNew ? 'area_created' : 'area_updated',
    targetType: 'area',
    targetId: areaId,
    previousValue: existingDoc?.exists() ? String(existingDoc.data().name) : '',
    newValue: `${payload.name} (${payload.centerLat}, ${payload.centerLng})`,
  });

  return payload;
}

export async function deleteArea(actor: UserProfile, area: AdenArea): Promise<void> {
  const path = `areas/${area.id}`;
  try {
    await deleteDoc(doc(db, 'areas', area.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'area_deleted',
    targetType: 'area',
    targetId: area.id,
    previousValue: `${area.name} (${area.centerLat}, ${area.centerLng})`,
    newValue: 'deleted',
  });
}

// --- Area Places (Branches, Streets, Landmarks, Stations) ---

export async function fetchAreaPlaces(): Promise<AreaPlace[]> {
  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedAreaPlacesList();
    if (cached.length > 0) return cached;
    return DEFAULT_ADEN_PLACES_CATALOG.map((p) => ({
      ...p,
      createdBy: 'system',
      updatedBy: 'system',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })) as unknown as AreaPlace[];
  }

  const path = 'area_places';
  try {
    const q = query(collection(db, path), orderBy('name', 'asc'), limit(300));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as AreaPlace);
    await cacheAreaPlacesList(list);
    await setLastSyncTime(new Date().toISOString());
    return list;
  } catch (_error) {
    const cached = await getCachedAreaPlacesList();
    if (cached.length > 0) return cached;
    return DEFAULT_ADEN_PLACES_CATALOG.map((p) => ({
      ...p,
      createdBy: 'system',
      updatedBy: 'system',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })) as unknown as AreaPlace[];
  }
}

export function getEffectivePlacesForArea(
  areaId: string,
  storedPlaces: AreaPlace[]
): AreaPlace[] {
  const fromDb = storedPlaces.filter((p) => p.areaId === areaId && p.isActive);
  if (fromDb.length > 0) return fromDb;
  return DEFAULT_ADEN_PLACES_CATALOG.filter((p) => p.areaId === areaId && p.isActive).map((p) => ({
    ...p,
    createdBy: 'system',
    updatedBy: 'system',
  }));
}

export async function seedDefaultAdenPlaces(
  actor: UserProfile,
  onlyAreaId?: string
): Promise<AreaPlace[]> {
  const existing = await fetchAreaPlaces();
  const existingIds = new Set(existing.map((p) => p.id));
  const candidates = onlyAreaId
    ? DEFAULT_ADEN_PLACES_CATALOG.filter((p) => p.areaId === onlyAreaId)
    : DEFAULT_ADEN_PLACES_CATALOG;

  const batch = writeBatch(db);
  let addedCount = 0;

  for (const tpl of candidates) {
    if (existingIds.has(tpl.id)) continue;
    addedCount += 1;
    const place: AreaPlace = {
      ...tpl,
      createdBy: actor.uid,
      updatedBy: actor.uid,
    };
    batch.set(doc(db, 'area_places', tpl.id), {
      ...place,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (addedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'area_places');
    }

    await writeAuditLog({
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole: actor.role,
      actionType: 'area_places_seeded',
      targetType: 'area_place',
      targetId: onlyAreaId || 'all_aden_places',
      previousValue: `${existing.length} فرع/معلم`,
      newValue: `تمت إضافة ${addedCount} فروع ومعالم`,
    });
  }

  return fetchAreaPlaces();
}

export async function saveAreaPlace(
  actor: UserProfile,
  input: {
    id: string;
    areaId: string;
    areaName: string;
    name: string;
    category: AreaPlaceCategory;
    description: string;
    lat: number;
    lng: number;
    isActive: boolean;
  },
  isNew: boolean
): Promise<AreaPlace> {
  const cleanName = sanitizeString(input.name, 100);
  if (cleanName.length < 2) throw new Error('اسم الفرع أو المعلم يجب أن لا يقل عن حرفين.');
  if (input.lat < -90 || input.lat > 90 || input.lng < -180 || input.lng > 180) {
    throw new Error('إحداثيات الفرع غير صالحة.');
  }

  const placeId = isNew
    ? `${sanitizeString(input.areaId, 48)}-${Date.now()}`
    : sanitizeString(input.id, 64);

  const path = `area_places/${placeId}`;
  const existingDoc = isNew ? null : await getDoc(doc(db, 'area_places', placeId));
  const createdBy =
    existingDoc && existingDoc.exists() ? (existingDoc.data().createdBy as string) : actor.uid;

  const payload: AreaPlace = {
    id: placeId,
    areaId: sanitizeString(input.areaId, 64),
    areaName: sanitizeString(input.areaName, 80),
    name: cleanName,
    category: input.category,
    description: sanitizeString(input.description, 250),
    lat: Number(input.lat.toFixed(6)),
    lng: Number(input.lng.toFixed(6)),
    isActive: input.isActive,
    createdBy,
    updatedBy: actor.uid,
  };

  try {
    await setDoc(doc(db, 'area_places', placeId), {
      ...payload,
      createdAt:
        existingDoc && existingDoc.exists() ? existingDoc.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: isNew ? 'area_place_created' : 'area_place_updated',
    targetType: 'area_place',
    targetId: placeId,
    previousValue: existingDoc?.exists() ? String(existingDoc.data().name) : '',
    newValue: `${payload.areaName} — ${payload.name}`,
  });

  return payload;
}

export async function deleteAreaPlace(actor: UserProfile, place: AreaPlace): Promise<void> {
  const path = `area_places/${place.id}`;
  try {
    await deleteDoc(doc(db, 'area_places', place.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'area_place_deleted',
    targetType: 'area_place',
    targetId: place.id,
    previousValue: `${place.areaName} — ${place.name}`,
    newValue: 'deleted',
  });
}

export async function saveUserLocation(
  profile: UserProfile,
  params: {
    lat: number;
    lng: number;
    accuracy: number;
    source: LocationSource;
    sharingEnabled: boolean;
    areaId: string;
    areaName: string;
  }
): Promise<UserLocationRecord> {
  const record: UserLocationRecord = {
    uid: profile.uid,
    role: profile.role,
    lat: Number(params.lat.toFixed(6)),
    lng: Number(params.lng.toFixed(6)),
    accuracy: Math.max(0, Math.min(50000, Math.round(params.accuracy))),
    source: params.source,
    sharingEnabled: params.sharingEnabled,
    areaId: sanitizeString(params.areaId, 64),
    areaName: sanitizeString(params.areaName, 80),
    updatedAt: new Date().toISOString(),
  };

  await cacheUserLocation(record);

  const queuePayload = {
    uid: record.uid,
    role: record.role,
    lat: record.lat,
    lng: record.lng,
    accuracy: record.accuracy,
    source: record.source,
    sharingEnabled: record.sharingEnabled,
    areaId: record.areaId,
    areaName: record.areaName,
  };

  if (!navigator.onLine || !auth.currentUser) {
    await enqueueOfflineOperation(
      {
        clientRequestId: `sync_location_${profile.uid}`,
        type: 'sync_location',
        uid: profile.uid,
        payload: queuePayload,
      },
      { replaceExisting: true }
    );
    return record;
  }

  const path = `user_locations/${profile.uid}`;
  try {
    await setDoc(doc(db, 'user_locations', profile.uid), {
      ...queuePayload,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    // Queue for retry if transient network issue, otherwise surface permission error
    if (!navigator.onLine) {
      await enqueueOfflineOperation(
        {
          clientRequestId: `sync_location_${profile.uid}`,
          type: 'sync_location',
          uid: profile.uid,
          payload: queuePayload,
        },
        { replaceExisting: true }
      );
      return record;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return record;
}

export async function fetchMyLastLocation(uid: string): Promise<UserLocationRecord | null> {
  const cached = await getCachedUserLocation(uid);
  if (!navigator.onLine || !auth.currentUser) return cached;

  const path = `user_locations/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'user_locations', uid));
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      const ts = data.updatedAt as { toDate?: () => Date } | undefined;
      const record: UserLocationRecord = {
        uid: String(data.uid),
        role: data.role as UserLocationRecord['role'],
        lat: Number(data.lat),
        lng: Number(data.lng),
        accuracy: Number(data.accuracy ?? 0),
        source: (data.source as LocationSource) ?? 'gps',
        sharingEnabled: Boolean(data.sharingEnabled),
        areaId: String(data.areaId ?? ''),
        areaName: String(data.areaName ?? ''),
        updatedAt: ts?.toDate ? ts.toDate().toISOString() : new Date().toISOString(),
      };
      await cacheUserLocation(record);
      return record;
    }
    return cached;
  } catch {
    return cached;
  }
}
