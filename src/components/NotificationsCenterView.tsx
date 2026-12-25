import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  CheckCheck,
  CheckCircle2,
  FlaskConical,
  Loader2,
  Megaphone,
  MessageCircle,
  Navigation,
  RefreshCw,
  Send,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import {
  markAllNotificationsRead,
  markNotificationRead,
  registerDeviceWebNotifications,
  sendAdminBroadcastNotification,
  sendSelfTestNotification,
  type NotificationConnectionState,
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
  connectionStatus?: NotificationConnectionState;
  connectionError?: string | null;
  onRetryConnection?: () => void;
}

export const NotificationsCenterView: React.FC<NotificationsCenterViewProps> = ({
  user,
  notifications,
  canSendBroadcast,
  onNavigateTarget,
  connectionStatus = 'connected',
  connectionError = null,
  onRetryConnection,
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
  const [sendingTest, setSendingTest] = useState(false);

  const [broadcastAudience, setBroadcastAudience] = useState<'all' | 'drivers' | 'passengers'>('all');
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [broadcastSection, setBroadcastSection] = useState('notifications');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const syncPermission = () => setPermissionState(Notification.permission);
    window.addEventListener('focus', syncPermission);
    return () => window.removeEventListener('focus', syncPermission);
  }, []);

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
        if (!res.savedToCloud) {
          setFeedback({
            type: 'error',
            text: 'تم منح إذن المتصفح، لكن تعذر حفظ حالة الجهاز في السحابة حالياً. تحقق من الاتصال وأعد المحاولة.',
          });
        } else if (!res.shownTestBanner) {
          setFeedback({
            type: 'success',
            text: 'تم تفعيل وحفظ إذن التنبيهات. قد تمنع نافذة المعاينة المدمجة إظهار إشعار نظام خارجي، لذا ستصلك الإشعارات الفورية داخل التطبيق مباشرة.',
          });
        } else {
          setFeedback({
            type: 'success',
            text: 'تم تفعيل تنبيهات المتصفح الفورية وحفظ حالة الجهاز بنجاح.',
          });
        }
      } else if (res.permission === 'denied') {
        setFeedback({
          type: 'error',
          text: 'تم رفض إذن الإشعارات من المتصفح. يمكنك السماح بها من إعدادات الموقع في شريط المتصفح.',
        });
      } else if (res.permission === 'unsupported') {
        setFeedback({
          type: 'error',
          text: 'المتصفح الحالي لا يدعم إشعارات الويب المباشرة، لكن الإشعارات داخل التطبيق تعمل بشكل فوري.',
        });
      } else {
        setFeedback({
          type: 'error',
          text: 'لم يكتمل منح إذن إشعارات المتصفح. أعد المحاولة عند ظهور رسالة السماح.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر طلب إذن الإشعارات من المتصفح.',
      });
    } finally {
      setEnablingPush(false);
    }
  };

  const handleSendTestNotification = async () => {
    setSendingTest(true);
    setFeedback(null);
    try {
      await sendSelfTestNotification(user);
      setFeedback({
        type: 'success',
        text: 'تم إرسال إشعار اختبار فعلي عبر قاعدة البيانات الفورية (Firestore)؛ يفترض أن يظهر في القائمة وفي الشريط العلوي الآن.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'فشل إرسال إشعار الاختبار.',
      });
    } finally {
      setSendingTest(false);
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
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <BellRing className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                مركز الإشعارات والتنبيهات الفورية
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                إشعارات المشاوير، تذكيرات الجدولة، تنبيهات الرسائل، والإعلانات الإدارية في عدن.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={sendingTest || connectionStatus === 'offline'}
              onClick={handleSendTestNotification}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50/70 dark:bg-teal-950/40 text-xs font-bold text-teal-800 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              {sendingTest ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FlaskConical className="w-4 h-4" />
              )}
              <span>{sendingTest ? 'جاري الإرسال...' : 'اختبار الإشعارات'}</span>
            </button>

            {permissionState !== 'granted' ? (
              <button
                type="button"
                disabled={enablingPush || permissionState === 'unsupported'}
                onClick={handleEnableBrowserPush}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 whitespace-nowrap"
              >
                <Bell className="w-4 h-4" />
                <span>{enablingPush ? 'جاري التفعيل...' : 'تفعيل تنبيهات المتصفح'}</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                <span>تنبيهات المتصفح مفعّلة</span>
              </span>
            )}

            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllNotificationsRead(user, notifications)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
              >
                <CheckCheck className="w-4 h-4" />
                <span>تحديد الكل كمقروء ({unreadCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* Live Connection Status Bar */}
        <div
          className={`rounded-2xl border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
            connectionStatus === 'connected'
              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : connectionStatus === 'connecting'
              ? 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              : connectionStatus === 'offline'
              ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            {connectionStatus === 'connected' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />}
            {connectionStatus === 'connecting' && <Loader2 className="w-4 h-4 shrink-0 animate-spin mt-0.5 sm:mt-0" />}
            {connectionStatus === 'offline' && <WifiOff className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />}
            {connectionStatus === 'error' && <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />}
            <span className="font-bold leading-relaxed">
              {connectionStatus === 'connected' && 'متصل مباشرة بقناة الإشعارات الفورية (Firestore)'}
              {connectionStatus === 'connecting' && 'جاري الاتصال بقناة الإشعارات الفورية...'}
              {connectionStatus === 'offline' &&
                (connectionError || 'غير متصل حالياً؛ يتم عرض آخر الإشعارات المحفوظة محلياً.')}
              {connectionStatus === 'error' &&
                (connectionError || 'تعذر الاتصال بقناة الإشعارات الفورية.')}
            </span>
          </div>

          {(connectionStatus === 'error' || connectionStatus === 'offline') && onRetryConnection && (
            <button
              type="button"
              onClick={onRetryConnection}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-current/20 font-bold flex items-center justify-center gap-1.5 shrink-0 hover:bg-white dark:hover:bg-slate-900"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة الاتصال</span>
            </button>
          )}
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          تعمل الإشعارات الفورية داخل التطبيق وتنبيهات المتصفح أثناء فتح التطبيق أو تبويب المتصفح. إشعارات الخلفية عند إغلاق التطبيق بالكامل تتطلب إعداد مفاتيح Web Push / FCM في لوحة Firebase.
        </p>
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
          <button type="button" onClick={() => setFeedback(null)} className="text-xs underline shrink-0">
            إغلاق
          </button>
        </div>
      )}

      {/* Admin / Moderator Broadcast Composer */}
      {canSendBroadcast && (
        <form
          onSubmit={handleSendBroadcast}
          className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-3.5"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Megaphone className="w-4 h-4 text-teal-700 dark:text-teal-300" />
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
              className="min-h-[44px] px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              <span>{sendingBroadcast ? 'جاري النشر...' : 'نشر الإشعار'}</span>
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
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              filter === item.id
                ? 'bg-teal-700 dark:bg-teal-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Notifications List */}
      <div className="space-y-2.5">
        {filtered.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
            <Bell className="w-9 h-9 mx-auto text-slate-400" />
            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
              لا توجد إشعارات مطابقة حالياً
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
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
                  ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  : 'bg-teal-50/70 dark:bg-teal-950/30 border-teal-300 dark:border-teal-800 hover:border-teal-400'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                    n.isBroadcast
                      ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300'
                      : n.type === 'chat_message'
                      ? 'bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300'
                      : 'bg-teal-100 dark:bg-teal-900/50 text-teal-800 dark:text-teal-300'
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
                      <span className="text-[11px] font-bold text-teal-700 dark:text-teal-300">
                        · غير مقروء
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {n.body}
                  </p>
                  <p className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                    {NOTIFICATION_TYPE_LABELS[n.type]} · {n.senderName} ·{' '}
                    {n.createdAt
                      ? new Date(String(n.createdAt)).toLocaleString('ar-YE')
                      : 'الآن'}
                  </p>
                </div>
              </div>
              {n.targetSection && n.targetSection !== 'notifications' && (
                <span className="text-xs font-bold text-teal-700 dark:text-teal-300 shrink-0 whitespace-nowrap">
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
