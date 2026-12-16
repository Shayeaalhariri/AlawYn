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

export interface AppSettings {
  id: string;
  cityDefault: string;
  allowDriverSelfRegister: boolean;
  maintenanceMode: boolean;
  supportPhone: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface OfflineQueueItem {
  id: string;
  clientRequestId: string;
  type: 'update_profile' | 'accept_policy' | 'sync_location';
  uid: string;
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
  adminReviewNote: string;
  approvedBy: string;
  approvedAt: string;
  ratingAvg: number;
  ratingCount: number;
  tripsCount: number;
  isActive: boolean;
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
