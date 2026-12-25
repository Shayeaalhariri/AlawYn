import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Bell, Crosshair, MapPin, Navigation, Radio, Volume2, VolumeX } from 'lucide-react';
import {
  canTrackRouteNow,
  haversineMeters,
  publishDriverRouteLocation,
  subscribeRouteTracking,
} from '../services/sharedRouteService';
import {
  type SharedRouteRecord,
  type SharedRouteTrackingRecord,
  TERMINAL_SHARED_ROUTE_STATUSES,
} from '../types/sharedRoute';

interface SharedRouteTrackerMapProps {
  route: SharedRouteRecord;
  isDriver: boolean;
  isParticipant: boolean;
}

const APPROACH_THRESHOLD_M = 1000;
const ARRIVAL_THRESHOLD_M = 150;

function playGentleChime(kind: 'approach' | 'arrival') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(kind === 'arrival' ? 784 : 523.25, ctx.currentTime);
    if (kind === 'arrival') {
      osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.16);
    }
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.48);
  } catch {
    // Ignore autoplay restrictions
  }
}

export const SharedRouteTrackerMap: React.FC<SharedRouteTrackerMapProps> = ({
  route,
  isDriver,
  isParticipant,
}) => {
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const driverMarkerRef = useRef<L.Marker | null>(null);
  const watchIdRef = useRef<number | null>(null);

  const [tracking, setTracking] = useState<SharedRouteTrackingRecord | null>(null);
  const [sharingActive, setSharingActive] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [alertBanner, setAlertBanner] = useState<string | null>(null);

  const isTerminal = TERMINAL_SHARED_ROUTE_STATUSES.includes(route.status);
  const trackAllowed = canTrackRouteNow(route);

  // Deduplication keys so approach/arrival alerts never spam the user
  const alertedRef = useRef<Set<string>>(new Set());

  // Subscribe to driver GPS record
  useEffect(() => {
    if (!isDriver && !isParticipant) return;
    const unsub = subscribeRouteTracking(route.id, (rec) => {
      setTracking(rec);
    });
    return unsub;
  }, [route.id, isDriver, isParticipant]);

  // Automatically stop GPS sharing once route finishes or is cancelled
  useEffect(() => {
    if (isTerminal) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (sharingActive) {
        setSharingActive(false);
        if (isDriver) {
          void publishDriverRouteLocation({
            route,
            lat: tracking?.lat ?? route.pickupLat ?? 12.7855,
            lng: tracking?.lng ?? route.pickupLng ?? 45.0187,
            accuracy: 0,
            sharingEnabled: false,
          }).catch(() => {});
        }
      }
    }
  }, [isTerminal, isDriver, route, sharingActive, tracking?.lat, tracking?.lng]);

  // Anti-spam approach/arrival audio & visual alerts for passengers
  useEffect(() => {
    if (!tracking || !tracking.sharingEnabled || isDriver || isTerminal) return;
    const target =
      route.status === 'in_transit' && route.destLat !== null && route.destLng !== null
        ? { lat: route.destLat, lng: route.destLng, label: 'الوجهة النهائية' }
        : route.pickupLat !== null && route.pickupLng !== null
        ? { lat: route.pickupLat, lng: route.pickupLng, label: 'نقطة التجمع' }
        : null;
    if (!target) return;

    const dist = haversineMeters(
      { lat: tracking.lat, lng: tracking.lng },
      { lat: target.lat, lng: target.lng }
    );

    const arrivalKey = `${route.id}_${route.status}_arrival`;
    const approachKey = `${route.id}_${route.status}_approach`;

    if (dist <= ARRIVAL_THRESHOLD_M && !alertedRef.current.has(arrivalKey)) {
      alertedRef.current.add(arrivalKey);
      alertedRef.current.add(approachKey);
      setAlertBanner(`وصل السائق إلى ${target.label} تقريباً (${Math.round(dist)} م).`);
      if (soundEnabled) playGentleChime('arrival');
    } else if (dist <= APPROACH_THRESHOLD_M && !alertedRef.current.has(approachKey)) {
      alertedRef.current.add(approachKey);
      setAlertBanner(`اقترب السائق من ${target.label} (يبعد قرابة ${Math.round(dist)} م).`);
      if (soundEnabled) playGentleChime('approach');
    }
  }, [tracking, route, isDriver, isTerminal, soundEnabled]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapDivRef.current || mapRef.current) return;
    const centerLat = route.pickupLat ?? tracking?.lat ?? 12.7855;
    const centerLng = route.pickupLng ?? tracking?.lng ?? 45.0187;

    const map = L.map(mapDivRef.current, {
      center: [centerLat, centerLng],
      zoom: 13,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 18,
    }).addTo(map);

    if (route.pickupLat !== null && route.pickupLng !== null) {
      L.circleMarker([route.pickupLat, route.pickupLng], {
        radius: 9,
        color: '#0f766e',
        fillColor: '#14b8a6',
        fillOpacity: 0.9,
      })
        .bindPopup(`نقطة التجمع: ${route.pickupPointName || route.originAreaName}`)
        .addTo(map);
    }

    if (route.destLat !== null && route.destLng !== null) {
      L.circleMarker([route.destLat, route.destLng], {
        radius: 9,
        color: '#b45309',
        fillColor: '#f59e0b',
        fillOpacity: 0.9,
      })
        .bindPopup(`الوجهة: ${route.destinationAreaName}`)
        .addTo(map);
    }

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      driverMarkerRef.current = null;
    };
  }, [route.id]);

  // Update live bus marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!tracking || !tracking.sharingEnabled || isTerminal) {
      if (driverMarkerRef.current) {
        driverMarkerRef.current.remove();
        driverMarkerRef.current = null;
      }
      return;
    }

    const pos: L.LatLngExpression = [tracking.lat, tracking.lng];
    if (!driverMarkerRef.current) {
      const icon = L.divIcon({
        className: 'shared-route-bus-pin',
        html: `<div style="width:28px;height:28px;border-radius:9999px;background:#0f766e;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;">&#128652;</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      driverMarkerRef.current = L.marker(pos, { icon })
        .bindPopup(`الباص: ${route.driverName || 'السائق'}`)
        .addTo(map);
    } else {
      driverMarkerRef.current.setLatLng(pos);
    }
    map.panTo(pos, { animate: true });
  }, [tracking, isTerminal, route.driverName]);

  // Cleanup geolocation watcher on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const toggleDriverSharing = () => {
    setGeoError(null);
    if (sharingActive) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setSharingActive(false);
      void publishDriverRouteLocation({
        route,
        lat: tracking?.lat ?? route.pickupLat ?? 12.7855,
        lng: tracking?.lng ?? route.pickupLng ?? 45.0187,
        accuracy: 0,
        sharingEnabled: false,
      }).catch(() => {});
      return;
    }

    if (!navigator.geolocation) {
      setGeoError('جهازك لا يدعم تحديد الموقع عبر GPS.');
      return;
    }

    setSharingActive(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGeoError(null);
        void publishDriverRouteLocation({
          route,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          sharingEnabled: true,
        }).catch(() => {});
      },
      () => {
        setGeoError('تعذر الحصول على موقع GPS. تأكد من منح إذن الموقع.');
        setSharingActive(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
    );
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-white">
          <Navigation className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          <span>التتبع المباشر عبر GPS</span>
        </div>

        <div className="flex items-center gap-2">
          {!isDriver && (
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className="min-h-[36px] inline-flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {soundEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span>{soundEnabled ? 'التنبيه الصوتي مفعّل' : 'كتم التنبيه'}</span>
            </button>
          )}

          {isDriver && !isTerminal && trackAllowed && (
            <button
              type="button"
              onClick={toggleDriverSharing}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold text-white transition-colors cursor-pointer ${
                sharingActive
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-teal-700 hover:bg-teal-800'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{sharingActive ? 'إيقاف مشاركة الموقع' : 'بدء مشاركة الموقع المباشر'}</span>
            </button>
          )}
        </div>
      </div>

      {alertBanner && (
        <div className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
          <Bell className="h-4 w-4 shrink-0" />
          <span>{alertBanner}</span>
        </div>
      )}

      {geoError && (
        <div className="px-4 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-200 border-b border-rose-200 dark:border-rose-800">
          {geoError}
        </div>
      )}

      <div ref={mapDivRef} className="h-60 w-full z-0" />

      <div className="px-4 py-2.5 text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
          <span>
            {isTerminal
              ? 'انتهت الرحلة وتم إيقاف مشاركة الموقع تلقائياً لحماية الخصوصية.'
              : tracking?.sharingEnabled
              ? `السائق يشارك موقعه الآن${
                  typeof tracking.distanceToTargetMeters === 'number'
                    ? ` · يبعد نحو ${tracking.distanceToTargetMeters} م`
                    : ''
                }`
              : 'مشاركة الموقع المباشر غير نشطة حالياً.'}
          </span>
        </span>
        {!isTerminal && !trackAllowed && isDriver && (
          <span className="inline-flex items-center gap-1 text-slate-500">
            <Crosshair className="h-3.5 w-3.5" />
            <span>يتاح البث عند التحويل لحالة «جاهز للانطلاق» أو «في طريقه لنقطة التجمع».</span>
          </span>
        )}
      </div>
    </div>
  );
};
