export type SharedRouteOriginMode = 'passenger_request' | 'driver_route';

export type SharedRouteSeatState = 'available' | 'booked' | 'disabled';

/**
 * The 12 lifecycle statuses for «على خط السير – Shared Route».
 */
export type SharedRouteStatus =
  | 'request_open'
  | 'awaiting_driver'
  | 'published'
  | 'collecting_passengers'
  | 'minimum_reached'
  | 'full'
  | 'ready_to_depart'
  | 'approaching_pickup'
  | 'boarding'
  | 'in_transit'
  | 'completed'
  | 'cancelled';

export const SHARED_ROUTE_STATUS_ORDER: SharedRouteStatus[] = [
  'request_open',
  'awaiting_driver',
  'published',
  'collecting_passengers',
  'minimum_reached',
  'full',
  'ready_to_depart',
  'approaching_pickup',
  'boarding',
  'in_transit',
  'completed',
  'cancelled',
];

export const SHARED_ROUTE_STATUS_LABELS: Record<SharedRouteStatus, string> = {
  request_open: 'طلب راكب مفتوح',
  awaiting_driver: 'بانتظار قبول سائق معتمد',
  published: 'خط سير منشور',
  collecting_passengers: 'جارٍ تجميع الركاب',
  minimum_reached: 'اكتمل الحد الأدنى للانطلاق',
  full: 'مكتمل المقاعد',
  ready_to_depart: 'جاهز للانطلاق',
  approaching_pickup: 'السائق في طريقه لنقطة التجمع',
  boarding: 'جارٍ الصعود عند نقطة التجمع',
  in_transit: 'الرحلة جارية على خط السير',
  completed: 'مكتملة ومنتهية',
  cancelled: 'ملغاة',
};

export const SHARED_ROUTE_STATUS_DESCRIPTIONS: Record<SharedRouteStatus, string> = {
  request_open: 'أنشأ راكب طلباً مرجعياً لخط سير ويمكن لسائق معتمد تبنّيه.',
  awaiting_driver: 'الطلب بانتظار قبول وتأكيد سائق معتمد.',
  published: 'الخط منشور ومفتوح لحجز المقاعد.',
  collecting_passengers: 'بدأ حجز المقاعد ولم يكتمل الحد الأدنى للانطلاق بعد.',
  minimum_reached: 'تم بلوغ الحد الأدنى من الركاب ويمكن الانطلاق عند جاهزية الجميع.',
  full: 'تم حجز جميع المقاعد المتاحة في المركبة.',
  ready_to_depart: 'اكتمل التحضير والمشاركون جاهزون للانطلاق.',
  approaching_pickup: 'يتجه السائق الآن نحو نقطة التجمع المحددة.',
  boarding: 'المركبة عند نقطة التجمع وجارٍ صعود الركاب.',
  in_transit: 'انطلقت المركبة على خط السير المحدد.',
  completed: 'انتهت الرحلة وتم إيقاف مشاركة الموقع تلقائياً.',
  cancelled: 'تم إلغاء الرحلة مع توثيق السبب وإشعار المشاركين.',
};

export const BOOKABLE_SHARED_ROUTE_STATUSES: SharedRouteStatus[] = [
  'published',
  'collecting_passengers',
  'minimum_reached',
];

export const ACTIVE_TRACKING_STATUSES: SharedRouteStatus[] = [
  'ready_to_depart',
  'approaching_pickup',
  'boarding',
  'in_transit',
];

export const TERMINAL_SHARED_ROUTE_STATUSES: SharedRouteStatus[] = [
  'completed',
  'cancelled',
];

export interface SharedRouteLatLng {
  lat: number;
  lng: number;
}

