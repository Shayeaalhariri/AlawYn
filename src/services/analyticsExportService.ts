import type {
  AdenArea,
  ComplaintCategory,
  ComplaintRecord,
  ComplaintStatus,
  DriverRecord,
  TripRatingRecord,
  TripRecord,
  TripRequestRecord,
  TripScheduleRecord,
  TripStatus,
  UserProfile,
  VehicleType,
} from '../types';
import { fetchAreas } from './areaLocationService';
import { fetchAllComplaintsForStaff } from './complaintService';
import { fetchDrivers } from './driverService';
import { fetchAllRatingsForStaff } from './ratingService';
import { fetchAllSchedulesForStaff } from './scheduleService';
import { fetchAllTripRequestsForStaff, fetchAllTripsForStaff } from './tripService';
import { fetchAllUsers } from './userService';

export interface AnalyticsQueryWarning {
  collection: string;
  fn: string;
  code: string;
  message: string;
}

export interface PlatformAnalyticsDataset {
  users: UserProfile[];
  drivers: DriverRecord[];
  trips: TripRecord[];
  tripRequests: TripRequestRecord[];
  schedules: TripScheduleRecord[];
  ratings: TripRatingRecord[];
  complaints: ComplaintRecord[];
  areas: AdenArea[];
  warnings?: AnalyticsQueryWarning[];
  loadedAt: string;
}

