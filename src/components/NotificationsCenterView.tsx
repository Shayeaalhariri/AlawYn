import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCheck,
  Megaphone,
  MessageCircle,
  Navigation,
  Send,
  ShieldAlert,
} from 'lucide-react';
import {
  markAllNotificationsRead,
  markNotificationRead,
  registerDeviceWebNotifications,
  sendAdminBroadcastNotification,
} from '../services/notificationService';
import {
  NOTIFICATION_TYPE_LABELS,
  type NotificationRecord,
  type UserProfile,
} from '../types';

interface NotificationsCenterViewProps {
  user: UserProfile;
  notifications: NotificationRecord[];
  canSendBroadcast: boolean;
  onNavigateTarget: (targetSection: string, targetEntityId?: string) => void;
}

export const NotificationsCenterView: React.FC<NotificationsCenterViewProps> = ({
  user,
  notifications,
  canSendBroadcast,
  onNavigateTarget,
}) => {
  const [filter, setFilter] = useState<'all' | 'unread' | 'trips' | 'schedules' | 'broadcast'>(
    'all'
  );
  const [permissionState, setPermissionState] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [enablingPush, setEnablingPush] = useState(false);

  const [broadcastAudience, setBroadcastAudience] = useState<'all' | 'drivers' | 'passengers'>('all');
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [broadcastSection, setBroadcastSection] = useState('notifications');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      if (filter === 'unread') return !n.isRead;
      if (filter === 'trips') return n.type.startsWith('trip_');
      if (filter === 'schedules') return n.type.startsWith('schedule_');
      if (filter === 'broadcast') return n.isBroadcast || n.type === 'admin_broadcast';
      return true;
    });
  }, [filter, notifications]);

  const handleEnableBrowserPush = async () => {
    setEnablingPush(true);
    setFeedback(null);
    try {
      const res = await registerDeviceWebNotifications(user.uid);
      setPermissionState(res.permission);
      if (res.permission === 'granted') {
        setFeedback({
          type: 'success',
          text: 'تم تفعيل إشعارات المتصفح الفورية لهذا الجهاز بنجاح.',
        });
      } else if (res.permission === 'denied') {
        setFeedback({
          type: 'error',
          text: 'تم رفض إذن الإشعارات من المتصفح. يمكنك السماح بها من إعدادات الموقع في شريط المتصفح.',
        });
      } else {
        setFeedback({
          type: 'error',
          text: 'المتصفح الحالي لا يدعم إشعارات الويب المباشرة.',
        });
      }
    } finally {
      setEnablingPush(false);
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingBroadcast(true);
    setFeedback(null);
    try {
      await sendAdminBroadcastNotification(user, {
        targetAudience: broadcastAudience,
        title: broadcastTitle,
        body: broadcastBody,
        targetSection: broadcastSection,
      });
      setBroadcastTitle('');
      setBroadcastBody('');
      setFeedback({
        type: 'success',
        text: 'تم نشر الإشعار الإداري العام وسيصل لجميع الفئات المستهدفة فوراً.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر إرسال الإشعار العام.',
      });
    } finally {
      setSendingBroadcast(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Web Push Status */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#0B4F4A] dark:text-teal-300 flex items-center justify-center shrink-0">
            <BellRing className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              مركز الإشعارات والتنبيهات الفورية
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              إشعارات المشاوير، تذكيرات الجدولة، تنبيهات الرسائل، والإعلانات الإدارية في عدن.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissionState !== 'granted' ? (
            <button
              type="button"
              disabled={enablingPush || permissionState === 'unsupported'}
              onClick={handleEnableBrowserPush}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0B4F4A] hover:bg-[#093e3a] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2"
            >
              <Bell className="w-4 h-4" />
              {enablingPush ? 'جاري التفعيل...' : 'تفعيل تنبيهات المتصفح'}
            </button>
          ) : (
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
              تنبيهات المتصفح مفعّلة ✓
            </span>
          )}

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void markAllNotificationsRead(user, notifications)}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <CheckCheck className="w-4 h-4" />
              تحديد الكل كمقروء ({unreadCount})
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs underline">
            إغلاق
          </button>
        </div>
      )}

      {/* Admin / Moderator Broadcast Composer */}
      {canSendBroadcast && (
        <form
          onSubmit={handleSendBroadcast}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Megaphone className="w-4 h-4 text-[#0B4F4A] dark:text-teal-300" />
            <span>إرسال إشعار إداري عام للمستخدمين والسائقين</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                الفئة المستهدفة
              </label>
              <select
                value={broadcastAudience}
                onChange={(e) =>
                  setBroadcastAudience(e.target.value as 'all' | 'drivers' | 'passengers')
                }
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
              >
                <option value="all">الجميع (الركاب + السائقين)</option>
                <option value="drivers">السائقين المعتمدين فقط</option>
                <option value="passengers">الركاب فقط</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                عنوان الإشعار
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={broadcastTitle}
                onChange={(e) => setBroadcastTitle(e.target.value)}
                placeholder="مثال: تحديث تسعيرة خط المنصورة — كريتر"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                ربط بصفحة عند الضغط
              </label>
              <select
                value={broadcastSection}
                onChange={(e) => setBroadcastSection(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
              >
                <option value="notifications">مركز الإشعارات</option>
                <option value="map">خريطة عدن</option>
                <option value="buses">أقرب الباصات</option>
                <option value="trips">المشاوير والأسعار</option>
                <option value="schedules">المشاوير المجدولة</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              required
              minLength={2}
              maxLength={500}
              value={broadcastBody}
              onChange={(e) => setBroadcastBody(e.target.value)}
              placeholder="اكتب نص التنبيه أو التعميم الإداري واضحاً..."
              className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={sendingBroadcast}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-[#0B4F4A] hover:bg-[#093e3a] text-white text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              {sendingBroadcast ? 'جاري النشر...' : 'نشر الإشعار'}
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'all', label: `الكل (${notifications.length})` },
            { id: 'unread', label: `غير مقروءة (${unreadCount})` },
            { id: 'trips', label: 'المشاوير' },
            { id: 'schedules', label: 'الجدولة' },
            { id: 'broadcast', label: 'التعميمات الإدارية' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
              filter === item.id
                ? 'bg-[#0B4F4A] text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Notifications List */}
      <div className="space-y-2.5">
        {filtered.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
            <Bell className="w-9 h-9 mx-auto text-slate-400" />
            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
              لا توجد إشعارات مطابقة حالياً
            </p>
            <p className="text-xs text-slate-500">
              ستظهر هنا تنبيهات قبول المشاوير وتذكيرات الرحلات المجدولة والرسائل الجديدة.
            </p>
          </div>
        ) : (
          filtered.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                void markNotificationRead(user, n);
                if (n.targetSection && n.targetSection !== 'notifications') {
                  onNavigateTarget(n.targetSection, n.targetEntityId);
                }
              }}
              className={`w-full text-right rounded-2xl border p-4 transition-colors flex items-start justify-between gap-3 ${
                n.isRead
                  ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  : 'bg-teal-50/70 dark:bg-teal-950/30 border-teal-300 dark:border-teal-800'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                    n.isBroadcast
                      ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300'
                      : n.type === 'chat_message'
                      ? 'bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300'
                      : 'bg-teal-100 dark:bg-teal-900/50 text-[#0B4F4A] dark:text-teal-300'
                  }`}
                >
                  {n.isBroadcast ? (
                    <ShieldAlert className="w-4 h-4" />
                  ) : n.type === 'chat_message' ? (
                    <MessageCircle className="w-4 h-4" />
                  ) : (
                    <Navigation className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {n.title}
                    </span>
                    {!n.isRead && (
                      <span className="w-2 h-2 rounded-full bg-[#0B4F4A] dark:bg-teal-400 inline-block" />
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {n.body}
                  </p>
                  <p className="text-[11px] font-mono text-slate-400">
                    {NOTIFICATION_TYPE_LABELS[n.type]} • {n.senderName} •{' '}
                    {n.createdAt
                      ? new Date(String(n.createdAt)).toLocaleString('ar-YE')
                      : 'الآن'}
                  </p>
                </div>
              </div>
              {n.targetSection && n.targetSection !== 'notifications' && (
                <span className="text-xs font-bold text-[#0B4F4A] dark:text-teal-300 shrink-0">
                  فتح ←
                </span>
              )}
            </button>
          ))
        )}
      </div>
    </div>
  );
};
