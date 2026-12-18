import React, { useEffect, useMemo, useRef, useState } from 'react';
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

interface NavItemConfig {
  id: NavSection;
  label: string;
  mobileLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  group: 'core' | 'admin' | 'account';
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
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showThreeDotsMenu) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setShowThreeDotsMenu(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowThreeDotsMenu(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showThreeDotsMenu]);

  const navItems = useMemo(() => {
    const isSuperAdmin = profile.role === 'super_admin';
    const isModerator = profile.role === 'moderator';
    const perms = moderatorRecord?.permissions ?? [];

    const items: NavItemConfig[] = [
      { id: 'map', label: 'خريطة عدن', mobileLabel: 'الخريطة', icon: Map, group: 'core' },
      { id: 'buses', label: 'خريطة الباصات', mobileLabel: 'الباصات', icon: Bus, group: 'core' },
      { id: 'trips', label: 'مشاويري', mobileLabel: 'مشاويري', icon: Navigation, group: 'core' },
      { id: 'schedules', label: 'المشاوير المجدولة', mobileLabel: 'المجدولة', icon: CalendarClock, group: 'core' },
      {
        id: 'chat',
        label: 'المحادثات',
        mobileLabel: 'المحادثات',
        icon: MessageCircle,
        badge: unreadChatsCount > 0 ? unreadChatsCount : undefined,
        group: 'core',
      },
      {
        id: 'notifications',
        label: 'الإشعارات',
        icon: Bell,
        badge: unreadNotificationsCount > 0 ? unreadNotificationsCount : undefined,
        group: 'core',
      },
      { id: 'complaints', label: 'الشكاوى والبلاغات', icon: MessageSquareWarning, group: 'core' },
    ];

    if (isSuperAdmin || isModerator) {
      items.push({ id: 'overview', label: 'لوحة القيادة', icon: Home, group: 'admin' });
    }
    if (
      isSuperAdmin ||
      (isModerator && (perms.includes('view_reports') || perms.includes('review_complaints')))
    ) {
      items.push({ id: 'analytics', label: 'التحليلات والتقارير', icon: BarChart3, group: 'admin' });
    }
    if (
      isSuperAdmin ||
      (isModerator && (perms.includes('manage_drivers') || perms.includes('approve_drivers')))
    ) {
      items.push({ id: 'drivers', label: 'إدارة السائقين', icon: Bus, group: 'admin' });
    }
    if (isSuperAdmin || (isModerator && perms.includes('manage_pricing'))) {
      items.push({ id: 'pricing', label: 'التسعير الرسمي', icon: Coins, group: 'admin' });
    }
    if (isSuperAdmin || (isModerator && perms.includes('manage_areas'))) {
      items.push({ id: 'areas', label: 'المناطق والحدود', icon: MapPin, group: 'admin' });
    }
    if (isSuperAdmin || (isModerator && perms.includes('manage_users'))) {
      items.push({ id: 'users', label: 'المستخدمون', icon: Users, group: 'admin' });
    }
    if (isSuperAdmin) {
      items.push({ id: 'moderators', label: 'المشرفون', icon: Shield, group: 'admin' });
    }
    if (isSuperAdmin || (isModerator && perms.includes('manage_policies'))) {
      items.push({ id: 'policies', label: 'السياسة والإعدادات', icon: FileText, group: 'admin' });
    }
    if (isSuperAdmin || (isModerator && perms.includes('view_reports'))) {
      items.push({ id: 'audit', label: 'سجل التدقيق', icon: History, group: 'admin' });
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
        group: 'account',
      });
    }
    items.push({ id: 'profile', label: 'حسابي', icon: User, group: 'account' });
    return items;
  }, [
    profile.role,
    moderatorRecord,
    allowDriverSelfRegister,
    myDriverRecord,
    unreadChatsCount,
    unreadNotificationsCount,
  ]);

  const coreItems = useMemo(() => navItems.filter((i) => i.group === 'core'), [navItems]);
  const adminItems = useMemo(() => navItems.filter((i) => i.group === 'admin'), [navItems]);
  const accountItems = useMemo(
    () => navItems.filter((i) => i.group === 'account' && i.id !== 'driver_apply'),
    [navItems]
  );

  // Mobile bottom nav: 4 key daily actions in the thumb zone (Map, Buses, Trips, Chat)
  const mobileBottomItems = useMemo(() => {
    const priorityIds: NavSection[] = ['map', 'buses', 'trips', 'chat'];
    return priorityIds
      .map((id) => navItems.find((item) => item.id === id))
      .filter((item): item is NavItemConfig => Boolean(item));
  }, [navItems]);

  const showDriverApplyCta =
    profile.role === 'driver' ||
    (profile.role === 'passenger' && (allowDriverSelfRegister || Boolean(myDriverRecord)));

  const driverCtaLabel =
    profile.role === 'driver' || myDriverRecord?.approvalStatus === 'approved'
      ? 'ملف السائق والمركبة'
      : myDriverRecord
      ? 'حالة طلب السائق'
      : 'انضم إلينا كسائق باص';

  const renderSidebarButton = (item: NavItemConfig) => {
    const Icon = item.icon;
    const active = activeSection === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectSection(item.id)}
        className={`w-full flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
          active
            ? 'bg-teal-700 dark:bg-teal-600 text-white shadow-sm'
            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Icon className="h-4 w-4 shrink-0" />
          <span className="truncate">{item.label}</span>
        </span>
        {item.badge !== undefined && item.badge > 0 && (
          <span
            className={`font-mono-tabular text-[11px] font-extrabold px-1.5 py-0.5 rounded-md ${
              active ? 'bg-white/20 text-white' : 'bg-amber-400 text-slate-950'
            }`}
          >
            {item.badge > 99 ? '99+' : item.badge}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:right-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="h-16 px-5 flex items-center border-b border-slate-100 dark:border-slate-800">
          <BrandLogo size="sm" />
        </div>

        <nav className="flex-1 p-3.5 space-y-5 overflow-y-auto">
          <div className="space-y-1">
            <div className="px-3 pb-1 text-[11px] font-bold text-slate-400 dark:text-slate-500">
              التنقل والخدمات
            </div>
            {coreItems.map(renderSidebarButton)}
          </div>

          {adminItems.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="px-3 pb-1 text-[11px] font-bold text-slate-400 dark:text-slate-500">
                الإدارة والتقارير
              </div>
              {adminItems.map(renderSidebarButton)}
            </div>
          )}

          <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="px-3 pb-1 text-[11px] font-bold text-slate-400 dark:text-slate-500">
              الحساب
            </div>
            {accountItems.map(renderSidebarButton)}

            {showDriverApplyCta && (
              <button
                type="button"
                onClick={() => onSelectSection('driver_apply')}
                className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors mt-2 border whitespace-nowrap cursor-pointer ${
                  activeSection === 'driver_apply'
                    ? 'bg-teal-700 dark:bg-teal-600 text-white border-teal-700 dark:border-teal-600'
                    : 'text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 border-teal-700/20 dark:border-teal-400/20'
                }`}
              >
                <Bus className="h-4 w-4 shrink-0" />
                <span className="truncate">{driverCtaLabel}</span>
              </button>
            )}
          </div>
        </nav>

        <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <div className="font-bold text-slate-900 dark:text-white truncate">
              {profile.fullName}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 truncate">
              <span>{ROLE_LABELS[profile.role]}</span>
              {myDriverRecord?.approvalStatus === 'approved' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular font-bold text-teal-700 dark:text-teal-400">
                    {myDriverRecord.driverCode}
                  </span>
                </>
              )}
            </div>
          </div>
          <PWAInstallButton variant="compact" />
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pr-64 flex flex-col min-w-0 pb-20 lg:pb-0">
        {/* Top Bar (3-Zone Contract) */}
        <header className="sticky top-0 z-20 h-14 sm:h-16 border-b border-slate-200/90 dark:border-slate-800 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md">
          <div className="h-full max-w-6xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="lg:hidden">
                <BrandLogo size="sm" />
              </div>
              <h2 className="hidden lg:block text-base font-extrabold text-slate-900 dark:text-white truncate">
                {navItems.find((i) => i.id === activeSection)?.label || 'على وين'}
              </h2>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
              <span
                className={
                  isOnline
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-amber-600 dark:text-amber-400 font-semibold'
                }
              >
                {isOnline ? 'متصل' : 'دون إنترنت'}
              </span>
              {pendingCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-amber-600 dark:text-amber-400 font-semibold">
                    معلّق: {pendingCount}
                  </span>
                </>
              )}
            </div>

            <div ref={menuContainerRef} className="flex items-center gap-2 shrink-0 relative">
              <button
                type="button"
                onClick={() => onSelectSection('notifications')}
                aria-label="الإشعارات"
                className={`relative flex h-11 w-11 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                  activeSection === 'notifications'
                    ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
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
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={() => setShowThreeDotsMenu((s) => !s)}
                aria-label="المزيد من الخيارات"
                aria-expanded={showThreeDotsMenu}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {showThreeDotsMenu && (
                <div className="absolute left-0 top-13 w-64 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl p-2 z-50 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowThreeDotsMenu(false);
                      onSelectSection('schedules');
                    }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right cursor-pointer"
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
                    className="w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right cursor-pointer"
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
                    className="w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right cursor-pointer"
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
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right cursor-pointer"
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
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right cursor-pointer"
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
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right cursor-pointer"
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
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 text-right cursor-pointer"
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
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-right cursor-pointer"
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
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe">
        <div
          className="grid h-16 items-center"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, mobileBottomItems.length)}, minmax(0, 1fr))`,
          }}
        >
          {mobileBottomItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`relative flex flex-col items-center justify-center h-full min-h-[44px] px-1 transition-colors cursor-pointer ${
                  active
                    ? 'text-teal-700 dark:text-teal-400 font-bold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {active && (
                  <span className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-teal-700 dark:bg-teal-400" />
                )}
                <div className="relative">
                  <Icon className="h-5 w-5" />
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute -top-1.5 -left-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-400 text-slate-950 text-[10px] font-mono-tabular font-extrabold flex items-center justify-center">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[11px] mt-1 truncate max-w-full">
                  {item.mobileLabel || item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