export async function loadPlatformAnalyticsDataset(options: {
  canReadUsers: boolean;
  viewerRole?: 'super_admin' | 'moderator' | 'driver' | 'passenger';
  viewerUid?: string;
}): Promise<PlatformAnalyticsDataset> {
  const warnings: AnalyticsQueryWarning[] = [];

  const runIsolated = async <T,>(
    collectionName: string,
    fnName: string,
    task: () => Promise<T>,
    fallback: T
  ): Promise<T> => {
    try {
      return await task();
    } catch (error) {
      const code = (error as { code?: string })?.code || 'unknown';
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[loadPlatformAnalyticsDataset] ${fnName} failed`, {
        fn: fnName,
        collection: collectionName,
        viewerRole: options.viewerRole ?? null,
        viewerUid: options.viewerUid ?? null,
        code,
        message,
      });
      warnings.push({ collection: collectionName, fn: fnName, code, message });
      return fallback;
    }
  };

  const [users, drivers, trips, tripRequests, schedules, ratings, complaints, areas] =
    await Promise.all([
      options.canReadUsers
        ? runIsolated('users', 'fetchAllUsers', () => fetchAllUsers(), [] as UserProfile[])
        : Promise.resolve([] as UserProfile[]),
      runIsolated(
        'drivers',
        'fetchDrivers',
        () => fetchDrivers(true, { role: options.viewerRole, currentUid: options.viewerUid }),
        [] as DriverRecord[]
      ),
      runIsolated('trips', 'fetchAllTripsForStaff', () => fetchAllTripsForStaff(), [] as TripRecord[]),
      runIsolated(
        'trip_requests',
        'fetchAllTripRequestsForStaff',
        () => fetchAllTripRequestsForStaff(),
        [] as TripRequestRecord[]
      ),
      runIsolated(
        'trip_schedules',
        'fetchAllSchedulesForStaff',
        () => fetchAllSchedulesForStaff(),
        [] as TripScheduleRecord[]
      ),
      runIsolated(
        'ratings',
        'fetchAllRatingsForStaff',
        () => fetchAllRatingsForStaff(),
        [] as TripRatingRecord[]
      ),
      runIsolated(
        'complaints',
        'fetchAllComplaintsForStaff',
        () => fetchAllComplaintsForStaff(),
        [] as ComplaintRecord[]
      ),
      runIsolated('areas', 'fetchAreas', () => fetchAreas(), [] as AdenArea[]),
    ]);

  return {
    users,
    drivers,
    trips,
    tripRequests,
    schedules,
    ratings,
    complaints,
    areas,
    warnings,
    loadedAt: new Date().toISOString(),
  };
}

export type DateRangeFilter = '7' | '30' | '90' | 'all';

export interface AnalyticsSnapshot {
  kpis: {
    totalUsers: number;
    totalDrivers: number;
    approvedDrivers: number;
    pendingDrivers: number;
    availableDriversNow: number;
    totalTrips: number;
    completedTrips: number;
    activeTrips: number;
    cancelledTrips: number;
    completionRatePct: number;
    totalRevenueYer: number;
    avgFareYer: number;
    totalRatings: number;
    avgDriverStars: number;
    avgAppStars: number;
    totalComplaints: number;
    openComplaints: number;
    resolvedComplaints: number;
    totalSchedules: number;
    activeSchedules: number;
  };
  tripsByStatus: { status: TripStatus; count: number }[];
  tripsByVehicle: { vehicleType: VehicleType; trips: number; revenueYer: number }[];
  topRoutes: { routeLabel: string; trips: number; revenueYer: number }[];
  areaActivity: { areaId: string; areaName: string; tripsCount: number; driversCount: number }[];
  topDrivers: {
    driverId: string;
    driverCode: string;
    fullName: string;
    vehicleType: VehicleType;
    tripsCount: number;
    revenueYer: number;
    ratingAvg: number;
    ratingCount: number;
  }[];
  ratingDistribution: { stars: number; driverCount: number; appCount: number }[];
  complaintsByCategory: { category: ComplaintCategory; count: number }[];
  complaintsByStatus: { status: ComplaintStatus; count: number }[];
  dailySeries: { dateKey: string; label: string; trips: number; revenueYer: number }[];
  filteredTrips: TripRecord[];
  filteredRatings: TripRatingRecord[];
  filteredComplaints: ComplaintRecord[];
}

function getIsoMs(val: unknown): number {
  if (typeof val === 'string' && val) {
    const ms = new Date(val).getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().getTime();
  }
  return 0;
}

export function computeAnalyticsSnapshot(
  dataset: PlatformAnalyticsDataset,
  filters: { dateRange: DateRangeFilter; areaId: string }
): AnalyticsSnapshot {
  const cutoffMs =
    filters.dateRange === 'all'
      ? 0
      : Date.now() - Number(filters.dateRange) * 24 * 60 * 60 * 1000;

  const matchesAreaTrip = (t: TripRecord) =>
    !filters.areaId ||
    t.originAreaId === filters.areaId ||
    t.destinationAreaId === filters.areaId;

  const filteredTrips = dataset.trips.filter((t) => {
    const ms = getIsoMs(t.createdAt);
    const dateOk = cutoffMs === 0 || ms === 0 || ms >= cutoffMs;
    return dateOk && matchesAreaTrip(t);
  });

  const filteredRatings = dataset.ratings.filter((r) => {
    const ms = getIsoMs(r.createdAt);
    const dateOk = cutoffMs === 0 || ms === 0 || ms >= cutoffMs;
    const areaOk =
      !filters.areaId ||
      r.originAreaId === filters.areaId ||
      r.destinationAreaId === filters.areaId;
    return dateOk && areaOk;
  });

  const filteredComplaints = dataset.complaints.filter((c) => {
    const ms = getIsoMs(c.createdAt);
    return cutoffMs === 0 || ms === 0 || ms >= cutoffMs;
  });

  const filteredSchedules = dataset.schedules.filter((s) => {
    const ms = getIsoMs(s.createdAt) || getIsoMs(s.scheduledAt);
    const dateOk = cutoffMs === 0 || ms === 0 || ms >= cutoffMs;
    const areaOk =
      !filters.areaId ||
      s.originAreaId === filters.areaId ||
      s.destinationAreaId === filters.areaId;
    return dateOk && areaOk;
  });

  const completedTripsList = filteredTrips.filter((t) => t.status === 'completed');
  const activeTripsList = filteredTrips.filter(
    (t) => t.status === 'confirmed' || t.status === 'driver_en_route' || t.status === 'in_progress'
  );
  const cancelledTripsList = filteredTrips.filter((t) => t.status === 'cancelled');

  const totalRevenueYer = completedTripsList.reduce((sum, t) => sum + (Number(t.fareYer) || 0), 0);
  const avgFareYer =
    completedTripsList.length > 0 ? Math.round(totalRevenueYer / completedTripsList.length) : 0;
  const completionRatePct =
    filteredTrips.length > 0
      ? Math.round((completedTripsList.length / filteredTrips.length) * 100)
      : 0;

  const avgDriverStars =
    filteredRatings.length > 0
      ? Number(
          (
            filteredRatings.reduce((sum, r) => sum + Number(r.driverStars || 0), 0) /
            filteredRatings.length
          ).toFixed(2)
        )
      : 0;
  const avgAppStars =
    filteredRatings.length > 0
      ? Number(
          (
            filteredRatings.reduce((sum, r) => sum + Number(r.appStars || 0), 0) /
            filteredRatings.length
          ).toFixed(2)
        )
      : 0;

  const approvedDriversList = dataset.drivers.filter((d) => d.approvalStatus === 'approved');
  const pendingDriversList = dataset.drivers.filter(
    (d) => d.approvalStatus === 'pending_review' || d.approvalStatus === 'needs_completion'
  );
  const availableDriversNow = approvedDriversList.filter(
    (d) => d.isActive && d.availabilityStatus === 'available'
  ).length;

  const openComplaints = filteredComplaints.filter(
    (c) => c.status === 'open' || c.status === 'under_review'
  ).length;
  const resolvedComplaints = filteredComplaints.filter((c) => c.status === 'resolved').length;

  const activeSchedules = filteredSchedules.filter(
    (s) => s.status === 'scheduled' || s.status === 'driver_accepted' || s.status === 'reminder_sent'
  ).length;

  const allStatuses: TripStatus[] = [
    'completed',
    'in_progress',
    'driver_en_route',
    'confirmed',
    'cancelled',
  ];
  const tripsByStatus = allStatuses.map((status) => ({
    status,
    count: filteredTrips.filter((t) => t.status === status).length,
  }));

  const allVehicles: VehicleType[] = ['bus_micro', 'bus_coaster', 'van', 'taxi'];
  const tripsByVehicle = allVehicles.map((vehicleType) => {
    const matches = filteredTrips.filter((t) => t.vehicleType === vehicleType);
    const rev = matches
      .filter((t) => t.status === 'completed')
      .reduce((sum, t) => sum + (Number(t.fareYer) || 0), 0);
    return { vehicleType, trips: matches.length, revenueYer: rev };
  });

  const routeMap = new Map<string, { routeLabel: string; trips: number; revenueYer: number }>();
  for (const t of filteredTrips) {
    const key = `${t.originAreaName || t.originLabel} ← ${t.destinationAreaName || t.destinationLabel}`;
    const prev = routeMap.get(key) ?? { routeLabel: key, trips: 0, revenueYer: 0 };
    prev.trips += 1;
    if (t.status === 'completed') prev.revenueYer += Number(t.fareYer) || 0;
    routeMap.set(key, prev);
  }
  const topRoutes = Array.from(routeMap.values())
    .sort((a, b) => b.trips - a.trips)
    .slice(0, 6);

  const areaActivity = dataset.areas
    .map((area) => {
      const tripsCount = filteredTrips.filter(
        (t) => t.originAreaId === area.id || t.destinationAreaId === area.id
      ).length;
      const driversCount = approvedDriversList.filter(
        (d) => d.areaId === area.id || d.routeAreaIds.includes(area.id)
      ).length;
      return { areaId: area.id, areaName: area.name, tripsCount, driversCount };
    })
    .sort((a, b) => b.tripsCount - a.tripsCount || b.driversCount - a.driversCount)
    .slice(0, 8);

  const driverRevenueMap = new Map<string, number>();
  const driverTripCountMap = new Map<string, number>();
  for (const t of completedTripsList) {
    driverRevenueMap.set(t.driverId, (driverRevenueMap.get(t.driverId) || 0) + (t.fareYer || 0));
    driverTripCountMap.set(t.driverId, (driverTripCountMap.get(t.driverId) || 0) + 1);
  }
  const topDrivers = approvedDriversList
    .map((d) => ({
      driverId: d.id,
      driverCode: d.driverCode,
      fullName: d.fullName,
      vehicleType: d.vehicleType,
      tripsCount: driverTripCountMap.get(d.id) ?? d.tripsCount ?? 0,
      revenueYer: driverRevenueMap.get(d.id) ?? 0,
      ratingAvg: d.ratingAvg || 0,
      ratingCount: d.ratingCount || 0,
    }))
    .sort((a, b) => b.tripsCount - a.tripsCount || b.ratingAvg - a.ratingAvg)
    .slice(0, 8);

  const ratingDistribution = [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    driverCount: filteredRatings.filter((r) => Math.round(r.driverStars) === stars).length,
    appCount: filteredRatings.filter((r) => Math.round(r.appStars) === stars).length,
  }));

  const categories: ComplaintCategory[] = [
    'driver_behavior',
    'fare_overcharge',
    'safety',
    'route_deviation',
    'app_issue',
    'passenger_behavior',
    'other',
  ];
  const complaintsByCategory = categories
    .map((category) => ({
      category,
      count: filteredComplaints.filter((c) => c.category === category).length,
    }))
    .filter((item) => item.count > 0);

  const complaintStatuses: ComplaintStatus[] = ['open', 'under_review', 'resolved', 'rejected'];
  const complaintsByStatus = complaintStatuses.map((status) => ({
    status,
    count: filteredComplaints.filter((c) => c.status === status).length,
  }));

  // 14-day daily activity timeline
  const daysCount = filters.dateRange === '7' ? 7 : 14;
  const dayBuckets = new Map<string, { dateKey: string; label: string; trips: number; revenueYer: number }>();
  for (let i = daysCount - 1; i >= 0; i--) {
    const dt = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
    const dateKey = dt.toISOString().slice(0, 10);
    const label = dt.toLocaleDateString('ar-YE', { month: 'numeric', day: 'numeric' });
    dayBuckets.set(dateKey, { dateKey, label, trips: 0, revenueYer: 0 });
  }
  for (const t of filteredTrips) {
    const ms = getIsoMs(t.createdAt);
    if (!ms) continue;
    const key = new Date(ms).toISOString().slice(0, 10);
    const bucket = dayBuckets.get(key);
    if (bucket) {
      bucket.trips += 1;
      if (t.status === 'completed') bucket.revenueYer += Number(t.fareYer) || 0;
    }
  }

  return {
    kpis: {
      totalUsers: dataset.users.length,
      totalDrivers: dataset.drivers.length,
      approvedDrivers: approvedDriversList.length,
      pendingDrivers: pendingDriversList.length,
      availableDriversNow,
      totalTrips: filteredTrips.length,
      completedTrips: completedTripsList.length,
      activeTrips: activeTripsList.length,
      cancelledTrips: cancelledTripsList.length,
      completionRatePct,
      totalRevenueYer,
      avgFareYer,
      totalRatings: filteredRatings.length,
      avgDriverStars,
      avgAppStars,
      totalComplaints: filteredComplaints.length,
      openComplaints,
      resolvedComplaints,
      totalSchedules: filteredSchedules.length,
      activeSchedules,
    },
    tripsByStatus,
    tripsByVehicle,
    topRoutes,
    areaActivity,
    topDrivers,
    ratingDistribution,
    complaintsByCategory,
    complaintsByStatus,
    dailySeries: Array.from(dayBuckets.values()),
    filteredTrips,
    filteredRatings,
    filteredComplaints,
  };
}

/**
 * Prevents Spreadsheet / CSV Formula Injection (OWASP) by neutralizing any cell
 * whose trimmed or raw text starts with '=', '+', '-', '@', '\t', or '\r'.
 */
export function sanitizeSpreadsheetText(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const needsNeutralizing = /^[\t\r=+\-@]/.test(str) || /^[\s]*[=+\-@]/.test(str);
  return needsNeutralizing ? `'${str}` : str;
}

export function sanitizeCsvCell(raw: unknown): string {
  const safe = sanitizeSpreadsheetText(raw);
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][]
): void {
  const lines = [
    headers.map((h) => sanitizeCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(',')),
  ];
  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(filename.endsWith('.csv') ? filename : `${filename}.csv`, blob);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function exportRowsToExcelXml(
  filename: string,
  sheetTitle: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][]
): void {
  const safeSheet = escapeXml(sheetTitle.slice(0, 31) || 'AlaWayn');

  const headerCells = headers
    .map(
      (h) =>
        `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(
          sanitizeSpreadsheetText(h)
        )}</Data></Cell>`
    )
    .join('');

  const bodyRows = rows
    .map((row) => {
      const cells = row
        .map((val) => {
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<Cell><Data ss:Type="Number">${val}</Data></Cell>`;
          }
          return `<Cell><Data ss:Type="String">${escapeXml(
            sanitizeSpreadsheetText(val)
          )}</Data></Cell>`;
        })
        .join('');
      return `<Row>${cells}</Row>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <Font ss:FontName="Arial" ss:Size="11"/>
  </Style>
  <Style ss:ID="Header">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <Font ss:FontName="Arial" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#115E59" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="${safeSheet}" ss:RightToLeft="1">
  <Table>
   <Row>${headerCells}</Row>
   ${bodyRows}
  </Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob(['\uFEFF', xml], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  triggerBlobDownload(filename.endsWith('.xls') ? filename : `${filename}.xls`, blob);
}
