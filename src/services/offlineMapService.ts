import {
  cacheAreaPlacesList,
  cacheAreasList,
  getOfflineMapMeta,
  saveOfflineMapMeta,
  setLastSyncTime,
  type OfflineMapPackMeta,
} from '../lib/offlineDb';
import type { AdenArea, AreaPlace } from '../types';
import {
  DEFAULT_ADEN_AREAS_CATALOG,
  DEFAULT_ADEN_PLACES_CATALOG,
} from './areaLocationService';

export const ADEN_TILE_CACHE_NAME = 'alawayn-aden-tiles-v1';

// Covers entire Aden governorate (Buraiqeh west -> Al-Areesh/Crater east, Tawahi south -> Dar Saad north)
const ADEN_TILE_BBOX = {
  minLat: 12.735,
  maxLat: 12.945,
  minLng: 44.825,
  maxLng: 45.065,
};

function lng2tileX(lng: number, zoom: number): number {
  return Math.floor(((lng + 180) / 360) * Math.pow(2, zoom));
}

function lat2tileY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
      Math.pow(2, zoom)
  );
}

export function getAdenOfflineTileUrls(zooms: number[] = [11, 12, 13, 14]): string[] {
  const urls: string[] = [];
  for (const z of zooms) {
    const xMin = lng2tileX(ADEN_TILE_BBOX.minLng, z);
    const xMax = lng2tileX(ADEN_TILE_BBOX.maxLng, z);
    const yMin = lat2tileY(ADEN_TILE_BBOX.maxLat, z);
    const yMax = lat2tileY(ADEN_TILE_BBOX.minLat, z);

    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        urls.push(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
      }
    }
  }
  return urls;
}

export async function getAdenOfflinePackStatus(): Promise<OfflineMapPackMeta | null> {
  return getOfflineMapMeta();
}

export async function downloadAdenOfflinePack(params: {
  areas: AdenArea[];
  places: AreaPlace[];
  onProgress?: (progress: { completed: number; total: number; cachedCount: number }) => void;
}): Promise<OfflineMapPackMeta> {
  const areasToCache: AdenArea[] =
    params.areas.length > 0
      ? params.areas
      : DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
          ...a,
          createdBy: 'system',
          updatedBy: 'system',
        }));

  const placesToCache: AreaPlace[] =
    params.places.length > 0
      ? params.places
      : DEFAULT_ADEN_PLACES_CATALOG.map((p) => ({
          ...p,
          createdBy: 'system',
          updatedBy: 'system',
        }));

  await Promise.all([cacheAreasList(areasToCache), cacheAreaPlacesList(placesToCache)]);

  const tileUrls = getAdenOfflineTileUrls([11, 12, 13, 14]);
  let cachedCount = 0;

  if (typeof caches !== 'undefined' && navigator.onLine) {
    const cache = await caches.open(ADEN_TILE_CACHE_NAME);
    const missing: string[] = [];

    for (const url of tileUrls) {
      const existing = await cache.match(url);
      if (existing) {
        cachedCount += 1;
      } else {
        missing.push(url);
      }
    }

    let completed = cachedCount;
    params.onProgress?.({ completed, total: tileUrls.length, cachedCount });

    // Download missing map tiles in small batches so UI remains smooth
    const CONCURRENCY = 6;
    for (let i = 0; i < missing.length; i += CONCURRENCY) {
      if (!navigator.onLine) break;
      const chunk = missing.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (url) => {
          try {
            const response = await fetch(url, { mode: 'no-cors', cache: 'force-cache' });
            // Opaque response (type === 'opaque') or HTTP 200 ok response are both cacheable
            if (response && (response.ok || response.type === 'opaque')) {
              await cache.put(url, response.clone());
              cachedCount += 1;
            }
          } catch {
            // Skip failed tile quietly; local vector Aden map still covers any gap
          } finally {
            completed += 1;
          }
        })
      );
      params.onProgress?.({ completed, total: tileUrls.length, cachedCount });
    }
  }

  const meta: OfflineMapPackMeta = {
    cachedTiles: cachedCount,
    totalTiles: tileUrls.length,
    areasCount: areasToCache.length,
    placesCount: placesToCache.length,
    downloadedAt: new Date().toISOString(),
  };
  await saveOfflineMapMeta(meta);
  if (navigator.onLine) {
    await setLastSyncTime(new Date().toISOString());
  }
  return meta;
}
