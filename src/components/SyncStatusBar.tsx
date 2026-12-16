import React from 'react';
import { CloudOff, RefreshCw, Wifi } from 'lucide-react';

interface SyncStatusBarProps {
  isOnline: boolean;
  pendingCount: number;
  lastSyncAt: string | null;
  isSyncing: boolean;
  onManualSync: () => void;
}

export const SyncStatusBar: React.FC<SyncStatusBarProps> = ({
  isOnline,
  pendingCount,
  lastSyncAt,
  isSyncing,
  onManualSync,
}) => {
  const formattedSync = lastSyncAt
    ? new Date(lastSyncAt).toLocaleString('ar-YE', {
        hour: '2-digit',
        minute: '2-digit',
        day: 'numeric',
        month: 'short',
      })
    : 'لم تتم بعد';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-lg ${
              isOnline
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
            }`}
          >
            {isOnline ? <Wifi className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              {isOnline ? 'متصل بالخادم المركزي' : 'وضع عدم الاتصال (Offline First)'}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              <span>آخر مزامنة: {formattedSync}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                العمليات المعلقة: {pendingCount}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onManualSync}
          disabled={!isOnline || isSyncing}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors min-h-[40px]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>{isSyncing ? 'جاري المزامنة...' : 'مزامنة يدوية'}</span>
        </button>
      </div>

      {!isOnline && (
        <p className="mt-3 text-xs text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40 rounded-lg px-3 py-2">
          تتصفح الآن البيانات المحفوظة محلياً. أي تعديل تحفظه سيُوضع في قائمة الانتظار ويُرسل تلقائياً عند عودة الإنترنت.
        </p>
      )}
    </div>
  );
};