export interface SharedRouteRecord {
  id: string;
  originMode: SharedRouteOriginMode;
  title: string;
  originAreaId: string;
  originAreaName: string;
  destinationAreaId: string;
  destinationAreaName: string;
  pickupPointName: string;
  pickupLat: number | null;
  pickupLng: number | null;
  destLat: number | null;
  destLng: number | null;
  waypointsSummary: string;
  departureTime: string; // ISO or datetime-local string
  roadDistanceKm: number | null; // null => "التقدير غير متاح"
  estimatedDurationMin: number | null;
  pricePerSeatHint: number | null;
  currency: string;
  notes: string;
  // Creator (passenger for passenger_request, driver for driver_route)
  createdByUid: string;
  createdByName: string;
  // Assigned approved driver (empty strings when request is awaiting a driver)
  driverId: string;
  driverUid: string;
  driverName: string;
  driverCode: string;
  vehicleLabel: string;
  plateNumber: string;
  // Unified seat model
  seatCapacity: number;
  minSeatsToDepart: number;
  bookableSeatsCount: number;
  bookedSeatsCount: number;
  seatStates: Record<string, SharedRouteSeatState>;
  seatHolders: Record<string, string>;
  seatHolderNames: Record<string, string>;
  // Strict participant access list for group chat & tracking
  participantUids: string[];
  // Status & cancellation
  status: SharedRouteStatus;
  cancelReason: string;
  cancelledByUid: string;
  cancelledByRole: string;
  // Live location sharing flag mirrored for quick checks
  trackingEnabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SharedRouteBookingStatus =
  | 'confirmed'
  | 'cancelled_by_passenger'
  | 'cancelled_by_driver'
  | 'cancelled_by_admin';

export interface SharedRouteBookingRecord {
  id: string; // deterministic: passengerUid
  routeId: string;
  passengerUid: string;
  passengerName: string;
  passengerPhone: string;
  seatNumber: number;
  pickupNote: string;
  status: SharedRouteBookingStatus;
  cancelReason: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SharedRouteMessageRecord {
  id: string;
  routeId: string;
  senderUid: string;
  senderName: string;
  senderRole: 'driver' | 'passenger' | 'admin' | 'system';
  text: string;
  createdAt?: unknown;
}

export interface SharedRouteTrackingRecord {
  driverUid: string;
  routeId: string;
  lat: number;
  lng: number;
  accuracy: number;
  sharingEnabled: boolean;
  phase: 'approaching_pickup' | 'boarding' | 'in_transit' | 'stopped';
  distanceToTargetMeters: number | null;
  updatedAt?: unknown;
}

export type SharedRouteNotificationScope = 'individual' | 'group';

export interface SharedRouteNotificationRecord {
  id: string;
  routeId: string;
  routeTitle: string;
  scope: SharedRouteNotificationScope;
  recipientUid: string; // specific uid or 'all_participants' for group log
  participantUids: string[];
  type:
    | 'booking_confirmed'
    | 'booking_cancelled_by_passenger'
    | 'route_cancelled_by_driver'
    | 'route_cancelled_by_admin'
    | 'driver_claimed_request'
    | 'minimum_reached'
    | 'status_updated'
    | 'approaching_pickup'
    | 'arrived_pickup';
  title: string;
  body: string;
  readByUids: string[];
  createdByUid: string;
  createdAt?: unknown;
}

export interface SharedRouteRoadEstimate {
  available: boolean;
  distanceKm: number | null;
  durationMin: number | null;
  labelAr: string;
}

export interface CreatePassengerRequestInput {
  title: string;
  originAreaId: string;
  originAreaName: string;
  destinationAreaId: string;
  destinationAreaName: string;
  pickupPointName: string;
  pickupLat: number | null;
  pickupLng: number | null;
  destLat: number | null;
  destLng: number | null;
  waypointsSummary: string;
  departureTime: string;
  requestedMinSeats: number;
  notes: string;
}

export interface CreateDriverRouteInput {
  title: string;
  originAreaId: string;
  originAreaName: string;
  destinationAreaId: string;
  destinationAreaName: string;
  pickupPointName: string;
  pickupLat: number | null;
  pickupLng: number | null;
  destLat: number | null;
  destLng: number | null;
  waypointsSummary: string;
  departureTime: string;
  seatCapacity: number;
  minSeatsToDepart: number;
  disabledSeatNumbers: number[];
  pricePerSeatHint: number | null;
  currency: string;
  notes: string;
}

export interface ClaimPassengerRequestInput {
  seatCapacity: number;
  minSeatsToDepart: number;
  disabledSeatNumbers: number[];
  pricePerSeatHint: number | null;
  currency: string;
}
