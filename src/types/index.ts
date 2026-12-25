export type UserRole = 'super_admin' | 'moderator' | 'driver' | 'passenger';
export type UserStatus = 'active' | 'suspended_temp' | 'suspended_perm' | 'deleted';
export type AuthProviderType = 'google' | 'phone';

export type ModeratorPermission =
  | 'manage_drivers'
  | 'approve_drivers'
  | 'manage_users'
  | 'manage_areas'
  | 'manage_pricing'
  | 'review_complaints'
  | 'send_notifications'
  | 'review_reports'
  | 'view_reports'
  | 'manage_policies';

export const MODERATOR_PERMISSIONS_CATALOG: {
  code: ModeratorPermission;
  label: string;
  description: string;
}[] = [
  { code: 'manage_users', label: 'إدارة المستخدمين', description: 'عرض وتعديل بيانات الركاب وإيقاف الحسابات المخالفة' },
  { code: 'manage_drivers', label: 'إدارة السائقين', description: 'تعديل بيانات السائقين والمركبات وإيقافهم' },
  { code: 'approve_drivers', label: 'اعتماد السائقين الجدد', description: 'مراجعة طلبات الانضمام والتحقق من البطاقة الشخصية' },
  { code: 'manage_areas', label: 'إدارة المناطق والخريطة', description: 'إضافة وتعديل مناطق عدن وحدودها الجغرافية' },
  { code: 'manage_pricing', label: 'إدارة الأسعار', description: 'تحديد وتعديل أسعار المشاوير بين المناطق' },
  { code: 'review_complaints', label: 'مراجعة الشكاوى', description: 'متابعة الشكاوى والبلاغات واتخاذ الإجراءات' },
  { code: 'send_notifications', label: 'إرسال الإشعارات', description: 'إرسال تنبيهات للمستخدمين والسائقين' },
  { code: 'review_reports', label: 'مراجعة المحادثات المبلغ عنها', description: 'فحص البلاغات وفق سياسة الخصوصية' },
  { code: 'view_reports', label: 'الاطلاع على التقارير والسجلات', description: 'عرض الإحصائيات وسجل التدقيق والتصدير' },
  { code: 'manage_policies', label: 'إدارة سياسة الاستخدام', description: 'تعديل الشروط والأحكام وإصدار نسخ جديدة' },
];

export const VALIDATION_LIMITS = {
  UID_REGEX: /^[a-zA-Z0-9_-]+$/,
  UID_MAX: 128,
  NAME_MIN: 2,
  NAME_MAX: 100,
  PHONE_MIN: 7,
  PHONE_MAX: 20,
  PHONE_REGEX: /^\+?[0-9]{7,15}$/,
  EMAIL_MAX: 120,
  ADDRESS_MAX: 200,
  REASON_MAX: 300,
  POLICY_TITLE_MIN: 2,
  POLICY_TITLE_MAX: 120,
  POLICY_CONTENT_MIN: 10,
  POLICY_CONTENT_MAX: 15000,
  AUDIT_VALUE_MAX: 2000,
} as const;

export const SUPER_ADMIN_EMAIL = 'eng.shayea@gmail.com';

