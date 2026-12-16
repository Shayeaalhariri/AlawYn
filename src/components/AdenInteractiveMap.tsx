import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers } from 'lucide-react';
import type {
  AdenArea,
  AreaPlace,
  AreaPlaceCategory,
  LatLngPoint,
  LocationFreshnessStatus,
  RankedDriverMatch,
} from '../types';
import { AREA_PLACE_CATEGORY_LABELS, DRIVER_AVAILABILITY_LABELS, VEHICLE_TYPE_LABELS } from '../types';

// Simplified Aden Coastline & Landmass GeoJSON for Offline-First rendering
const ADEN_OFFLINE_COASTLINE: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'شبه جزيرة عدن والساحل' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [44.82, 12.73],
            [44.92, 12.74],
            [44.93, 12.81],
            [44.97, 12.83],
            [45.0, 12.8],
            [44.97, 12.78],
            [44.99, 12.76],
            [45.05, 12.76],
            [45.06, 12.81],
            [45.04, 12.86],
            [45.03, 12.94],
            [44.82, 12.94],
            [44.82, 12.73],
          ],
        ],
      },
    },
  ],
};

// Bundled Aden major transit arteries (available 100% offline as vector fallback)
const ADEN_OFFLINE_ROADS: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    // طريق التواهي - المعلا - كريتر - خور مكسر
    {
      type: 'Feature',
      properties: { name: 'طريق التواهي - المعلا - خور مكسر' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [44.978, 12.771],
          [44.985, 12.785],
          [45.004, 12.790],
          [45.019, 12.790],
          [45.026, 12.787],
          [45.036, 12.777],
        ],
      },
    },
    // طريق المعلا / العقبة - خور مكسر - ساحل أبين - العريش
    {
      type: 'Feature',
      properties: { name: 'طريق خور مكسر - ساحل أبين' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [45.024, 12.793],
          [45.031, 12.809],
          [45.036, 12.816],
          [45.043, 12.819],
          [45.040, 12.838],
        ],
      },
    },
    // طريق خور مكسر - الجسر - كالتكس - المنصورة - الشيخ عثمان - دار سعد
    {
      type: 'Feature',
      properties: { name: 'خط الجسر - كالتكس - الشيخ عثمان - دار سعد' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [45.031, 12.815],
          [45.012, 12.833],
          [44.989, 12.842],
          [44.977, 12.852],
          [44.980, 12.878],
          [44.969, 12.906],
          [44.966, 12.927],
        ],
      },
    },
    // خط كالتكس - الشعب - إنماء - البريقة - صلاح الدين
    {
      type: 'Feature',
      properties: { name: 'خط كالتكس - إنماء - البريقة' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [44.989, 12.842],
          [44.956, 12.845],
          [44.918, 12.825],
          [44.911, 12.802],
          [44.901, 12.796],
          [44.872, 12.769],
          [44.842, 12.758],
        ],
      },
    },
  ],
};

const PLACE_CATEGORY_COLORS: Record<AreaPlaceCategory, string> = {
  branch: '#0F766E',
  street: '#0369A1',
  landmark: '#B45309',
  station: '#6D28D9',
};

interface AdenInteractiveMapProps {
  areas: AdenArea[];
  areaPlaces?: AreaPlace[];
  focusedAreaId?: string | null;
  isOnline: boolean;
  userPoint?: LatLngPoint | null;
  userFreshness?: LocationFreshnessStatus;
  originPoint?: LatLngPoint | null;
  originLabel?: string;
  destinationPoint?: LatLngPoint | null;
  destinationLabel?: string;
  editingPolygon?: LatLngPoint[];
  editingCenter?: LatLngPoint | null;
  editingPlacePoint?: LatLngPoint | null;
  editingColor?: string;
  busMarkers?: RankedDriverMatch[];
  focusedDriverId?: string | null;
  interactionHint?: string;
  heightClass?: string;
  onMapClick?: (lat: number, lng: number) => void;
  onAreaSelect?: (area: AdenArea) => void;
  onPlaceSelect?: (place: AreaPlace) => void;
  onBusSelect?: (match: RankedDriverMatch) => void;
}

