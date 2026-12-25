import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  HardDrive,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  estimateBrowserStorage,
  fetchDatabasesOverview,
  type BrowserStorageEstimate,
  type DatabasesOverviewResponse,
} from '../services/databaseOverviewService';

interface DatabaseStorageMonitorPanelProps {
  isOnline: boolean;
}

const B2_CATEGORY_LABELS: Record<string, string> = {
  avatars: 'الصور الشخصية',
  vehicles: 'صور المركبات',
  kyc: 'وثائق الهوية (KYC)',
  'chat-images': 'صور المحادثات',
  other: 'أخرى',
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(3)} GB`;
}

export const DatabaseStorageMonitorPanel: React.FC<DatabaseStorageMonitorPanelProps> = ({
  isOnline,
}) => {
  const [data, setData] = useState<DatabasesOverviewResponse | null>(null);
  const [localEstimate, setLocalEstimate] = useState<BrowserStorageEstimate | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOverview = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setErrorMsg(null);
    try {
      const [remote, local] = await Promise.all([
        fetchDatabasesOverview(forceRefresh),
        estimateBrowserStorage(),
      ]);
      setData(remote);
      setLocalEstimate(local);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'تعذر تحميل بيانات مراقبة قواعد البيانات والتخزين.'
      );
      // Still try to display local browser storage even when offline
      try {
        const local = await estimateBrowserStorage();
        setLocalEstimate(local);
      } catch {
        // Ignore
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  const b2Percent = data?.b2.usagePercent ?? 0;
  const b2BarColor =
    b2Percent >= 85
      ? 'bg-rose-600 dark:bg-rose-500'
      : b2Percent >= 70
      ? 'bg-amber-500 dark:bg-amber-400'
      : 'bg-teal-700 dark:bg-teal-500';

  const lastUpdatedText = data?.checkedAt
    ? new Date(data.checkedAt).toLocaleString('ar-YE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        day: '2-digit',
        month: '2-digit',
      })
    : '—';

  return (
    <section
      aria-label="مراقبة كل قواعد البيانات والتخزين"
      className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              مراقبة كل قواعد البيانات والتخزين
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              نظرة شاملة وموحّدة دون عرض أي أسرار · آخر تحديث:{' '}
              <span className="font-mono-tabular">{lastUpdatedText}</span>
              {data?.cached ? ' (مخبأ لمدة 60 ثانية)' : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading || refreshing || !isOnline}
          onClick={() => void loadOverview(true)}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50/70 dark:bg-teal-950/40 px-4 py-2 text-xs font-bold text-teal-800 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
        >
          {refreshing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
          <span>{refreshing ? 'جارٍ التحديث...' : 'تحديث الآن'}</span>
        </button>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="flex flex-col items-center justify-center py-10 gap-2 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-teal-700 dark:text-teal-400" />
          <span>جارٍ فحص حالة Backblaze B2 وFirebase Firestore والتخزين المحلي...</span>
        </div>
      )}

      {/* Error State */}
      {!loading && errorMsg && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 text-xs text-rose-800 dark:text-rose-200">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
          <div className="space-y-1">
            <p className="font-bold">تعذر إتمام الفحص الكامل</p>
            <p>{errorMsg}</p>
          </div>
        </div>
      )}

      {/* Automatic Alerts */}
      {!loading && data && data.alerts.length > 0 && (
        <div className="space-y-2">
          {data.alerts.map((alert, idx) => {
            const isCrit = alert.level === 'critical';
            const isWarn = alert.level === 'warning';
            const styleClass = isCrit
              ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
              : isWarn
              ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
              : 'border-sky-200 dark:border-sky-900/60 bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200';
            return (
              <div
                key={`${alert.source}-${alert.level}-${idx}`}
                className={`flex items-start gap-2.5 rounded-2xl border p-3 text-xs ${styleClass}`}
              >
                {isCrit || isWarn ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{alert.message}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* 3 Balanced Cards */}
      {!loading && (data || localEstimate) && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Card 1: Backblaze B2 */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 flex flex-col gap-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-100 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Backblaze B2
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {data?.b2.activeProvider === 'b2'
                      ? 'المزوّد النشط للإنتاج'
                      : data?.b2.configured
                      ? 'مضبوط (غير مفعّل)'
                      : 'غير مضبوط بعد'}
                  </p>
                </div>
              </div>
              {data?.b2.enabled ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <Info className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </div>

            {data?.b2.error ? (
              <p className="text-xs text-rose-700 dark:text-rose-300">{data.b2.error}</p>
            ) : data ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-300 font-semibold">
                      الاستهلاك من الحد المجاني (10 GB)
                    </span>
                    <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                      {data.b2.usagePercent}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${b2BarColor}`}
                      style={{ width: `${Math.max(data.b2.totalFiles > 0 ? 1.5 : 0, b2Percent)}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-2.5">
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">عدد الملفات</p>
                    <p className="text-sm font-extrabold font-mono-tabular text-slate-900 dark:text-white mt-0.5">
                      {data.b2.totalFiles.toLocaleString('en-US')}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-2.5">
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">المستخدم</p>
                    <p className="text-sm font-extrabold font-mono-tabular text-slate-900 dark:text-white mt-0.5" dir="ltr">
                      {data.b2.usedMB < 1024
                        ? `${data.b2.usedMB} MB`
                        : `${data.b2.usedGB.toFixed(2)} GB`}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-2.5">
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">المتبقي</p>
                    <p className="text-sm font-extrabold font-mono-tabular text-teal-700 dark:text-teal-400 mt-0.5" dir="ltr">
                      {data.b2.remainingGB.toFixed(2)} GB
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 text-[11px]">
                  {Object.entries(data.b2.byCategory).map(([cat, info]) => (
                    <div key={cat} className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                      <span>{B2_CATEGORY_LABELS[cat] || cat}</span>
                      <span className="font-mono-tabular" dir="ltr">
                        {info.files} · {formatBytes(info.bytes)}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                البيانات غير متاحة حالياً.
              </p>
            )}
          </div>

          {/* Card 2: Firebase Firestore */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 flex flex-col gap-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Firebase Firestore
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400" dir="ltr">
                    {data?.firestore.region || 'europe-west2'} · نشطة
                  </p>
                </div>
              </div>
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>

            {data ? (
              <>
                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-2.5">
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">إجمالي المستندات</p>
                    <p className="text-sm font-extrabold font-mono-tabular text-slate-900 dark:text-white mt-0.5">
                      {data.firestore.totalDocs.toLocaleString('en-US')}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-2.5">
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">الحجم التقديري</p>
                    <p className="text-sm font-extrabold font-mono-tabular text-slate-900 dark:text-white mt-0.5" dir="ltr">
                      {data.firestore.estimatedTotalMB < 1
                        ? `${Math.round(data.firestore.estimatedTotalBytes / 1024)} KB`
                        : `${data.firestore.estimatedTotalMB} MB`}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-2.5 flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-300">صور Base64 قديمة</span>
                    <span className="font-mono-tabular font-bold text-amber-700 dark:text-amber-400">
                      {data.firestore.legacyBase64Total}
                    </span>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-2.5 flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-300">مراجع B2</span>
                    <span className="font-mono-tabular font-bold text-teal-700 dark:text-teal-400">
                      {data.firestore.b2ImageTotal}
                    </span>
                  </div>
                </div>

                <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                  {data.firestore.collections.map((col) => (
                    <div
                      key={col.collection}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {col.labelAr}
                        </p>
                        <p className="text-[10px] text-slate-400 font-mono-tabular truncate" dir="ltr">
                          {col.collection}
                        </p>
                      </div>
                      {col.accessible ? (
                        <div className="text-left shrink-0 font-mono-tabular">
                          <p className="font-bold text-slate-900 dark:text-white">
                            {col.docCount} مستند
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400" dir="ltr">
                            {formatBytes(col.estimatedBytes)}
                            {col.legacyBase64Count > 0 ? ` · ${col.legacyBase64Count} old` : ''}
                            {col.b2ImageCount > 0 ? ` · ${col.b2ImageCount} b2` : ''}
                          </p>
                        </div>
                      ) : (
                        <span className="text-[10px] text-slate-400 shrink-0">معزولة</span>
                      )}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                البيانات غير متاحة حالياً.
              </p>
            )}
          </div>

          {/* Card 3: Local IndexedDB & Cloudflare R2 Standby */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 flex flex-col gap-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                  <HardDrive className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    التخزين المحلي والاحتياطي
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    IndexedDB + Cloudflare R2
                  </p>
                </div>
              </div>
              <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            </div>

            {/* Browser Storage Estimate */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  IndexedDB وتخزين المتصفح
                </span>
                <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                  {localEstimate?.supported ? `${localEstimate.usagePercent}%` : 'غير متوفر'}
                </span>
              </div>

              {localEstimate?.supported ? (
                <>
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full bg-slate-600 dark:bg-slate-400"
                      style={{
                        width: `${Math.max(
                          localEstimate.usageBytes > 0 ? 1.5 : 0,
                          localEstimate.usagePercent
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-mono-tabular" dir="ltr">
                    <span>Used: {localEstimate.usageMB} MB</span>
                    <span>Quota: {localEstimate.quotaMB} MB</span>
                  </div>
                  {localEstimate.indexedDbCount !== null && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      قواعد IndexedDB المحلية المكتشفة:{' '}
                      <span className="font-mono-tabular font-bold text-slate-700 dark:text-slate-200">
                        {localEstimate.indexedDbCount}
                      </span>
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  المتصفح الحالي لا يدعم تقدير المساحة عبر <span dir="ltr">storage.estimate()</span>.
                </p>
              )}
            </div>

            {/* Cloudflare R2 Standby */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  Cloudflare R2 (الاحتياطي)
                </span>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {data?.r2Standby.enabled ? 'مفعّل' : 'احتياطي غير مفعّل'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {data?.r2Standby.labelAr || 'كود Cloudflare R2 محفوظ كخيار احتياطي دون تعديل.'}
              </p>
              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400">جاهزية ملفات الاحتياطي</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                  {data?.r2Standby.standbyPresent ? 'متوفرة وجاهزة' : 'غير موجودة'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
