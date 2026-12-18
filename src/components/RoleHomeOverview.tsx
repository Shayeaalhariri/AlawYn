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
  User,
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

interface OverviewCard {
  id: NavSection;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  featured?: boolean;
  amber?: boolean;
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

  const dailyCards: OverviewCard[] = [
    {
      id: 'map',
      title: 'خريطة عدن التفاعلية',
      description: 'عرض المديريات، تحديد الموقع المباشر GPS، واختيار نقطة الانطلاق والوجهة.',
      icon: Map,
      featured: true,
    },
    {
      id: 'buses',
      title: 'خريطة الباصات والبحث بالكود',
      description: 'تصفح مواقع السائقين المعتمدين، البحث برقم اللوحة أو كود السائق، ومعرفة الجاهزية.',
      icon: Bus,
    },
    {
      id: 'trips',
      title: 'مركز المشاوير والطلبات',
      description: 'متابعة طلبات المشاوير، الموافقة المتبادلة، ولوحة السائق لتشغيل الرحلات.',
      icon: Navigation,
    },
    {
      id: 'schedules',
      title: 'المشاوير المجدولة',
      description: 'حجز رحلات مستقبلية مع تذكير تلقائي وتحويل مباشر لمشوار نشط.',
      icon: CalendarClock,
    },
    {
      id: 'chat',
      title: 'المحادثات الفورية',
      description: 'تواصل مباشر بين الراكب والسائق بالرسائل النصية والصوتية والصور وإيصالات القراءة.',
      icon: MessageCircle,
    },
    {
      id: 'notifications',
      title: 'مركز الإشعارات والتنبيهات',
      description: 'متابعة تنبيهات المشاوير والجدولة وإعلانات الإدارة للركاب والسائقين.',
      icon: Bell,
    },
    {
      id: 'complaints',
      title: 'الشكاوى والبلاغات',
      description: 'تقديم ومراجعة البلاغات عن المشاوير والتسعيرة ومتابعة قرارات المعالجة.',
      icon: MessageSquareWarning,
      amber: true,
    },
    {
      id: 'profile',
      title: 'الملف الشخصي والمزامنة',
      description: 'تحديث الاسم ورقم الهاتف وعنوان السكن وإدارة حالة المزامنة والتثبيت.',
      icon: User,
    },
  ];

  const adminCards: OverviewCard[] = [];

  if (
    isSuperAdmin ||
    (isModerator && (perms.includes('view_reports') || perms.includes('review_complaints')))
  ) {
    adminCards.push({
      id: 'analytics',
      title: 'التحليلات وتصدير التقارير',
      description: 'مؤشرات الأداء والإيرادات والتقييمات وتصدير الجداول بصيغ Excel وCSV وPDF.',
      icon: BarChart3,
    });
  }
  if (isSuperAdmin || (isModerator && perms.includes('manage_pricing'))) {
    adminCards.push({
      id: 'pricing',
      title: 'إدارة التسعير الرسمي',
      description: 'تحديد أجرة الخطوط الرسمية بين مديريات عدن والحد الأدنى والأعلى لكل مركبة.',
      icon: Coins,
    });
  }
  if (
    isSuperAdmin ||
    (isModerator && (perms.includes('manage_drivers') || perms.includes('approve_drivers')))
  ) {
    adminCards.push({
      id: 'drivers',
      title: 'إدارة واعتماد السائقين',
      description: 'مراجعة طلبات الانضمام، فحص البطاقات واستخراج OCR، واعتماد السائقين والمركبات.',
      icon: Bus,
    });
  }
  if (isSuperAdmin || (isModerator && perms.includes('manage_areas'))) {
    adminCards.push({
      id: 'areas',
      title: 'إدارة مناطق عدن',
      description: 'إضافة وتعديل وحذف المناطق وتحديد مراكزها وحدودها على الخريطة.',
      icon: Map,
    });
  }
  if (isSuperAdmin || (isModerator && perms.includes('manage_users'))) {
    adminCards.push({
      id: 'users',
      title: 'إدارة المستخدمين',
      description: 'عرض الحسابات المسجلة، تعديل البيانات، الإيقاف المؤقت أو النهائي.',
      icon: Users,
    });
  }
  if (isSuperAdmin) {
    adminCards.push({
      id: 'moderators',
      title: 'المشرفون والصلاحيات',
      description: 'تعيين المشرفين وتحديد صلاحيات كل مشرف بشكل مستقل أو إيقافهم.',
      icon: Shield,
    });
  }
  if (isSuperAdmin || (isModerator && perms.includes('manage_policies'))) {
    adminCards.push({
      id: 'policies',
      title: 'السياسة والإعدادات',
      description: 'تحديث شروط الاستخدام وإصدار نسخ جديدة وإعدادات مدينة عدن.',
      icon: FileText,
    });
  }
  if (isSuperAdmin || (isModerator && perms.includes('view_reports'))) {
    adminCards.push({
      id: 'audit',
      title: 'سجل التدقيق',
      description: 'مراجعة جميع الحركات الإدارية وتغييرات الصلاحيات والحسابات.',
      icon: History,
    });
  }

  const renderCard = (card: OverviewCard) => {
    const Icon = card.icon;
    return (
      <button
        key={card.id}
        type="button"
        onClick={() => onNavigate(card.id)}
        className={`text-right rounded-2xl border p-5 transition-all group cursor-pointer ${
          card.featured
            ? 'border-teal-600/35 bg-teal-50/50 dark:bg-teal-950/35 hover:border-teal-600'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-teal-600/50'
        }`}
      >
        <div className="flex items-center justify-between">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-xl ${
              card.featured
                ? 'bg-teal-700 dark:bg-teal-600 text-white'
                : card.amber
                ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                : 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
            }`}
          >
            <Icon className="h-5 w-5" />
          </div>
          <ArrowLeft className="h-4 w-4 text-slate-400 group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors" />
        </div>
        <h3 className="mt-4 text-base font-bold text-slate-900 dark:text-white">
          {card.title}
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          {card.description}
        </p>
      </button>
    );
  };

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="max-w-2xl">
          <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">
            {ROLE_LABELS[profile.role]} · مدينة عدن
          </div>
          <h1 className="mt-1.5 text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
            أهلاً بك، {profile.fullName}
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {isSuperAdmin
              ? 'تدير المنصة بصلاحيات المسؤول الرئيسي الكاملة: متابعة المشاوير، اعتماد السائقين، ضبط التسعيرة، وإدارة المناطق والتقارير.'
              : isModerator
              ? 'تم تفعيل واجهة الإشراف الخاصة بك وفق الصلاحيات الممنوحة من إدارة المنصة.'
              : profile.role === 'driver'
              ? 'حسابك مفعّل كسائق باص معتمد. يمكنك إدارة مركبتك وحالة توفرك واستقبال طلبات المشاوير.'
              : 'حسابك نشط وجاهز للتنقل داخل مدينة عدن واستعراض الخطوط وحجز المشاوير.'}
          </p>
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

      {/* Core Navigation Grid */}
      <section className="space-y-3">
        <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
          الخدمات اليومية والتنقل
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {dailyCards.map(renderCard)}
        </div>
      </section>

      {/* Admin & Management Grid */}
      {adminCards.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
            الإدارة والرقابة والتقارير
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {adminCards.map(renderCard)}
          </div>
        </section>
      )}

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
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3 py-2.5"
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
    </div>
  );
};