export const AdenInteractiveMap: React.FC<AdenInteractiveMapProps> = ({
  areas,
  areaPlaces = [],
  focusedAreaId = null,
  isOnline,
  userPoint,
  userFreshness = 'unavailable',
  originPoint,
  originLabel,
  destinationPoint,
  destinationLabel,
  editingPolygon,
  editingCenter,
  editingPlacePoint,
  editingColor = '#0B4F4A',
  busMarkers = [],
  focusedDriverId = null,
  interactionHint,
  heightClass = 'h-[420px] sm:h-[500px] lg:h-[560px]',
  onMapClick,
  onAreaSelect,
  onPlaceSelect,
  onBusSelect,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const offlineBaseLayerRef = useRef<L.GeoJSON | null>(null);
  const dynamicLayerRef = useRef<L.LayerGroup | null>(null);
  const [useVectorOnly, setUseVectorOnly] = useState(false);

  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  const onAreaSelectRef = useRef(onAreaSelect);
  onAreaSelectRef.current = onAreaSelect;
  const onPlaceSelectRef = useRef(onPlaceSelect);
  onPlaceSelectRef.current = onPlaceSelect;
  const onBusSelectRef = useRef(onBusSelect);
  onBusSelectRef.current = onBusSelect;

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [12.825, 44.975],
      zoom: 12,
      minZoom: 10,
      maxZoom: 18,
      zoomControl: true,
    });

    // Unified tile URL without rotating {s} subdomains so pre-downloaded CacheStorage tiles always hit offline
    const osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
      maxNativeZoom: 18,
    });

    const offlineLand = L.geoJSON(ADEN_OFFLINE_COASTLINE, {
      style: {
        color: '#0B4F4A',
        weight: 1.5,
        fillColor: '#E2E8F0',
        fillOpacity: 0.45,
      },
    });

    const offlineRoads = L.geoJSON(ADEN_OFFLINE_ROADS, {
      style: {
        color: '#64748B',
        weight: 2.5,
        opacity: 0.7,
        dashArray: '4 4',
      },
    });

    offlineLand.addTo(map);
    offlineRoads.addTo(map);
    if (!useVectorOnly) {
      osmLayer.addTo(map);
    }

    const dynamicGroup = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapClickRef.current?.(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    });

    mapRef.current = map;
    tileLayerRef.current = osmLayer;
    offlineBaseLayerRef.current = offlineLand;
    dynamicLayerRef.current = dynamicGroup;

    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toggle between Cached+Live OSM Tiles & Offline Vector-only mode
  useEffect(() => {
    const map = mapRef.current;
    const osm = tileLayerRef.current;
    if (!map || !osm) return;
    if (useVectorOnly) {
      if (map.hasLayer(osm)) map.removeLayer(osm);
    } else {
      if (!map.hasLayer(osm)) osm.addTo(map);
    }
  }, [useVectorOnly]);

  // Render Areas, Route Line, User GPS, and Admin Editing Polygons
  useEffect(() => {
    const group = dynamicLayerRef.current;
    if (!group) return;
    group.clearLayers();

    // 1. District polygons & center labels
    areas.forEach((area) => {
      const isFocused = focusedAreaId === area.id;
      if (area.boundaryPoints.length >= 3) {
        const poly = L.polygon(
          area.boundaryPoints.map((p) => [p.lat, p.lng] as [number, number]),
          {
            color: area.color || '#0B4F4A',
            weight: isFocused ? 3.5 : area.isActive ? 2 : 1,
            dashArray: area.isActive ? undefined : '5 5',
            fillColor: area.color || '#0B4F4A',
            fillOpacity: isFocused ? 0.22 : area.isActive ? 0.12 : 0.05,
          }
        );
        poly.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          onAreaSelectRef.current?.(area);
        });
        poly.bindTooltip(area.name, {
          direction: 'center',
          permanent: !isFocused,
          className:
            'bg-white/90 text-slate-900 border border-slate-200 rounded-md px-2 py-0.5 text-[11px] font-bold shadow-sm',
        });
        poly.addTo(group);
      } else {
        const circle = L.circle([area.centerLat, area.centerLng], {
          radius: area.radiusMeters || 1500,
          color: area.color || '#0B4F4A',
          weight: isFocused ? 3.5 : 2,
          fillOpacity: isFocused ? 0.22 : 0.12,
        });
        circle.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          onAreaSelectRef.current?.(area);
        });
        circle.bindTooltip(area.name, { permanent: !isFocused, direction: 'center' });
        circle.addTo(group);
      }
    });

    // 1b. Sub-locations (branches, streets, landmarks, stations) for focused area
    if (areaPlaces.length > 0) {
      areaPlaces.forEach((place) => {
        const pColor = PLACE_CATEGORY_COLORS[place.category] || '#0F766E';
        const marker = L.circleMarker([place.lat, place.lng], {
          radius: 7,
          color: '#FFFFFF',
          weight: 2.5,
          fillColor: pColor,
          fillOpacity: 1,
        });
        marker.bindTooltip(`${place.name}`, {
          direction: 'top',
          permanent: true,
          offset: [0, -6],
          className:
            'bg-white/95 text-slate-900 border border-slate-200 rounded-md px-1.5 py-0.5 text-[10px] font-bold shadow-sm',
        });
        marker.bindPopup(
          `<div style="min-width:150px"><strong>${place.name}</strong><br/><span style="font-size:11px;color:#475569">${AREA_PLACE_CATEGORY_LABELS[place.category]} — ${place.areaName}</span>${
            place.description ? `<br/><span style="font-size:11px">${place.description}</span>` : ''
          }</div>`
        );
        marker.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          onPlaceSelectRef.current?.(place);
        });
        marker.addTo(group);
      });
    }

    // 2. Origin & Destination pins + connecting route line
    if (originPoint) {
      const originMarker = L.circleMarker([originPoint.lat, originPoint.lng], {
        radius: 9,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#0F766E',
        fillOpacity: 1,
      });
      originMarker.bindPopup(`<strong>نقطة الانطلاق:</strong> ${originLabel || 'نقطة محددة'}`);
      originMarker.addTo(group);
    }

    if (destinationPoint) {
      const destMarker = L.circleMarker([destinationPoint.lat, destinationPoint.lng], {
        radius: 9,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#B45309',
        fillOpacity: 1,
      });
      destMarker.bindPopup(`<strong>الوجهة:</strong> ${destinationLabel || 'نقطة محددة'}`);
      destMarker.addTo(group);
    }

    if (originPoint && destinationPoint) {
      L.polyline(
        [
          [originPoint.lat, originPoint.lng],
          [destinationPoint.lat, destinationPoint.lng],
        ],
        {
          color: '#0B4F4A',
          weight: 3.5,
          dashArray: '8 6',
        }
      ).addTo(group);
    }

    // 3. User GPS / Last-Known marker
    if (userPoint) {
      const markerColor = userFreshness === 'live' ? '#059669' : '#D97706';
      const userMarker = L.circleMarker([userPoint.lat, userPoint.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 3,
        fillColor: markerColor,
        fillOpacity: 1,
      });
      userMarker.bindPopup(
        userFreshness === 'live'
          ? '<strong>موقعك المباشر الآن</strong>'
          : '<strong>آخر موقع معروف لك</strong> (بيانات محفوظة)'
      );
      userMarker.addTo(group);
    }

    // 4. Admin area boundary & place drawing preview
    if (editingCenter) {
      L.circleMarker([editingCenter.lat, editingCenter.lng], {
        radius: 7,
        color: '#FFFFFF',
        weight: 2,
        fillColor: editingColor,
        fillOpacity: 1,
      }).addTo(group);
    }
    if (editingPlacePoint) {
      L.circleMarker([editingPlacePoint.lat, editingPlacePoint.lng], {
        radius: 9,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#D97706',
        fillOpacity: 1,
      })
        .bindTooltip('موقع الفرع / المعلم الجديد', { direction: 'top', permanent: true })
        .addTo(group);
    }
    if (editingPolygon && editingPolygon.length > 0) {
      editingPolygon.forEach((pt, idx) => {
        L.circleMarker([pt.lat, pt.lng], {
          radius: 5,
          color: editingColor,
          weight: 2,
          fillColor: '#FFFFFF',
          fillOpacity: 1,
        })
          .bindTooltip(`${idx + 1}`, { direction: 'top' })
          .addTo(group);
      });
      if (editingPolygon.length >= 2) {
        L.polygon(
          editingPolygon.map((p) => [p.lat, p.lng] as [number, number]),
          {
            color: editingColor,
            weight: 2.5,
            dashArray: '4 4',
            fillColor: editingColor,
            fillOpacity: 0.22,
          }
        ).addTo(group);
      }
    }
    // 5. Active Approved Bus / Driver Operational GPS Markers
    if (busMarkers.length > 0) {
      busMarkers.forEach((match) => {
        if (!match.location || !match.location.sharingEnabled) return;
        const isFocusedBus = focusedDriverId === match.driver.id;
        const avail = match.driver.availabilityStatus;
        const bgHex =
          avail === 'available' && match.freshness === 'live'
            ? '#059669'
            : avail === 'offline'
            ? '#475569'
            : '#D97706';
        const ringHex = isFocusedBus ? '#0F172A' : '#FFFFFF';
        const iconHtml = `
          <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-85%);">
            <div style="background:${bgHex};color:#ffffff;border:2.5px solid ${ringHex};border-radius:10px;padding:3px 7px;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 3px 10px rgba(15,23,42,0.28);display:flex;align-items:center;gap:4px;">
              <span>🚌</span>
              <span style="font-family:monospace;">${match.driver.driverCode}</span>
            </div>
            <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid ${bgHex};"></div>
          </div>
        `;
        const divIcon = L.divIcon({
          html: iconHtml,
          className: '',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const busMarker = L.marker([match.location.lat, match.location.lng], {
          icon: divIcon,
          zIndexOffset: isFocusedBus ? 900 : 500,
        });
        const freshnessLabel =
          match.freshness === 'live'
            ? 'موقع مباشر الآن'
            : match.freshness === 'last_known'
            ? 'آخر موقع معروف'
            : 'غير متاح';
        busMarker.bindPopup(
          `<div style="min-width:175px;direction:rtl;text-align:right;font-family:inherit;">
            <strong style="font-size:13px;">${match.driver.fullName}</strong>
            <div style="font-size:11px;color:#0F766E;font-weight:700;margin-top:2px;">${match.driver.driverCode} · ${match.driver.plateNumber}</div>
            <div style="font-size:11px;color:#475569;margin-top:3px;">${VEHICLE_TYPE_LABELS[match.driver.vehicleType]}</div>
            <div style="font-size:11px;color:#334155;margin-top:2px;">${match.driver.routeSummary}</div>
            <div style="font-size:11px;margin-top:4px;font-weight:700;color:${bgHex};">${DRIVER_AVAILABILITY_LABELS[avail]} · ${freshnessLabel}</div>
          </div>`
        );
        busMarker.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          onBusSelectRef.current?.(match);
        });
        busMarker.addTo(group);
      });
    }
  }, [
    areas,
    areaPlaces,
    focusedAreaId,
    userPoint,
    userFreshness,
    originPoint,
    originLabel,
    destinationPoint,
    destinationLabel,
    editingPolygon,
    editingCenter,
    editingPlacePoint,
    editingColor,
    busMarkers,
    focusedDriverId,
  ]);

  // Pan to focused driver bus marker if selected
  const prevFocusedDriverRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusedDriverId) return;
    if (prevFocusedDriverRef.current === focusedDriverId) return;
    const match = busMarkers.find((b) => b.driver.id === focusedDriverId);
    if (match?.location) {
      prevFocusedDriverRef.current = focusedDriverId;
      map.setView([match.location.lat, match.location.lng], 14, { animate: true });
    }
  }, [focusedDriverId, busMarkers]);

  // Smoothly pan/zoom map when focusedAreaId changes
  const prevFocusedRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusedAreaId) return;
    if (prevFocusedRef.current === focusedAreaId) return;
    const area = areas.find((a) => a.id === focusedAreaId);
    if (!area) return;
    prevFocusedRef.current = focusedAreaId;
    if (area.boundaryPoints.length >= 3) {
      const bounds = L.latLngBounds(
        area.boundaryPoints.map((p) => [p.lat, p.lng] as [number, number])
      );
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: true });
    } else {
      map.setView([area.centerLat, area.centerLng], 14, { animate: true });
    }
  }, [focusedAreaId, areas]);

  // Center map smoothly when user coordinates first appear
  const prevCenteredRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userPoint || focusedAreaId) return;
    const key = `${userPoint.lat.toFixed(3)},${userPoint.lng.toFixed(3)}`;
    if (!prevCenteredRef.current) {
      prevCenteredRef.current = key;
      map.setView([userPoint.lat, userPoint.lng], 13, { animate: true });
    }
  }, [userPoint, focusedAreaId]);

  return (
    <div className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-sky-50 dark:bg-slate-900">
      <div ref={containerRef} className={`w-full ${heightClass} z-10`} />

      {/* Map Mode Switcher */}
      <div className="absolute top-3 left-3 z-[400] flex items-center gap-2">
        <button
          type="button"
          onClick={() => setUseVectorOnly((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 shadow-sm hover:bg-white"
        >
          <Layers className="h-3.5 w-3.5 text-teal-800 dark:text-teal-400" />
          <span>
            {useVectorOnly
              ? 'عرض الخريطة المحلية الخفيفة'
              : isOnline
              ? 'خريطة الشوارع + المحفوظة'
              : 'خريطة الشوارع المحفوظة (Offline)'}
          </span>
        </button>
      </div>

      {/* Bottom Interaction Hint */}
      {interactionHint && (
        <div className="absolute bottom-3 right-3 left-3 sm:left-auto z-[400] rounded-xl bg-slate-900/85 text-white px-3.5 py-2 text-xs font-medium backdrop-blur-sm">
          {interactionHint}
        </div>
      )}
    </div>
  );
};
