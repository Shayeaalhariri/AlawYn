import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchMyLastLocation,
  findMatchingArea,
  saveUserLocation,
} from '../services/areaLocationService';
import { syncDriverOperationalLocation } from '../services/busLocationService';
import type {
  AdenArea,
  DriverRecord,
  LocationFreshnessStatus,
  LocationSource,
  UserProfile,
} from '../types';

export interface DeviceLocationState {
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  source: LocationSource | null;
  freshness: LocationFreshnessStatus;
  lastUpdatedAt: string | null;
  sharingEnabled: boolean;
  matchedArea: AdenArea | null;
  permissionError: string | null;
  locating: boolean;
}

const LIVE_THRESHOLD_MS = 120_000; // 2 minutes max before a GPS fix is considered last-known rather than live

export function useDeviceLocation(
  profile: UserProfile,
  areas: AdenArea[],
  approvedDriverRecord?: DriverRecord | null
) {
  const [state, setState] = useState<DeviceLocationState>({
    lat: null,
    lng: null,
    accuracy: null,
    source: null,
    freshness: 'unavailable',
    lastUpdatedAt: null,
    sharingEnabled: profile.role !== 'driver',
    matchedArea: null,
    permissionError: null,
    locating: false,
  });

  const watchIdRef = useRef<number | null>(null);
  const areasRef = useRef<AdenArea[]>(areas);
  areasRef.current = areas;

  // Load saved last-known location from server/IndexedDB on mount
  useEffect(() => {
    let mounted = true;
    fetchMyLastLocation(profile.uid).then((saved) => {
      if (!mounted || !saved) return;
      const ageMs = saved.updatedAt ? Date.now() - new Date(saved.updatedAt).getTime() : Infinity;
      const freshness: LocationFreshnessStatus =
        ageMs < LIVE_THRESHOLD_MS && saved.source !== 'manual' ? 'last_known' : 'last_known';
      const match = findMatchingArea(saved.lat, saved.lng, areasRef.current);
      setState((prev) => {
        if (prev.freshness === 'live') return prev;
        return {
          ...prev,
          lat: saved.lat,
          lng: saved.lng,
          accuracy: saved.accuracy,
          source: saved.source,
          freshness,
          lastUpdatedAt: saved.updatedAt ?? null,
          sharingEnabled: saved.sharingEnabled,
          matchedArea: match.area,
        };
      });
    });
    return () => {
      mounted = false;
    };
  }, [profile.uid]);

  // Periodically downgrade 'live' to 'last_known' if no fresh GPS fix arrives within threshold
  useEffect(() => {
    const timer = setInterval(() => {
      setState((prev) => {
        if (prev.freshness !== 'live' || !prev.lastUpdatedAt) return prev;
        const ageMs = Date.now() - new Date(prev.lastUpdatedAt).getTime();
        if (ageMs > LIVE_THRESHOLD_MS) {
          return { ...prev, freshness: 'last_known' };
        }
        return prev;
      });
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  const applyNewCoordinates = useCallback(
    async (
      lat: number,
      lng: number,
      accuracy: number,
      source: LocationSource,
      sharingEnabled: boolean,
      isLiveFix: boolean
    ) => {
      const nowIso = new Date().toISOString();
      const match = findMatchingArea(lat, lng, areasRef.current);
      setState((prev) => ({
        ...prev,
        lat,
        lng,
        accuracy,
        source,
        freshness: isLiveFix ? 'live' : 'last_known',
        lastUpdatedAt: nowIso,
        sharingEnabled,
        matchedArea: match.area,
        permissionError: null,
        locating: false,
      }));

      try {
        await saveUserLocation(profile, {
          lat,
          lng,
          accuracy,
          source,
          sharingEnabled,
          areaId: match.area?.id ?? '',
          areaName: match.area?.name ?? '',
        });
        if (approvedDriverRecord && approvedDriverRecord.approvalStatus === 'approved') {
          await syncDriverOperationalLocation({
            driver: approvedDriverRecord,
            lat,
            lng,
            accuracy,
            source,
            sharingEnabled,
            areaId: match.area?.id ?? '',
            areaName: match.area?.name ?? '',
          }).catch(() => {});
        }
      } catch {
        // Offline cache already preserved inside saveUserLocation
      }
    },
    [profile, approvedDriverRecord]
  );

  const locateNow = useCallback(
    (explicitSharing?: boolean) => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setState((prev) => ({
          ...prev,
          permissionError: 'المتصفح أو الجهاز لا يدعم خدمة تحديد الموقع الجغرافي.',
          locating: false,
        }));
        return;
      }

      setState((prev) => ({ ...prev, locating: true, permissionError: null }));

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude, accuracy } = pos.coords;
          const inferredSource: LocationSource = accuracy <= 100 ? 'gps' : 'network';
          const share = explicitSharing ?? state.sharingEnabled;
          applyNewCoordinates(latitude, longitude, accuracy, inferredSource, share, true);
        },
        (err) => {
          let message = 'تعذر الحصول على الموقع الحالي.';
          if (err.code === err.PERMISSION_DENIED) {
            message = 'تم رفض إذن الوصول للموقع. يمكنك منحه من إعدادات المتصفح أو تحديد نقطة الانطلاق يدوياً على الخريطة.';
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            message = 'إشارة الموقع غير متاحة حالياً. تأكد من تشغيل GPS أو حدد موقعك يدوياً على الخريطة.';
          } else if (err.code === err.TIMEOUT) {
            message = 'انتهت مهلة تحديد الموقع. حاول مجدداً في مكان مفتوح أو حدد الموقع يدوياً.';
          }
          setState((prev) => ({
            ...prev,
            locating: false,
            permissionError: message,
            freshness: prev.lat !== null ? 'last_known' : 'unavailable',
          }));
        },
        {
          enableHighAccuracy: true,
          timeout: 12_000,
          maximumAge: 10_000,
        }
      );
    },
    [applyNewCoordinates, state.sharingEnabled]
  );

  const toggleDriverSharing = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        if (watchIdRef.current !== null && 'geolocation' in navigator) {
          navigator.geolocation.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
        setState((prev) => {
          const nextFreshness: LocationFreshnessStatus =
            prev.lat !== null ? 'last_known' : 'unavailable';
          if (prev.lat !== null && prev.lng !== null) {
            saveUserLocation(profile, {
              lat: prev.lat,
              lng: prev.lng,
              accuracy: prev.accuracy ?? 0,
              source: prev.source ?? 'gps',
              sharingEnabled: false,
              areaId: prev.matchedArea?.id ?? '',
              areaName: prev.matchedArea?.name ?? '',
            }).catch(() => {});
            if (approvedDriverRecord && approvedDriverRecord.approvalStatus === 'approved') {
              syncDriverOperationalLocation({
                driver: approvedDriverRecord,
                lat: prev.lat,
                lng: prev.lng,
                accuracy: prev.accuracy ?? 0,
                source: prev.source ?? 'gps',
                sharingEnabled: false,
                areaId: prev.matchedArea?.id ?? '',
                areaName: prev.matchedArea?.name ?? '',
              }).catch(() => {});
            }
          }
          return { ...prev, sharingEnabled: false, freshness: nextFreshness };
        });
        return;
      }

      setState((prev) => ({ ...prev, sharingEnabled: true }));
      locateNow(true);

      if ('geolocation' in navigator) {
        if (watchIdRef.current !== null) {
          navigator.geolocation.clearWatch(watchIdRef.current);
        }
        watchIdRef.current = navigator.geolocation.watchPosition(
          (pos) => {
            const { latitude, longitude, accuracy } = pos.coords;
            const inferredSource: LocationSource = accuracy <= 100 ? 'gps' : 'network';
            applyNewCoordinates(latitude, longitude, accuracy, inferredSource, true, true);
          },
          () => {},
          {
            enableHighAccuracy: true,
            timeout: 15_000,
            maximumAge: 15_000,
          }
        );
      }
    },
    [applyNewCoordinates, locateNow, profile, approvedDriverRecord]
  );

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const setManualCoordinates = useCallback(
    (lat: number, lng: number) => {
      applyNewCoordinates(lat, lng, 25, 'manual', state.sharingEnabled, false);
    },
    [applyNewCoordinates, state.sharingEnabled]
  );

  return {
    location: state,
    locateNow,
    toggleDriverSharing,
    setManualCoordinates,
  };
}