export interface UserProfile {
  uid: string;
  fullName: string;
  phone: string;
  email: string;
  address: string;
  role: UserRole;
  status: UserStatus;
  suspendedUntil: string;
  suspensionReason: string;
  phoneVerified: boolean;
  authProvider: AuthProviderType;
  policyAcceptedVersion: number;
  policyAcceptedAt: string;
  avatarKey?: string;
  avatarMimeType?: string;
  avatarUrl?: string;
  storageProvider?: 'firestore' | 'r2' | 'b2';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ModeratorRecord {
  uid: string;
  fullName: string;
  email: string;
  phone: string;
  permissions: ModeratorPermission[];
  status: 'active' | 'suspended_temp' | 'suspended_perm';
  suspendedUntil: string;
  assignedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PolicyDocument {
  id: string;
  title: string;
  content: string;
  version: number;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface AuditLogEntry {
  id?: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  actionType: string;
  targetType: string;
  targetId: string;
  previousValue: string;
  newValue: string;
  createdAt?: unknown;
}

export const SHOW_PRICES_PUBLICLY = false;
export const APP_CURRENCY_LABEL_AR = 'ر.ي';
export const APP_CURRENCY_FULL_AR = 'ريال يمني';
export const HIDDEN_PRICE_LABEL_AR = 'يُحدد السعر عبر السائق';
export const DRIVER_PRICE_MIN = 1;
export const DRIVER_PRICE_MAX = 1_000_000;

export interface AppSettings {
  id: string;
  cityDefault: string;
  allowDriverSelfRegister: boolean;
  maintenanceMode: boolean;
  showPricesPublicly?: boolean;
  supportPhone: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export type MediaOverrideMode = 'inherit' | 'allow' | 'deny';
export type MediaUploadContext =
  | 'profile_avatar'
  | 'chat_image'
  | 'vehicle_photo'
  | 'driver_personal_photo';

export interface RoleMediaPolicy {
  uploadMode: MediaOverrideMode;
  downloadMode: MediaOverrideMode;
}

export interface MediaPolicySettings {
  id: string;
  globalAllowUpload: boolean;
  globalAllowDownload: boolean;
  rolePolicies: Record<UserRole, RoleMediaPolicy>;
  /** Always true: Driver personal/ID photo in Add New Driver is unconditionally exempt. */
  exemptDriverPersonalPhotoUpload: boolean;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface MediaUserOverride {
  uid: string;
  fullName: string;
  role: UserRole;
  uploadMode: MediaOverrideMode;
  downloadMode: MediaOverrideMode;
  note: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface EffectiveMediaPolicy {
  allowUpload: boolean;
  allowDownload: boolean;
  uploadSource: 'user_override' | 'role' | 'global';
  downloadSource: 'user_override' | 'role' | 'global';
  exemptDriverPersonalPhotoUpload: true;
  loadedFromServer: boolean;
}

export const MEDIA_OVERRIDE_MODE_LABELS: Record<MediaOverrideMode, string> = {
  inherit: 'افتراضي (وراثة)',
  allow: 'مسموح',
  deny: 'ممنوع',
};

export const MEDIA_UPLOAD_DISABLED_MSG_AR = 'تم إيقاف رفع الصور من قبل المسؤول.';
export const MEDIA_DOWNLOAD_DISABLED_MSG_AR = 'تم إيقاف تنزيل وحفظ الصور من قبل المسؤول.';
export const DRIVER_PERSONAL_PHOTO_EXEMPTION_NOTE_AR =
  'الصورة الشخصية في نموذج إضافة سائق جديد مستثناة دائماً من قيود إيقاف رفع الصور.';

export type OfflineQueueOperationType =
  | 'create_profile'
  | 'update_profile'
  | 'accept_policy'
  | 'sync_location'
  | 'sync_driver_location'
  | 'update_driver_availability'
  | 'mark_notification_read'
  | 'create_trip_request'
  | 'submit_trip_rating'
  | 'create_complaint'
  | 'create_conversation'
  | 'send_chat_message';

export interface OfflineQueueItem {
  id: string;
  clientRequestId: string;
  type: OfflineQueueOperationType;
  uid: string;
  titleAr?: string;
  payload: Record<string, unknown>;
  createdAt: string;
  retries: number;
  lastError?: string;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'مسؤول النظام الرئيسي',
  moderator: 'مشرف النظام',
  driver: 'سائق باص / مركبة',
  passenger: 'راكب / مستخدم',
};

export const STATUS_LABELS: Record<UserStatus, string> = {
  active: 'نشط',
  suspended_temp: 'موقوف مؤقتاً',
  suspended_perm: 'موقوف نهائياً',
  deleted: 'محذوف',
};

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface AdenArea {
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
  createdBy: string;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type LocationSource = 'gps' | 'network' | 'manual';
export type LocationFreshnessStatus = 'live' | 'last_known' | 'unavailable';

export interface UserLocationRecord {
  uid: string;
  role: UserRole;
  lat: number;
  lng: number;
  accuracy: number;
  source: LocationSource;
  sharingEnabled: boolean;
  areaId: string;
  areaName: string;
  updatedAt?: string;
}

export type AreaPlaceCategory = 'branch' | 'street' | 'landmark' | 'station';

export const AREA_PLACE_CATEGORY_LABELS: Record<AreaPlaceCategory, string> = {
  branch: 'حي / فرع',
  street: 'شارع',
  landmark: 'معلم / مرفق',
  station: 'جولة / محطة',
};

export interface AreaPlace {
  id: string;
  areaId: string;
  areaName: string;
  name: string;
  category: AreaPlaceCategory;
  description: string;
  lat: number;
  lng: number;
  isActive: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type DriverApprovalStatus =
  | 'pending_review'
  | 'needs_completion'
  | 'approved'
  | 'rejected';

export type DriverAvailabilityStatus = 'available' | 'busy' | 'offline';
export type VehicleType = 'bus_micro' | 'bus_coaster' | 'van' | 'taxi';
export type DriverDocumentType = 'national_id' | 'passport' | 'driver_license';

export const DRIVER_APPROVAL_LABELS: Record<DriverApprovalStatus, string> = {
  pending_review: 'قيد المراجعة',
  needs_completion: 'بحاجة إلى استكمال البيانات',
  approved: 'مقبول ومعتمد',
  rejected: 'مرفوض',
};

export const DRIVER_AVAILABILITY_LABELS: Record<DriverAvailabilityStatus, string> = {
  available: 'متاح الآن',
  busy: 'مشغول بمشوار',
  offline: 'غير متصل',
};

export const VEHICLE_TYPE_LABELS: Record<VehicleType, string> = {
  bus_micro: 'باص صغير (دباب / هايس)',
  bus_coaster: 'باص كوستر / متوسط',
  van: 'مركبة عائلية / فوكسي',
  taxi: 'سيارة أجرة / خاصة',
};

export const DRIVER_DOC_TYPE_LABELS: Record<DriverDocumentType, string> = {
  national_id: 'بطاقة شخصية',
  passport: 'جواز سفر',
  driver_license: 'رخصة قيادة',
};

export type DriverAddedByRole = 'supervisor' | 'admin';

export type DriverSubscriptionStatus =
  | 'trial'
  | 'active'
  | 'reminder_due'
  | 'expired'
  | 'suspended';

export const DRIVER_SUBSCRIPTION_LABELS: Record<DriverSubscriptionStatus, string> = {
  trial: 'فترة تجريبية',
  active: 'رسمي نشط',
  reminder_due: 'مستحق خلال 3 أيام',
  expired: 'منتهي بانتظار التجديد',
  suspended: 'موقوف مؤقتاً',
};

export type SubscriptionPaymentType = 'official_activation' | 'renewal' | 'adjustment';

export interface SubscriptionPaymentRecord {
  id: string;
  driverId: string;
  driverUid: string;
  driverName: string;
  driverCode: string;
  addedByUid: string;
  paymentType: SubscriptionPaymentType;
  amount: number;
  currency: string;
  billingCycleDays: number;
  periodStartAt: string;
  periodEndAt: string;
  note: string;
  recordedByUid: string;
  recordedByName: string;
  recordedByRole: 'admin' | 'supervisor';
  paidAt?: unknown;
  createdAt?: unknown;
}

export interface DriverRecord {
  id: string;
  uid: string;
  driverCode: string;
  fullName: string;
  phone: string;
  whatsappPhone: string;
  city: string;
  areaId: string;
  areaName: string;
  address: string;
  vehicleType: VehicleType;
  vehicleModel: string;
  vehicleColor: string;
  plateNumber: string;
  seatCapacity: number;
  routeAreaIds: string[];
  routeSummary: string;
  approvalStatus: DriverApprovalStatus;
  availabilityStatus: DriverAvailabilityStatus;
  is24Hours?: boolean;
  availabilityMode?: '24h' | 'custom';
  availableFrom?: string;
  availableTo?: string;
  adminReviewNote: string;
  approvedBy: string;
  approvedAt: string;
  ratingAvg: number;
  ratingCount: number;
  tripsCount: number;
  isActive: boolean;
  vehiclePhotoData?: string;
  vehiclePhotoKey?: string;
  defaultPrice?: number;
  priceUpdatedAt?: string;
  priceUpdatedBy?: string;
  priceUpdatedByName?: string;
  addedByUid?: string;
  addedByName?: string;
  addedByPhone?: string;
  addedByRole?: DriverAddedByRole;
  addedAt?: unknown;
  // Monthly Subscription & Billing Lifecycle
  subscriptionStatus?: DriverSubscriptionStatus;
  isVisibleOnMap?: boolean;
  bookingEnabled?: boolean;
  trialStartAt?: string;
  trialEndAt?: string;
  monthlyFeeAmount?: number;
  currency?: string;
  billingCycleDays?: number;
  currentPeriodStartAt?: string;
  currentPeriodEndAt?: string;
  nextDueAt?: string;
  reminderDaysBefore?: number;
  reminderSentAt?: string;
  lastPaidAt?: string;
  lastPaidAmount?: number;
  lastPaidByUid?: string;
  lastPaidByRole?: DriverAddedByRole;
  convertedToOfficialAt?: string;
  convertedByUid?: string;
  suspendedAt?: string;
  suspendedByUid?: string;
  suspensionReason?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DriverDocumentRecord {
  driverId: string;
  uid: string;
  idType: DriverDocumentType;
  idNumber: string;
  fullNameOnId: string;
  birthDate: string;
  issuePlace: string;
  expiryDate: string;
  licenseNumber: string;
  idCardFrontData: string;
  vehiclePhotoData: string;
  idCardFrontKey?: string;
  vehiclePhotoKey?: string;
  ocrExtractedJson: string;
  ocrConfidence: 'high' | 'medium' | 'low' | 'manual';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OcrIdExtractionResult {
  fullName: string;
  idNumber: string;
  birthDate: string;
  issuePlace: string;
  expiryDate: string;
  documentType: DriverDocumentType;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
}

export interface DriverLocationRecord {
  driverId: string;
  uid: string;
  driverCode: string;
  lat: number;
  lng: number;
  accuracy: number;
  source: LocationSource;
  sharingEnabled: boolean;
  areaId: string;
  areaName: string;
  availabilityStatus: DriverAvailabilityStatus;
  updatedAt?: string;
}

export interface TransitRoute {
  id: string;
  name: string;
  originAreaId: string;
  originAreaName: string;
  destinationAreaId: string;
  destinationAreaName: string;
  stopAreaIds: string[];
  stopNamesSummary: string;
  estimatedMinutes: number;
  distanceKm: number;
  baseFareHint: number;
  isActive: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RankedDriverMatch {
  driver: DriverRecord;
  location: DriverLocationRecord | null;
  freshness: LocationFreshnessStatus;
  distanceKm: number | null;
  routeDistanceKm: number | null;
  coversOrigin: boolean;
  coversDestination: boolean;
  estimatedFareYer: number;
  matchScore: number;
  matchReasons: string[];
}

export type PricingVehicleScope = VehicleType | 'all';

export interface PricingRule {
  id: string;
  originAreaId: string;
  originAreaName: string;
  destinationAreaId: string;
  destinationAreaName: string;
  vehicleType: PricingVehicleScope;
  baseFareYer: number;
  perKmYer: number;
  minFareYer: number;
  maxFareYer: number;
  estimatedMinutes: number;
  notes: string;
  isActive: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TripRequestStatus =
  | 'pending_driver'
  | 'accepted_by_driver'
  | 'confirmed_by_passenger'
  | 'rejected_by_driver'
  | 'cancelled_by_passenger'
  | 'expired';

export const TRIP_REQUEST_STATUS_LABELS: Record<TripRequestStatus, string> = {
  pending_driver: 'بانتظار موافقة السائق',
  accepted_by_driver: 'وافق السائق — بانتظار تأكيدك النهائي',
  confirmed_by_passenger: 'تم التأكيد المتبادل وإنشاء المشوار',
  rejected_by_driver: 'مرفوض من السائق',
  cancelled_by_passenger: 'ملغي من الراكب',
  expired: 'منتهي الصلاحية',
};

export interface TripRequestRecord {
  id: string;
  passengerUid: string;
  passengerName: string;
  passengerPhone: string;
  driverId: string;
  driverUid: string;
  driverCode: string;
  driverName: string;
  driverPhone: string;
  vehicleType: VehicleType;
  plateNumber: string;
  originAreaId: string;
  originAreaName: string;
  originLabel: string;
  originLat: number;
  originLng: number;
  destinationAreaId: string;
  destinationAreaName: string;
  destinationLabel: string;
  destinationLat: number;
  destinationLng: number;
  distanceKm: number;
  passengersCount: number;
  estimatedFareYer: number;
  proposedFareYer: number;
  agreedFareYer: number;
  pricingRuleId: string;
  pricingSource: 'official' | 'estimated';
  passengerNote: string;
  driverResponseNote: string;
  status: TripRequestStatus;
  acceptedAt: string;
  confirmedAt: string;
  rejectedReason: string;
  cancelledReason: string;
  tripId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TripStatus =
  | 'confirmed'
  | 'driver_en_route'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  confirmed: 'مؤكد — بانتظار تحرك السائق',
  driver_en_route: 'السائق في طريقه إليك',
  in_progress: 'المشوار جارٍ الآن',
  completed: 'مكتمل ومنجز',
  cancelled: 'ملغي',
};

export interface TripRecord {
  id: string;
  tripCode: string;
  requestId: string;
  passengerUid: string;
  passengerName: string;
  passengerPhone: string;
  driverId: string;
  driverUid: string;
  driverCode: string;
  driverName: string;
  driverPhone: string;
  vehicleType: VehicleType;
  plateNumber: string;
  originAreaId: string;
  originAreaName: string;
  originLabel: string;
  originLat: number;
  originLng: number;
  destinationAreaId: string;
  destinationAreaName: string;
  destinationLabel: string;
  destinationLat: number;
  destinationLng: number;
  distanceKm: number;
  passengersCount: number;
  fareYer: number;
  pricingRuleId: string;
  status: TripStatus;
  startedAt: string;
  completedAt: string;
  cancelledBy: 'passenger' | 'driver' | 'admin' | '';
  cancellationReason: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TripScheduleStatus =
  | 'scheduled'
  | 'driver_accepted'
  | 'reminder_sent'
  | 'converted_to_trip'
  | 'cancelled'
  | 'expired';

export const TRIP_SCHEDULE_STATUS_LABELS: Record<TripScheduleStatus, string> = {
  scheduled: 'مجدول — بانتظار قبول سائق',
  driver_accepted: 'تم القبول — جاهز عند الموعد',
  reminder_sent: 'تم إرسال التذكير — اقترب الموعد',
  converted_to_trip: 'تم تحويله إلى مشوار نشط',
  cancelled: 'ملغي',
  expired: 'منتهي الموعد',
};

export interface TripScheduleRecord {
  id: string;
  scheduleCode: string;
  passengerUid: string;
  passengerName: string;
  passengerPhone: string;
  driverId: string;
  driverUid: string;
  driverCode: string;
  driverName: string;
  driverPhone: string;
  isOpenRequest: boolean;
  vehicleType: VehicleType | 'all';
  plateNumber: string;
  originAreaId: string;
  originAreaName: string;
  originLabel: string;
  originLat: number;
  originLng: number;
  destinationAreaId: string;
  destinationAreaName: string;
  destinationLabel: string;
  destinationLat: number;
  destinationLng: number;
  distanceKm: number;
  passengersCount: number;
  estimatedFareYer: number;
  proposedFareYer: number;
  pricingRuleId: string;
  scheduledAt: string;
  reminderMinutesBefore: number;
  reminderSentAt: string;
  notes: string;
  status: TripScheduleStatus;
  convertedTripId: string;
  cancelledReason: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type NotificationType =
  | 'trip_request_new'
  | 'trip_request_accepted'
  | 'trip_request_rejected'
  | 'trip_confirmed'
  | 'trip_driver_en_route'
  | 'trip_started'
  | 'trip_completed'
  | 'trip_cancelled'
  | 'trip_rated'
  | 'schedule_new'
  | 'schedule_accepted'
  | 'schedule_reminder'
  | 'chat_message'
  | 'complaint_new'
  | 'complaint_updated'
  | 'admin_broadcast'
  | 'driver_status_update';

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  trip_request_new: 'طلب مشوار جديد',
  trip_request_accepted: 'قبول طلب المشوار',
  trip_request_rejected: 'رفض طلب المشوار',
  trip_confirmed: 'تأكيد مشوار رسمي',
  trip_driver_en_route: 'السائق في الطريق',
  trip_started: 'بدء المشوار',
  trip_completed: 'اكتمال المشوار',
  trip_cancelled: 'إلغاء مشوار',
  trip_rated: 'تقييم مشوار جديد',
  schedule_new: 'جدولة مشوار مستقبلي',
  schedule_accepted: 'قبول مشوار مجدول',
  schedule_reminder: 'تذكير بموعد مشوار',
  chat_message: 'رسالة محادثة جديدة',
  complaint_new: 'شكوى أو بلاغ جديد',
  complaint_updated: 'تحديث حالة الشكوى',
  admin_broadcast: 'تنبيه إداري عام',
  driver_status_update: 'تحديث حالة السائق',
};

export interface NotificationRecord {
  id: string;
  recipientUid: string;
  recipientRole: UserRole | 'all';
  senderUid: string;
  senderName: string;
  type: NotificationType;
  title: string;
  body: string;
  targetSection: string;
  targetEntityId: string;
  isRead: boolean;
  readAt: string;
  isBroadcast: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DeviceTokenRecord {
  uid: string;
  token: string;
  permission: 'default' | 'granted' | 'denied' | 'unsupported';
  platform: string;
  userAgent: string;
  notificationsEnabled: boolean;
  updatedAt?: unknown;
}

export type ChatMessageType = 'text' | 'image' | 'audio';
export type ChatMessageStatus = 'sent' | 'delivered' | 'read';

export interface ConversationRecord {
  id: string;
  participantUids: string[];
  passengerUid: string;
  passengerName: string;
  driverUid: string;
  driverName: string;
  driverId: string;
  driverCode: string;
  tripId: string;
  lastMessagePreview: string;
  lastMessageType: ChatMessageType;
  lastSenderUid: string;
  lastMessageAt: string;
  unreadByPassenger: number;
  unreadByDriver: number;
  isReported: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatMessageAttachment {
  id: string;
  kind: 'image' | 'audio';
  mediaDataUrl: string;
  mediaKey?: string;
  storageProvider?: 'firestore' | 'r2' | 'b2';
  mediaMimeType: string;
  audioDurationSec?: number;
}

export interface ChatMessageRecord {
  id: string;
  conversationId: string;
  senderUid: string;
  senderName: string;
  recipientUid: string;
  type: ChatMessageType;
  body: string;
  mediaDataUrl: string;
  mediaKey?: string;
  storageProvider?: 'firestore' | 'r2' | 'b2';
  mediaMimeType: string;
  audioDurationSec: number;
  attachments?: ChatMessageAttachment[];
  status: ChatMessageStatus;
  deliveredAt: string;
  readAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ChatReportStatus = 'open' | 'reviewed' | 'action_taken' | 'dismissed';

export const CHAT_REPORT_STATUS_LABELS: Record<ChatReportStatus, string> = {
  open: 'قيد المراجعة',
  reviewed: 'تم الاطلاع',
  action_taken: 'تم اتخاذ إجراء',
  dismissed: 'مغلق / لا توجد مخالفة',
};

export interface ChatReportRecord {
  id: string;
  conversationId: string;
  messageId: string;
  reporterUid: string;
  reporterName: string;
  reportedUid: string;
  reportedName: string;
  reason: string;
  messageExcerpt: string;
  conversationContextJson: string;
  status: ChatReportStatus;
  reviewedBy: string;
  reviewNote: string;
  reviewedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TripRatingRecord {
  id: string; // == tripId
  tripId: string;
  tripCode: string;
  passengerUid: string;
  passengerName: string;
  driverId: string;
  driverUid: string;
  driverCode: string;
  driverName: string;
  originAreaId: string;
  originAreaName: string;
  destinationAreaId: string;
  destinationAreaName: string;
  driverStars: number;
  appStars: number;
  comment: string;
  appComment: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ComplaintCategory =
  | 'driver_behavior'
  | 'fare_overcharge'
  | 'safety'
  | 'route_deviation'
  | 'app_issue'
  | 'passenger_behavior'
  | 'other';

export const COMPLAINT_CATEGORY_LABELS: Record<ComplaintCategory, string> = {
  driver_behavior: 'سلوك السائق أو التأخير',
  fare_overcharge: 'مخالفة التسعيرة الرسمية',
  safety: 'السلامة والقيادة',
  route_deviation: 'تغيير خط السير',
  app_issue: 'مشكلة تقنية في التطبيق',
  passenger_behavior: 'سلوك الراكب',
  other: 'ملاحظة أو شكوى أخرى',
};

export type ComplaintStatus = 'open' | 'under_review' | 'resolved' | 'rejected';

export const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, string> = {
  open: 'جديدة — بانتظار المراجعة',
  under_review: 'قيد التحقيق والمتابعة',
  resolved: 'تمت المعالجة والحل',
  rejected: 'مغلقة / مرفوضة',
};

export type ComplaintPriority = 'low' | 'medium' | 'high';

export const COMPLAINT_PRIORITY_LABELS: Record<ComplaintPriority, string> = {
  low: 'منخفضة',
  medium: 'متوسطة',
  high: 'عاجلة',
};

export interface ComplaintRecord {
  id: string;
  complaintCode: string;
  reporterUid: string;
  reporterName: string;
  reporterPhone: string;
  reporterRole: UserRole;
  againstUid: string;
  againstName: string;
  againstRole: UserRole | '';
  driverId: string;
  driverCode: string;
  tripId: string;
  tripCode: string;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  subject: string;
  description: string;
  status: ComplaintStatus;
  assignedStaffUid: string;
  reviewedByName: string;
  resolutionNote: string;
  resolvedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}


