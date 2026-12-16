import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Bus,
  CalendarClock,
  Coins,
  FileText,
  History,
  Home,
  Map,
  MapPin,
  MessageCircle,
  MessageSquareWarning,
  Moon,
  MoreVertical,
  Navigation,
  Shield,
  Sun,
  User,
  Users,
} from 'lucide-react';
import {
  type DriverRecord,
  type ModeratorRecord,
  ROLE_LABELS,
  type UserProfile,
} from '../types';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';
import type { NavSection } from './RoleHomeOverview';

interface DashboardShellProps {
  profile: UserProfile;
  moderatorRecord: ModeratorRecord | null;
  myDriverRecord: DriverRecord | null;
  allowDriverSelfRegister: boolean;
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  isOnline: boolean;
  pendingCount: number;
  unreadNotificationsCount?: number;
  unreadChatsCount?: number;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  children: React.ReactNode;
}

export const DashboardShell: React.FC<DashboardShellProps> = ({
  profile,
  moderatorRecord,
  myDriverRecord,
  allowDriverSelfRegister,
  activeSection,
  onSelectSection,
  isOnline,
  pendingCount,
  unreadNotificationsCount = 0,
  unreadChatsCount = 0,
  theme,
  onToggleTheme,
  children,
}) => {
  const [showThreeDotsMenu, setShowThreeDotsMenu] = useState(false);

  const navItems = useMemo(() => {
    const isSuperAdmin = profile.role === 'super_admin';
    const isModerator = profile.role === 'moderator';
    const perms = moderatorRecord?.permissions ?? [];

    const items: {
      id: NavSection;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: number;
    }[] = [
      { id: 'map', label: 'خريطة عدن', icon: Map },
      { id: 'buses', label: 'خريطة الباصات', icon: Bus },
      { id: 'trips', label: 'مشاويري', icon: Navigation },
      { id: 'schedules', label: 'المشاوير المجدولة', icon: CalendarClock },
      {
        id: 'chat',
        label: 'المحادثات',
        icon: MessageCircle,
        badge: unreadChatsCount > 0 ? unreadChatsCount : undefined,
      },
      {
        id: 'notifications',
        label: 'الإشعارات',
        icon: Bell,
        badge: unreadNotificationsCount > 0 ? unreadNotificationsCount : undefined,
      },
      { id: 'complaints', label: 'الشكاوى والبلاغات', icon: MessageSquareWarning },
    ];

    if (isSuperAdmin || isModerator) {
      items.push({ id: 'overview', label: 'لوحة القيادة', icon: Home });
    }
    if (
      isSuperAdmin ||
      (isModerator && (perms.includes('view_reports') || perms.includes('review_complaints')))
    ) {
      items.push({ id: 'analytics', label: 'التحليلات والتقارير', icon: BarChart3 });
    }
    if (
      isSuperAdmin ||
      (isModerator && (perms.includes('manage_drivers') || perms.includes('approve_drivers')))
    ) {
      items.push({ id: 'drivers', label: 'السائقون', icon: Bus });
    }
    if (isSuperAdmin || (isModerator && perms.includes('manage_pricing'))) {
      items.push({ id: 'pricing', label: 'التسعير الرسمي', icon: Coins });
    }
    if (isSuperAdmin || (isModerator && perms.includes('manage_areas'))) {
      items.push({ id: 'areas', label: 'المناطق والحدود', icon: MapPin });
    }
    if (isSuperAdmin || (isModerator && perms.includes('manage_users'))) {
      items.push({ id: 'users', label: 'المستخدمون', icon: Users });
    }
    if (isSuperAdmin) {
      items.push({ id: 'moderators', label: 'المشرفون', icon: Shield });
    }
    if (isSuperAdmin || (isModerator && perms.includes('manage_policies'))) {
      items.push({ id: 'policies', label: 'السياسة والإعدادات', icon: FileText });
    }
    if (isSuperAdmin || (isModerator && perms.includes('view_reports'))) {
      items.push({ id: 'audit', label: 'سجل التدقيق', icon: History });
    }
    if (
      profile.role === 'driver' ||
      (profile.role === 'passenger' && (allowDriverSelfRegister || Boolean(myDriverRecord)))
    ) {
      items.push({
        id: 'driver_apply',
        label:
          profile.role === 'driver' || myDriverRecord?.approvalStatus === 'approved'
            ? 'ملف السائق'
            : myDriverRecord
            ? 'متابعة طلب السائق'
            : 'انضم كسائق باص',
        icon: Bus,
      });
    }
    items.push({ id: 'profile', label: 'حسابي', icon: User });
    return items;
  }, [
    profile.role,
    moderatorRecord,
    allowDriverSelfRegister,
    myDriverRecord,
    unreadChatsCount,
    unreadNotificationsCount,
  ]);

  const showDriverApplyCta =
    profile.role === 'driver' ||
    (profile.role === 'passenger' && (allowDriverSelfRegister || Boolean(myDriverRecord)));

  const driverCtaLabel =
    profile.role === 'driver' || myDriverRecord?.approvalStatus === 'approved'
      ? 'ملف السائق والمركبة'
      : myDriverRecord
      ? 'حالة طلب السائق'
      : 'انضم إلينا كسائق باص';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:right-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="h-16 px-5 flex items-center border-b border-slate-100 dark:border-slate-800">
          <BrandLogo size="sm" />
        </div>

        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {navItems
            .filter((item) => item.id !== 'driver_apply')
            .map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectSection(item.id)}
                  className={`w-full flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-teal-800 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`font-mono-tabular text-[11px] font-extrabold px-1.5 py-0.5 rounded-md ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-amber-400 text-slate-950'
                      }`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </button>
              );
            })}

          {showDriverApplyCta && (
            <button
              type="button"
              onClick={() => onSelectSection('driver_apply')}
              className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors mt-4 border whitespace-nowrap ${
                activeSection === 'driver_apply'
                  ? 'bg-teal-800 text-white border-teal-800'
                  : 'text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 border-teal-800/15 dark:border-teal-400/20'
              }`}
            >
              <Bus className="h-4 w-4 shrink-0" />
              <span>{driverCtaLabel}</span>
            </button>
          )}
        </nav>

        <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <div className="font-bold text-slate-900 dark:text-white truncate">
              {profile.fullName}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 truncate">
              <span>{ROLE_LABELS[profile.role]}</span>
              {myDriverRecord?.approvalStatus === 'approved' && (
                <span className="font-mono-tabular text-[10px] font-bold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 px-1.5 py-0.5 rounded">
                  {myDriverRecord.driverCode}
                </span>
              )}
            </div>
          </div>
          <PWAInstallButton variant="compact" />
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pr-64 flex flex-col min-w-0 pb-20 lg:pb-0">
        {/* Top Bar (3-Zone Contract) */}
        <header className="sticky top-0 z-20 h-14 sm:h-16 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md">
          <div className="h-full max-w-6xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="lg:hidden">
                <BrandLogo size="sm" />
              </div>
              <h2 className="hidden lg:block text-base font-bold text-slate-900 dark:text-white truncate">
                {navItems.find((i) => i.id === activeSection)?.label || 'على وين'}
              </h2>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
              <span
                className={
                  isOnline
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-amber-600 font-semibold'
                }
              >
                {isOnline ? 'متصل' : 'دون إنترنت'}
              </span>
              {pendingCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-amber-600">
                    معلّق: {pendingCount}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 relative">
              <button
                type="button"
                onClick={() => onSelectSection('notifications')}
                aria-label="الإشعارات"
                className={`relative flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
                  activeSection === 'notifications'
                    ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Bell className="h-4 w-4" />
                {unreadNotificationsCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono-tabular font-extrabold flex items-center justify-center">
                    {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={() => setShowThreeDotsMenu((s) => !s)}
                aria-label="المزيد من الخيارات"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {showThreeDotsMenu && (
                <div className="absolute left-0 top-12 w-64 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg p-2 z-50 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowThreeDotsMenu(false);
                      onSelectSection('schedules');
                    }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                  >
                    <CalendarClock className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                    <span>المشاوير المجدولة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowThreeDotsMenu(false);
                      onSelectSection('chat');
                    }}
                    className="w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                  >
                    <span className="flex items-center gap-2.5">
                      <MessageCircle className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                      <span>المحادثات الفورية</span>
                    </span>
                    {unreadChatsCount > 0 && (
                      <span className="font-mono-tabular text-[11px] font-bold bg-amber-400 text-slate-950 px-1.5 py-0.5 rounded-md">
                        {unreadChatsCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowThreeDotsMenu(false);
                      onSelectSection('notifications');
                    }}
                    className="w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bell className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                      <span>مركز الإشعارات</span>
                    </span>
                    {unreadNotificationsCount > 0 && (
                      <span className="font-mono-tabular text-[11px] font-bold bg-rose-600 text-white px-1.5 py-0.5 rounded-md">
                        {unreadNotificationsCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowThreeDotsMenu(false);
                      onSelectSection('complaints');
                    }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                  >
                    <MessageSquareWarning className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>الشكاوى والبلاغات</span>
                  </button>
                  {(profile.role === 'super_admin' || profile.role === 'moderator') && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowThreeDotsMenu(false);
                        onSelectSection('overview');
                      }}
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                    >
                      <Home className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                      <span>لوحة القيادة</span>
                    </button>
                  )}
                  {(profile.role === 'super_admin' ||
                    (profile.role === 'moderator' &&
                      (moderatorRecord?.permissions.includes('view_reports') ||
                        moderatorRecord?.permissions.includes('review_complaints')))) && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowThreeDotsMenu(false);
                        onSelectSection('analytics');
                      }}
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                    >
                      <BarChart3 className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                      <span>التحليلات والتقارير</span>
                    </button>
                  )}
                  {showDriverApplyCta && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowThreeDotsMenu(false);
                        onSelectSection('driver_apply');
                      }}
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 text-right"
                    >
                      <Bus className="h-4 w-4 shrink-0" />
                      <span>{driverCtaLabel}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowThreeDotsMenu(false);
                      onSelectSection('profile');
                    }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                  >
                    <User className="h-4 w-4 shrink-0" />
                    <span>الملف الشخصي والمزامنة</span>
                  </button>
                  <div className="pt-1 mt-1 border-t border-slate-100 dark:border-slate-800">
                    <PWAInstallButton variant="compact" />
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 lg:p-8">{children}</main>
      </div>

      {/* Mobile Bottom Tab Bar (Thumb Zone) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800">
        <div
          className="grid h-16 items-center"
          style={{
            gridTemplateColumns: `repeat(${Math.min(4, navItems.length)}, minmax(0, 1fr))`,
          }}
        >
          {navItems.slice(0, 4).map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`flex flex-col items-center justify-center h-full px-1 transition-colors ${
                  active
                    ? 'text-teal-800 dark:text-teal-400 font-bold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[11px] mt-1 truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};

