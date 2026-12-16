import React from 'react';
import {
  ArrowLeft,
  BarChart3,
  Bell,
  Bus,
  CalendarClock,
  Coins,
  FileText,
  History,
  Map,
  MessageCircle,
  MessageSquareWarning,
  Navigation,
  Shield,
  Users,
} from 'lucide-react';
import {
  MODERATOR_PERMISSIONS_CATALOG,
  type ModeratorRecord,
  ROLE_LABELS,
  type UserProfile,
} from '../types';
import { SyncStatusBar } from './SyncStatusBar';

export type NavSection =
  | 'map'
  | 'buses'
  | 'trips'
  | 'schedules'
  | 'chat'
  | 'notifications'
  | 'complaints'
  | 'analytics'
  | 'overview'
  | 'drivers'
  | 'pricing'
  | 'driver_apply'
  | 'areas'
  | 'users'
  | 'moderators'
  | 'policies'
  | 'audit'
  | 'profile';

interface RoleHomeOverviewProps {
  profile: UserProfile;
  moderatorRecord: ModeratorRecord | null;
  isOnline: boolean;
  pendingCount: number;
  lastSyncAt: string | null;
  isSyncing: boolean;
  onManualSync: () => void;
  onNavigate: (section: NavSection) => void;
}

export const RoleHomeOverview: React.FC<RoleHomeOverviewProps> = ({
  profile,
  moderatorRecord,
  isOnline,
  pendingCount,
  lastSyncAt,
  isSyncing,
  onManualSync,
  onNavigate,
}) => {
  const isSuperAdmin = profile.role === 'super_admin';
  const isModerator = profile.role === 'moderator';
  const perms = moderatorRecord?.permissions ?? [];

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="text-xs font-semibold text-teal-800 dark:text-teal-400">
              {ROLE_LABELS[profile.role]} · مدينة عدن
            </div>
            <h1 className="mt-1.5 text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
              أهلاً بك، {profile.fullName}
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {isSuperAdmin
                ? 'أنت تدير النظام بصلاحيات المسؤول الرئيسي الكاملة. يمكنك إدارة المستخدمين، تعيين المشرفين وتخصيص صلاحياتهم، تحديث سياسة الاستخدام، ومراقبة سجل التدقيق.'
                : isModerator
                ? 'تم تفعيل واجهة الإشراف الخاصة بك وفق الصلاحيات الممنوحة من مسؤول النظام الرئيسي.'
                : profile.role === 'driver'
                ? 'تم تفعيل حسابك كسائق باص معتمد. يمكنك إدارة ملف مركبتك وحالة توفرك من قسم «ملف السائق»، واستخدام خريطة عدن.'
                : 'حسابك نشط وجاهز. يمكنك استعراض خريطة عدن بفروعها ومعالمها، أو التقديم للانضمام كسائق باص.'}
            </p>
          </div>
        </div>
      </div>

      {/* Offline & Sync Health */}
      <SyncStatusBar
        isOnline={isOnline}
        pendingCount={pendingCount}
        lastSyncAt={lastSyncAt}
        isSyncing={isSyncing}
        onManualSync={onManualSync}
      />

      {/* Active Phase 1 & 2 Quick Actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('map')}
          className="text-right rounded-2xl border border-teal-700/30 bg-teal-50/40 dark:bg-teal-950/30 p-5 hover:border-teal-700 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-800 text-white">
              <Map className="h-5 w-5" />
            </div>
            <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
            خريطة عدن التفاعلية
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            عرض المناطق، تحديد الموقع المباشر GPS، واختيار نقطة الانطلاق والوجهة.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('buses')}
          className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
              <Bus className="h-5 w-5" />
            </div>
            <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
            خريطة الباصات والبحث بالكود
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            تصفح مواقع السائقين المعتمدين، البحث برقم اللوحة أو كود السائق، ومعرفة حالة التوفر.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('trips')}
          className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
              <Navigation className="h-5 w-5" />
            </div>
            <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
            مركز المشاوير والطلبات
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            متابعة طلبات المشاوير، الموافقة المتبادلة، ولوحة السائق لتشغيل الرحلات.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('schedules')}
          className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
              <CalendarClock className="h-5 w-5" />
            </div>
            <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
            المشاوير المجدولة
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            حجز رحلات مستقبلية مع تذكير تلقائي من الخادم وتحويل مباشر لمشوار نشط.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('chat')}
          className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
              <MessageCircle className="h-5 w-5" />
            </div>
            <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
            المحادثات الفورية
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            محادثة خاصة بين الراكب والسائق بالرسائل النصية والصوتية والصور وإيصالات القراءة.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('notifications')}
          className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
              <Bell className="h-5 w-5" />
            </div>
            <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
            مركز الإشعارات والتنبيهات
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            متابعة تنبيهات المشاوير والجدولة وإرسال إعلانات الإدارة للركاب والسائقين.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('complaints')}
          className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
              <MessageSquareWarning className="h-5 w-5" />
            </div>
            <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
            الشكاوى والبلاغات
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            تقديم ومراجعة البلاغات عن المشاوير والتسعيرة ومتابعة قرارات المعالجة.
          </p>
        </button>

        {(isSuperAdmin ||
          (isModerator && (perms.includes('view_reports') || perms.includes('review_complaints')))) && (
          <button
            type="button"
            onClick={() => onNavigate('analytics')}
            className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                <BarChart3 className="h-5 w-5" />
              </div>
              <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
              التحليلات وتصدير التقارير
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              مؤشرات الأداء والإيرادات والتقييمات وتصدير الجداول بصيغ Excel وCSV وPDF.
            </p>
          </button>
        )}

        {(isSuperAdmin || (isModerator && perms.includes('manage_pricing'))) && (
          <button
            type="button"
            onClick={() => onNavigate('pricing')}
            className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                <Coins className="h-5 w-5" />
              </div>
              <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
              إدارة التسعير الرسمي
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              تحديد أجرة الخطوط الرسمية بين مديريات عدن والحد الأدنى والأعلى لكل مركبة.
            </p>
          </button>
        )}

        {(isSuperAdmin ||
          (isModerator && (perms.includes('manage_drivers') || perms.includes('approve_drivers')))) && (
          <button
            type="button"
            onClick={() => onNavigate('drivers')}
            className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                <Bus className="h-5 w-5" />
              </div>
              <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
              إدارة واعتماد السائقين
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              مراجعة طلبات الانضمام، فحص البطاقات وبيانات OCR، واعتماد السائقين والمركبات.
            </p>
          </button>
        )}

        {(isSuperAdmin || (isModerator && perms.includes('manage_areas'))) && (
          <button
            type="button"
            onClick={() => onNavigate('areas')}
            className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                <Map className="h-5 w-5" />
              </div>
              <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
              إدارة مناطق عدن
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              إضافة وتعديل وحذف المناطق وتحديد مراكزها وحدودها على الخريطة.
            </p>
          </button>
        )}

        {(isSuperAdmin || (isModerator && perms.includes('manage_users'))) && (
          <button
            type="button"
            onClick={() => onNavigate('users')}
            className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                <Users className="h-5 w-5" />
              </div>
              <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
              إدارة المستخدمين
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              عرض الحسابات المسجلة، تعديل البيانات، الإيقاف المؤقت أو النهائي.
            </p>
          </button>
        )}

        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => onNavigate('moderators')}
            className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                <Shield className="h-5 w-5" />
              </div>
              <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
              المشرفون والصلاحيات
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              تعيين المشرفين وتحديد صلاحيات كل مشرف بشكل مستقل أو إيقافهم.
            </p>
          </button>
        )}

        {(isSuperAdmin || (isModerator && perms.includes('manage_policies'))) && (
          <button
            type="button"
            onClick={() => onNavigate('policies')}
            className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                <FileText className="h-5 w-5" />
              </div>
              <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
              السياسة والإعدادات
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              تحديث شروط الاستخدام وإصدار نسخ جديدة وإعدادات مدينة عدن.
            </p>
          </button>
        )}

        {(isSuperAdmin || (isModerator && perms.includes('view_reports'))) && (
          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                <History className="h-5 w-5" />
              </div>
              <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
              سجل التدقيق
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              مراجعة جميع الحركات الإدارية وتغييرات الصلاحيات والحسابات.
            </p>
          </button>
        )}

        <button
          type="button"
          onClick={() => onNavigate('profile')}
          className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-teal-700/50 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              <Bus className="h-5 w-5" />
            </div>
            <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
            الملف الشخصي والبيانات المحلية
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            تحديث الاسم، رقم الهاتف، عنوان السكن، وإدارة التثبيت والمزامنة.
          </p>
        </button>
      </div>

      {/* Moderator Active Permissions Summary */}
      {isModerator && moderatorRecord && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            صلاحياتك المفعّلة في النظام
          </h3>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {moderatorRecord.permissions.map((code) => {
              const info = MODERATOR_PERMISSIONS_CATALOG.find((c) => c.code === code);
              return (
                <div
                  key={code}
                  className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3 py-2"
                >
                  <div className="font-bold text-slate-800 dark:text-slate-200">
                    {info?.label || code}
                  </div>
                  {info?.description && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {info.description}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Platform Security & Offline Sync Readiness */}
      <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-5 flex items-start gap-4">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-700 text-white shrink-0">
          <Shield className="h-5 w-5" />
        </div>
        <div>
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            المنصة مكتملة ومحصّنة: المزامنة الذكية أوفلاين والأمان الشامل
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            تم تفعيل التحقق التشفيري الكامل للهوية والجلسة دون تخزين بيانات حساسة غير آمنة، وتغطية طابور المزامنة المحلي لطلبات المشاوير والمواقع والتقييمات والشكاوى وإيصالات القراءة، مع دعم تحديث تطبيق PWA تلقائياً دون فقدان البيانات المحلية.
          </p>
        </div>
      </div>
    </div>
  );
};
