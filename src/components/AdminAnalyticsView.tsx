import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Download,
  FileSpreadsheet,
  Loader2,
  Printer,
  RefreshCw,
  Star,
} from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import {
  computeAnalyticsSnapshot,
  type DateRangeFilter,
  exportRowsToCsv,
  exportRowsToExcelXml,
  loadPlatformAnalyticsDataset,
  type PlatformAnalyticsDataset,
} from '../services/analyticsExportService';
import {
  type AdenArea,
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_PRIORITY_LABELS,
  COMPLAINT_STATUS_LABELS,
  DRIVER_APPROVAL_LABELS,
  TRIP_STATUS_LABELS,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
} from '../types';

interface AdminAnalyticsViewProps {
  currentUser: UserProfile;
  areas: AdenArea[];
  isOnline: boolean;
  canReadUsers: boolean;
}

export const AdminAnalyticsView: React.FC<AdminAnalyticsViewProps> = ({
  currentUser,
  areas,
  isOnline,
  canReadUsers,
}) => {
  const [dataset, setDataset] = useState<PlatformAnalyticsDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [dateRange, setDateRange] = useState<DateRangeFilter>('30');
  const [areaFilter, setAreaFilter] = useState<string>('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await loadPlatformAnalyticsDataset({
        canReadUsers,
        viewerRole: currentUser.role,
        viewerUid: currentUser.uid,
      });
      setDataset(data);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحميل بيانات التحليلات الإدارية.'));
    } finally {
      setLoading(false);
    }
  }, [canReadUsers, currentUser.role, currentUser.uid]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const snapshot = useMemo(() => {
    if (!dataset) return null;
    return computeAnalyticsSnapshot(dataset, {
      dateRange,
      areaId: areaFilter,
    });
  }, [dataset, dateRange, areaFilter]);

  const effectiveAreas = useMemo(() => {
    if (areas.length > 0) return areas;
    return dataset?.areas ?? [];
  }, [areas, dataset?.areas]);

  const handleExportTrips = (format: 'csv' | 'xls') => {
    if (!snapshot) return;
    const headers = [
      'رقم المشوار',
      'الحالة',
      'الراكب',
      'هاتف الراكب',
      'السائق',
      'كود السائق',
      'نوع المركبة',
      'رقم اللوحة',
      'من منطقة',
      'نقطة الانطلاق',
      'إلى منطقة',
      'الوجهة',
      'المسافة (كم)',
      'عدد الركاب',
      'الأجرة (ر.ي)',
      'تاريخ الإنشاء',
    ];
    const rows = snapshot.filteredTrips.map((t) => [
      t.tripCode,
      TRIP_STATUS_LABELS[t.status],
      t.passengerName,
      t.passengerPhone,
      t.driverName,
      t.driverCode,
      VEHICLE_TYPE_LABELS[t.vehicleType],
      t.plateNumber,
      t.originAreaName,
      t.originLabel,
      t.destinationAreaName,
      t.destinationLabel,
      t.distanceKm,
      t.passengersCount,
      t.fareYer,
      String(t.createdAt || ''),
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      exportRowsToCsv(`alawayn-trips-${stamp}.csv`, headers, rows);
    } else {
      exportRowsToExcelXml(`alawayn-trips-${stamp}.xls`, 'المشاوير', headers, rows);
    }
    setExportNotice(`تم تصدير تقرير المشاوير (${rows.length} سجل) بصيغة ${format.toUpperCase()}.`);
  };

  const handleExportDrivers = (format: 'csv' | 'xls') => {
    if (!dataset) return;
    const headers = [
      'كود السائق',
      'الاسم الكامل',
      'الهاتف',
      'الاعتماد',
      'المنطقة',
      'نوع المركبة',
      'الموديل',
      'رقم اللوحة',
      'السعة',
      'خط السير',
      'المشاوير المنجزة',
      'متوسط التقييم',
      'عدد التقييمات',
    ];
    const rows = dataset.drivers.map((d) => [
      d.driverCode,
      d.fullName,
      d.phone,
      DRIVER_APPROVAL_LABELS[d.approvalStatus],
      d.areaName,
      VEHICLE_TYPE_LABELS[d.vehicleType],
      d.vehicleModel,
      d.plateNumber,
      d.seatCapacity,
      d.routeSummary,
      d.tripsCount,
      d.ratingAvg,
      d.ratingCount,
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      exportRowsToCsv(`alawayn-drivers-${stamp}.csv`, headers, rows);
    } else {
      exportRowsToExcelXml(`alawayn-drivers-${stamp}.xls`, 'السائقون', headers, rows);
    }
    setExportNotice(`تم تصدير سجل السائقين (${rows.length} سائق) بصيغة ${format.toUpperCase()}.`);
  };

  const handleExportRatings = (format: 'csv' | 'xls') => {
    if (!snapshot) return;
    const headers = [
      'رقم المشوار',
      'الراكب',
      'السائق',
      'كود السائق',
      'من',
      'إلى',
      'تقييم السائق (من 5)',
      'تقييم التطبيق (من 5)',
      'تعليق السائق',
      'تعليق التطبيق',
      'التاريخ',
    ];
    const rows = snapshot.filteredRatings.map((r) => [
      r.tripCode,
      r.passengerName,
      r.driverName,
      r.driverCode,
      r.originAreaName,
      r.destinationAreaName,
      r.driverStars,
      r.appStars,
      r.comment,
      r.appComment,
      String(r.createdAt || ''),
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      exportRowsToCsv(`alawayn-ratings-${stamp}.csv`, headers, rows);
    } else {
      exportRowsToExcelXml(`alawayn-ratings-${stamp}.xls`, 'التقييمات', headers, rows);
    }
    setExportNotice(`تم تصدير تقرير التقييمات (${rows.length} تقييم) بصيغة ${format.toUpperCase()}.`);
  };

  const handleExportComplaints = (format: 'csv' | 'xls') => {
    if (!snapshot) return;
    const headers = [
      'رقم الشكوى',
      'التصنيف',
      'الأهمية',
      'الحالة',
      'المبلّغ',
      'هاتف المبلّغ',
      'الطرف المعني',
      'كود السائق',
      'رقم المشوار',
      'العنوان',
      'التفاصيل',
      'رد الإدارة',
      'التاريخ',
    ];
    const rows = snapshot.filteredComplaints.map((c) => [
      c.complaintCode,
      COMPLAINT_CATEGORY_LABELS[c.category],
      COMPLAINT_PRIORITY_LABELS[c.priority],
      COMPLAINT_STATUS_LABELS[c.status],
      c.reporterName,
      c.reporterPhone,
      c.againstName,
      c.driverCode,
      c.tripCode,
      c.subject,
      c.description,
      c.resolutionNote,
      String(c.createdAt || ''),
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      exportRowsToCsv(`alawayn-complaints-${stamp}.csv`, headers, rows);
    } else {
      exportRowsToExcelXml(`alawayn-complaints-${stamp}.xls`, 'الشكاوى', headers, rows);
    }
    setExportNotice(`تم تصدير سجل الشكاوى (${rows.length} شكوى) بصيغة ${format.toUpperCase()}.`);
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const maxDailyTrips = useMemo(() => {
    if (!snapshot) return 1;
    return Math.max(1, ...snapshot.dailySeries.map((d) => d.trips));
  }, [snapshot]);

  return (
    <div className="space-y-5">
      {/* Print-only executive header for clean PDF reports */}
      <div className="hidden print:block border-b-2 border-teal-800 pb-3 mb-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">
              تقرير التحليلات والأداء التشغيلي — منصة على وين (عدن)
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              أُعدّ بواسطة: {currentUser.fullName} · نطاق التاريخ:{' '}
              {dateRange === 'all' ? 'كامل السجل' : `آخر ${dateRange} يوماً`}
              {areaFilter
                ? ` · المنطقة: ${effectiveAreas.find((a) => a.id === areaFilter)?.name || areaFilter}`
                : ' · جميع مديريات عدن'}
            </p>
          </div>
          <div className="text-left text-xs font-mono-tabular text-slate-600">
            {new Date().toLocaleString('ar-YE')}
          </div>
        </div>
      </div>

      {/* Top Toolbar */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-teal-700 dark:text-teal-400" />
              <span>التحليلات والتقارير التنفيذية</span>
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              مؤشرات المشاوير، الإيرادات، تقييمات الجودة، الشكاوى، وتصدير الجداول بصيغ Excel وCSV وPDF.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadData}
              disabled={loading || !isOnline}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>

            <button
              type="button"
              onClick={handlePrintPdf}
              disabled={!snapshot}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-extrabold disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              <Printer className="h-4 w-4" />
              <span>طباعة / حفظ PDF</span>
            </button>
          </div>
        </div>

        {/* Filters & Export Strip */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="lg:col-span-5 flex flex-wrap items-center gap-2">
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DateRangeFilter)}
              aria-label="الفترة الزمنية"
              className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 font-bold text-slate-900 dark:text-white"
            >
              <option value="7">آخر 7 أيام</option>
              <option value="30">آخر 30 يوماً</option>
              <option value="90">آخر 90 يوماً</option>
              <option value="all">جميع الفترات</option>
            </select>

            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              aria-label="تصفية حسب المنطقة"
              className="flex-1 min-w-[160px] min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 font-bold text-slate-900 dark:text-white"
            >
              <option value="">جميع مديريات عدن</option>
              {effectiveAreas.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-7 flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              disabled={!snapshot}
              onClick={() => handleExportTrips('xls')}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-emerald-700/30 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 px-3 py-1.5 font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap transition-colors"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>المشاوير Excel</span>
            </button>
            <button
              type="button"
              disabled={!snapshot}
              onClick={() => handleExportTrips('csv')}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>المشاوير CSV</span>
            </button>
            <button
              type="button"
              disabled={!snapshot}
              onClick={() => handleExportDrivers('xls')}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-emerald-700/30 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 px-3 py-1.5 font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap transition-colors"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>السائقون Excel</span>
            </button>
            <button
              type="button"
              disabled={!snapshot}
              onClick={() => handleExportRatings('csv')}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>التقييمات CSV</span>
            </button>
            <button
              type="button"
              disabled={!snapshot}
              onClick={() => handleExportComplaints('xls')}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-amber-600/30 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-3 py-1.5 font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50 whitespace-nowrap transition-colors"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>الشكاوى Excel</span>
            </button>
          </div>
        </div>
      </div>

      {exportNotice && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-800 dark:text-emerald-200 print:hidden">
          {exportNotice}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {dataset?.warnings && dataset.warnings.length > 0 && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2 print:hidden">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            تعذر تحميل بعض السجلات الثانوية ({dataset.warnings.map((w) => w.collection).join('، ')})، وتستمر بقية البيانات بالعرض بشكل طبيعي.
          </span>
        </div>
      )}

      {loading && !snapshot ? (
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-6 w-6 animate-spin text-teal-700" />
          <span>جاري تجميع مؤشرات المنصة...</span>
        </div>
      ) : (
        snapshot && (
          <>
            {/* Primary KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  إجمالي المشاوير
                </div>
                <div className="mt-1.5 text-2xl font-extrabold text-slate-900 dark:text-white font-mono-tabular">
                  {snapshot.kpis.totalTrips.toLocaleString('en-US')}
                </div>
                <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400 font-mono-tabular">
                  إتمام {snapshot.kpis.completionRatePct}% ({snapshot.kpis.completedTrips.toLocaleString('en-US')})
                </div>
              </div>

              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  إيراد المشاوير المكتملة
                </div>
                <div className="mt-1.5 text-xl font-extrabold text-teal-800 dark:text-teal-300 font-mono-tabular">
                  {snapshot.kpis.totalRevenueYer.toLocaleString('en-US')} ر.ي
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  متوسط الأجرة: {snapshot.kpis.avgFareYer.toLocaleString('en-US')} ر.ي
                </div>
              </div>

              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  السائقون المعتمدون
                </div>
                <div className="mt-1.5 text-2xl font-extrabold text-slate-900 dark:text-white font-mono-tabular">
                  {snapshot.kpis.approvedDrivers.toLocaleString('en-US')}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  متاح الآن: {snapshot.kpis.availableDriversNow} · معلق: {snapshot.kpis.pendingDrivers}
                </div>
              </div>

              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  تقييم السائقين والتطبيق
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-2xl font-extrabold text-amber-600 font-mono-tabular">
                  <Star className="h-5 w-5 fill-amber-400 text-amber-500" />
                  <span>{snapshot.kpis.avgDriverStars || '—'}</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  التطبيق: {snapshot.kpis.avgAppStars || '—'}/5 ({snapshot.kpis.totalRatings} تقييم)
                </div>
              </div>

              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  الشكاوى والبلاغات
                </div>
                <div className="mt-1.5 text-2xl font-extrabold text-slate-900 dark:text-white font-mono-tabular">
                  {snapshot.kpis.totalComplaints.toLocaleString('en-US')}
                </div>
                <div className="mt-1 text-[11px] text-amber-700 dark:text-amber-400 font-mono-tabular">
                  مفتوحة: {snapshot.kpis.openComplaints} · محلولة: {snapshot.kpis.resolvedComplaints}
                </div>
              </div>

              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {canReadUsers ? 'المستخدمون والجدولة' : 'المشاوير المجدولة'}
                </div>
                <div className="mt-1.5 text-2xl font-extrabold text-slate-900 dark:text-white font-mono-tabular">
                  {(canReadUsers ? snapshot.kpis.totalUsers : snapshot.kpis.totalSchedules).toLocaleString('en-US')}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  مجدولة نشطة: {snapshot.kpis.activeSchedules} / {snapshot.kpis.totalSchedules}
                </div>
              </div>
            </div>

            {/* Charts Row */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Daily Trend SVG Chart */}
              <div className="lg:col-span-7 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    حركة المشاوير اليومية ({snapshot.dailySeries.length} يوماً)
                  </h2>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                    الإيراد اليومي والمشاوير
                  </span>
                </div>

                <div className="w-full overflow-x-auto">
                  <div className="min-w-[440px]">
                    <svg
                      viewBox="0 0 640 190"
                      className="w-full h-44"
                      role="img"
                      aria-label="مخطط المشاوير اليومية"
                    >
                      {[0.25, 0.5, 0.75, 1].map((ratio) => {
                        const y = 150 - ratio * 120;
                        return (
                          <line
                            key={ratio}
                            x1="12"
                            x2="628"
                            y1={y}
                            y2={y}
                            stroke="currentColor"
                            className="text-slate-200 dark:text-slate-800"
                            strokeDasharray="3 3"
                          />
                        );
                      })}
                      {snapshot.dailySeries.map((day, idx) => {
                        const count = snapshot.dailySeries.length;
                        const slotW = 616 / count;
                        const barW = Math.max(14, slotW * 0.56);
                        const x = 12 + idx * slotW + (slotW - barW) / 2;
                        const barH = Math.max(4, (day.trips / maxDailyTrips) * 120);
                        const y = 150 - barH;
                        return (
                          <g key={day.dateKey}>
                            <rect
                              x={x}
                              y={y}
                              width={barW}
                              height={barH}
                              rx={5}
                              className={
                                day.trips > 0
                                  ? 'fill-teal-700 dark:fill-teal-500'
                                  : 'fill-slate-200 dark:fill-slate-800'
                              }
                            >
                              <title>
                                {`${day.label}: ${day.trips} مشوار — ${day.revenueYer.toLocaleString(
                                  'en-US'
                                )} ر.ي`}
                              </title>
                            </rect>
                            {day.trips > 0 && (
                              <text
                                x={x + barW / 2}
                                y={y - 5}
                                textAnchor="middle"
                                className="fill-slate-700 dark:fill-slate-300 text-[10px] font-bold font-mono-tabular"
                              >
                                {day.trips}
                              </text>
                            )}
                            <text
                              x={x + barW / 2}
                              y={172}
                              textAnchor="middle"
                              className="fill-slate-500 text-[9px] font-mono-tabular"
                            >
                              {day.label}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                </div>
              </div>

              {/* Ratings Distribution & Vehicle Breakdown */}
              <div className="lg:col-span-5 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
                <div className="space-y-2.5">
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    توزيع تقييمات السائقين (5 ← 1)
                  </h2>
                  <div className="space-y-2">
                    {snapshot.ratingDistribution.map((row) => {
                      const pct =
                        snapshot.kpis.totalRatings > 0
                          ? Math.round((row.driverCount / snapshot.kpis.totalRatings) * 100)
                          : 0;
                      return (
                        <div key={row.stars} className="flex items-center gap-2.5 text-xs">
                          <span className="w-10 font-bold font-mono-tabular flex items-center gap-1 text-slate-700 dark:text-slate-300">
                            {row.stars}
                            <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
                          </span>
                          <div className="flex-1 h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-amber-400"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-16 text-left font-mono-tabular text-slate-600 dark:text-slate-400">
                            {row.driverCount} ({pct}%)
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
                    المشاوير والإيراد حسب نوع المركبة
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {snapshot.tripsByVehicle.map((v) => (
                      <div
                        key={v.vehicleType}
                        className="py-2 flex items-center justify-between gap-2"
                      >
                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                          {VEHICLE_TYPE_LABELS[v.vehicleType]}
                        </span>
                        <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                          {v.trips.toLocaleString('en-US')} مشوار · {v.revenueYer.toLocaleString('en-US')} ر.ي
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Routes, Areas & Top Drivers Tables */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Top Drivers Leaderboard */}
              <div className="lg:col-span-7 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3">
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  أبرز السائقين أداءً وتقييماً
                </h2>
                {snapshot.topDrivers.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">لا يوجد سائقون معتمدون بعد.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-2 text-right font-bold">السائق</th>
                          <th className="py-2 text-right font-bold">المركبة</th>
                          <th className="py-2 text-left font-bold">المشاوير</th>
                          <th className="py-2 text-left font-bold">التقييم</th>
                          <th className="py-2 text-left font-bold">الإيراد (ر.ي)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {snapshot.topDrivers.map((d) => (
                          <tr key={d.driverId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 font-bold text-slate-900 dark:text-white">
                              {d.fullName}{' '}
                              <span className="font-mono-tabular text-[11px] font-normal text-teal-800 dark:text-teal-300">
                                ({d.driverCode})
                              </span>
                            </td>
                            <td className="py-2.5 text-slate-600 dark:text-slate-400">
                              {VEHICLE_TYPE_LABELS[d.vehicleType]}
                            </td>
                            <td className="py-2.5 text-left font-mono-tabular font-bold text-slate-900 dark:text-white">
                              {d.tripsCount.toLocaleString('en-US')}
                            </td>
                            <td className="py-2.5 text-left font-mono-tabular text-slate-700 dark:text-slate-300">
                              {d.ratingCount > 0 ? `${d.ratingAvg.toFixed(1)} (${d.ratingCount})` : '—'}
                            </td>
                            <td className="py-2.5 text-left font-mono-tabular font-bold text-teal-800 dark:text-teal-300">
                              {d.revenueYer.toLocaleString('en-US')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Aden Districts & Complaints Breakdown */}
              <div className="lg:col-span-5 space-y-4">
                <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3">
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    نشاط المناطق والخطوط الأكثر طلباً
                  </h2>
                  {snapshot.topRoutes.length === 0 ? (
                    <p className="text-xs text-slate-500">لا توجد مشاوير مسجلة في النطاق المحدد.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {snapshot.topRoutes.map((route) => (
                        <div
                          key={route.routeLabel}
                          className="py-2 flex items-center justify-between gap-2"
                        >
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {route.routeLabel}
                          </span>
                          <span className="font-mono-tabular font-bold text-slate-700 dark:text-slate-300 shrink-0">
                            {route.trips.toLocaleString('en-US')} رحلة · {route.revenueYer.toLocaleString('en-US')} ر.ي
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3">
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    توزيع الشكاوى حسب التصنيف
                  </h2>
                  {snapshot.complaintsByCategory.length === 0 ? (
                    <p className="text-xs text-slate-500">لا توجد شكاوى مسجلة في النطاق المحدد.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {snapshot.complaintsByCategory.map((item) => (
                        <div
                          key={item.category}
                          className="py-2 flex items-center justify-between gap-2"
                        >
                          <span className="text-slate-700 dark:text-slate-300">
                            {COMPLAINT_CATEGORY_LABELS[item.category]}
                          </span>
                          <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                            {item.count.toLocaleString('en-US')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
};
