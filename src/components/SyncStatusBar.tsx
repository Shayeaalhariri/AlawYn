import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudOff,
  Database,
  MapPin,
  RefreshCw,
  RotateCcw,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  getOfflineMapMeta,
  getPendingOperations,
  type OfflineMapPackMeta,
  removePendingOperation,
  resetPendingOperationRetry,
} from '../lib/offlineDb';
import type { OfflineQueueItem, OfflineQueueOperationType } from '../types';

interface SyncStatusBarProps {
  isOnline: boolean;
  pendingCount: number;
  lastSyncAt: string | null;
  isSyncing: boolean;
  onManualSync: () => void;
}

const OPERATION_LABELS: Record<OfflineQueueOperationType, string> = {
  create_profile: 'حفظ بيانات الحساب الجديد',
  update_profile: 'تحديث الملف الشخصي',
  accept_policy: 'اعتماد سياسة الاستخدام',
  sync_location: 'مزامنة الموقع الجغرافي',
  sync_driver_location: 'تحديث موقع السائق',
  update_driver_availability: 'تغيير جاهزية السائق',
  mark_notification_read: 'تأكيد قراءة إشعار',
  create_trip_request: 'طلب مشوار جديد',
  submit_trip_rating: 'تقييم مشوار مكتمل',
  create_complaint: 'إرسال شكوى أو بلاغ',
  create_conversation: 'فتح محادثة فورية',
  send_chat_message: 'إرسال رسالة في المحادثة',
};

export const SyncStatusBar: React.FC<SyncStatusBarProps> = ({
  isOnline,
  pendingCount,
  lastSyncAt,
  isSyncing,
  onManualSync,
}) => {
  const [queueItems, setQueueItems] = useState<OfflineQueueItem[]>([]);
  const [mapPackMeta, setMapPackMeta] = useState<OfflineMapPackMeta | null>(null);
  const [expanded, setExpanded] = useState(false);

  const loadQueueState = useCallback(async () => {
    const [items, pack] = await Promise.all([
      getPendingOperations().catch(() => []),
      getOfflineMapMeta().catch(() => null),
    ]);
    setQueueItems(items);
    setMapPackMeta(pack);
  }, []);

  useEffect(() => {
    void loadQueueState();
  }, [loadQueueState, pendingCount, isSyncing, isOnline]);

  useEffect(() => {
    const handleQueueUpdate = () => {
      void loadQueueState();
    };
    window.addEventListener('alawayn:queue-changed', handleQueueUpdate);
    return () => {
      window.removeEventListener('alawayn:queue-changed', handleQueueUpdate);
    };
  }, [loadQueueState]);

  const effectivePendingCount = Math.max(pendingCount, queueItems.length);

  const formattedSync = lastSyncAt
    ? new Date(lastSyncAt).toLocaleString('ar-YE', {
        hour: '2-digit',
        minute: '2-digit',
        day: 'numeric',
        month: 'short',
      })
    : 'لم تتم بعد';

  const handleRetryItem = async (id: string) => {
    await resetPendingOperationRetry(id);
    if (isOnline) {
      onManualSync();
    }
  };

  const handleRemoveItem = async (id: string) => {
    await removePendingOperation(id);
    await loadQueueState();
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 ${
              isOnline
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
            }`}
          >
            {isOnline ? <Wifi className="h-4.5 w-4.5" /> : <CloudOff className="h-4.5 w-4.5" />}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 dark:text-white">
              {isOnline ? 'متصل بالخادم المركزي' : 'وضع العمل دون إنترنت'}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              <span>آخر مزامنة: {formattedSync}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular font-semibold text-slate-700 dark:text-slate-300">
                العمليات المعلقة: {effectivePendingCount}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-semibold">
                <MapPin className="h-3 w-3 shrink-0" />
                {mapPackMeta
                  ? `خرائط عدن أوفلاين (${mapPackMeta.cachedTiles} قطعة)`
                  : 'الحفظ المحلي مفعّل'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors min-h-[44px] cursor-pointer"
          >
            <Database className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            <span>طابور المزامنة ({effectivePendingCount})</span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onManualSync}
            disabled={!isOnline || isSyncing}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white px-4 py-2 text-xs font-bold transition-colors min-h-[44px] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>
              {isSyncing
                ? 'جاري المزامنة...'
                : effectivePendingCount > 0
                ? 'مزامنة الكل الآن'
                : 'مزامنة يدوية'}
            </span>
          </button>
        </div>
      </div>

      {!isOnline && (
        <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40 rounded-xl px-3.5 py-2.5 leading-relaxed">
          تتصفح الآن البيانات المحفوظة محلياً. أي طلب مشوار أو تقييم أو شكوى أو تحديث يُحفظ في طابور المزامنة ويُرفع تلقائياً فور عودة الإنترنت.
        </p>
      )}

      {(expanded || queueItems.length > 0) && (
        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-800 dark:text-slate-200">
              طابور العمليات المحلية
            </span>
            {queueItems.length === 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>جميع العمليات متزامنة</span>
              </span>
            )}
          </div>

          {queueItems.length === 0 ? (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400">
              لا توجد عمليات معلقة حالياً. عند العمل دون إنترنت ستظهر العمليات المنتظرة هنا مع خيار إعادة المحاولة أو الإلغاء.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {queueItems.map((item) => (
                <div
                  key={item.id}
                  className="bg-slate-50/60 dark:bg-slate-800/40 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="font-bold text-slate-900 dark:text-white truncate">
                      {item.titleAr || OPERATION_LABELS[item.type] || item.type}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="text-teal-700 dark:text-teal-400 font-semibold">
                        {OPERATION_LABELS[item.type] || item.type}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono-tabular">
                        <Clock className="h-3 w-3 shrink-0" />
                        {new Date(item.createdAt).toLocaleString('ar-YE', {
                          hour: '2-digit',
                          minute: '2-digit',
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                      {item.retries > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 dark:text-amber-300 font-bold font-mono-tabular">
                            محاولات: {item.retries}
                          </span>
                        </>
                      )}
                    </div>

                    {item.lastError && (
                      <div className="flex items-start gap-1.5 text-[11px] text-rose-700 dark:text-rose-300 mt-1">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>{item.lastError}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleRetryItem(item.id)}
                      disabled={isSyncing}
                      title="إعادة محاولة المزامنة"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-teal-800 dark:text-teal-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">إعادة</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleRemoveItem(item.id)}
                      disabled={isSyncing}
                      title="إزالة من الطابور"
                      aria-label={`إزالة ${item.titleAr || OPERATION_LABELS[item.type]}`}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
