import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  Loader2,
  MessageSquareWarning,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import { useFirebaseAuthUser } from '../hooks/useFirebaseAuthUser';
import { formatRelativeAgeArabic } from '../services/busLocationService';
import {
  appendReporterComplaintNote,
  createComplaint,
  subscribeAllComplaintsForStaff,
  subscribeMyComplaints,
  updateComplaintByStaff,
} from '../services/complaintService';
import { subscribeDriverTrips, subscribePassengerTrips } from '../services/tripService';
import {
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_PRIORITY_LABELS,
  COMPLAINT_STATUS_LABELS,
  type ComplaintCategory,
  type ComplaintPriority,
  type ComplaintRecord,
  type ComplaintStatus,
  type DriverRecord,
  type TripRecord,
  type UserProfile,
} from '../types';

interface ComplaintsViewProps {
  profile: UserProfile;
  drivers: DriverRecord[];
  isOnline: boolean;
  canReviewComplaints: boolean;
  prefillTrip?: TripRecord | null;
  onClearPrefillTrip?: () => void;
}

export const ComplaintsView: React.FC<ComplaintsViewProps> = ({
  profile,
  drivers,
  isOnline,
  canReviewComplaints,
  prefillTrip,
  onClearPrefillTrip,
}) => {
  const [activeTab, setActiveTab] = useState<'my' | 'staff'>(
    canReviewComplaints && !prefillTrip ? 'staff' : 'my'
  );

  const [myComplaints, setMyComplaints] = useState<ComplaintRecord[]>([]);
  const [staffComplaints, setStaffComplaints] = useState<ComplaintRecord[]>([]);
  const [myTrips, setMyTrips] = useState<TripRecord[]>([]);

  // Submission Form State
  const [category, setCategory] = useState<ComplaintCategory>('driver_behavior');
  const [priority, setPriority] = useState<ComplaintPriority>('medium');
  const [selectedTripId, setSelectedTripId] = useState<string>(prefillTrip?.id || '');
  const [selectedDriverId, setSelectedDriverId] = useState<string>(prefillTrip?.driverId || '');
  const [subject, setSubject] = useState<string>(
    prefillTrip ? `شكوى بخصوص المشوار ${prefillTrip.tripCode}` : ''
  );
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Reporter follow-up edit state (when complaint is still open)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDescDraft, setEditDescDraft] = useState('');

  // Staff moderation filters & action drafts
  const [statusFilter, setStatusFilter] = useState<'all' | ComplaintStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [staffStatusDraft, setStaffStatusDraft] = useState<ComplaintStatus>('under_review');
  const [staffPriorityDraft, setStaffPriorityDraft] = useState<ComplaintPriority>('medium');
  const [staffNoteDraft, setStaffNoteDraft] = useState('');
  const [savingStaffId, setSavingStaffId] = useState<string | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const firebaseUser = useFirebaseAuthUser();
  const isFirebaseAuthenticated = Boolean(firebaseUser);

  useEffect(() => {
    if (prefillTrip) {
      setActiveTab('my');
      setSelectedTripId(prefillTrip.id);
      setSelectedDriverId(prefillTrip.driverId);
      setSubject(`شكوى بخصوص المشوار ${prefillTrip.tripCode}`);
    }
  }, [prefillTrip]);

  useEffect(() => {
    const unsubMy = subscribeMyComplaints(profile.uid, setMyComplaints, (err) =>
      setErrorMsg((prev) => prev || formatFirestoreErrorMessageAr(err, 'تعذر تحميل شكاواك.'))
    );
    const unsubPassTrips = subscribePassengerTrips(profile.uid, (list) => {
      setMyTrips((prev) => {
        const map = new Map<string, TripRecord>();
        [...list, ...prev].forEach((t) => map.set(t.id, t));
        return Array.from(map.values());
      });
    });
    const unsubDrvTrips =
      profile.role === 'driver'
        ? subscribeDriverTrips(profile.uid, (list) => {
            setMyTrips((prev) => {
              const map = new Map<string, TripRecord>();
              [...list, ...prev].forEach((t) => map.set(t.id, t));
              return Array.from(map.values());
            });
          })
        : () => {};

    let unsubStaff = () => {};
    if (canReviewComplaints) {
      unsubStaff = subscribeAllComplaintsForStaff(setStaffComplaints, (err) =>
        setErrorMsg((prev) =>
          prev || formatFirestoreErrorMessageAr(err, 'تعذر تحميل سجل الشكاوى الإداري.')
        )
      );
    }

    return () => {
      unsubMy();
      unsubPassTrips();
      unsubDrvTrips();
      unsubStaff();
    };
  }, [profile.uid, profile.role, canReviewComplaints, isFirebaseAuthenticated]);

  const linkedTrip = useMemo(() => {
    if (prefillTrip && prefillTrip.id === selectedTripId) return prefillTrip;
    return myTrips.find((t) => t.id === selectedTripId) ?? null;
  }, [myTrips, selectedTripId, prefillTrip]);

  const linkedDriver = useMemo(() => {
    if (linkedTrip) {
      return drivers.find((d) => d.id === linkedTrip.driverId) ?? null;
    }
    return drivers.find((d) => d.id === selectedDriverId) ?? null;
  }, [linkedTrip, drivers, selectedDriverId]);

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const created = await createComplaint(profile, {
        category,
        priority,
        subject,
        description,
        trip: linkedTrip,
        againstDriver: linkedTrip ? null : linkedDriver,
      });
      setMyComplaints((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setSubject('');
      setDescription('');
      setSelectedTripId('');
      setSelectedDriverId('');
      onClearPrefillTrip?.();
      setSuccessMsg(
        !isOnline || !isFirebaseAuthenticated
          ? `تم حفظ الشكوى محلياً في طابور المزامنة برقم مرجعي: ${created.complaintCode} وستُرفع فور عودة الاتصال.`
          : `تم تسجيل الشكوى بنجاح برقم مرجعي: ${created.complaintCode}`
      );
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر إرسال الشكوى حالياً.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveReporterFollowup = async (complaint: ComplaintRecord) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await appendReporterComplaintNote(profile, complaint, editDescDraft);
      setEditingId(null);
      setSuccessMsg(`تم تحديث تفاصيل الشكوى ${complaint.complaintCode}.`);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحديث الشكوى.'));
    }
  };

  const handleStaffSave = async (complaint: ComplaintRecord) => {
    setSavingStaffId(complaint.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await updateComplaintByStaff(profile, complaint, {
        status: staffStatusDraft,
        priority: staffPriorityDraft,
        resolutionNote: staffNoteDraft,
      });
      setReviewingId(null);
      setSuccessMsg(`تم تحديث حالة الشكوى ${complaint.complaintCode} وإرسال إشعار لمقدّمها.`);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر حفظ قرار المراجعة.'));
    } finally {
      setSavingStaffId(null);
    }
  };

  const filteredStaffComplaints = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return staffComplaints.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.complaintCode.toLowerCase().includes(q) ||
        c.subject.toLowerCase().includes(q) ||
        c.reporterName.toLowerCase().includes(q) ||
        c.againstName.toLowerCase().includes(q) ||
        c.driverCode.toLowerCase().includes(q) ||
        c.tripCode.toLowerCase().includes(q)
      );
    });
  }, [staffComplaints, statusFilter, searchTerm]);

  const staffStats = useMemo(
    () => ({
      total: staffComplaints.length,
      open: staffComplaints.filter((c) => c.status === 'open').length,
      underReview: staffComplaints.filter((c) => c.status === 'under_review').length,
      resolved: staffComplaints.filter((c) => c.status === 'resolved').length,
    }),
    [staffComplaints]
  );

  const getStatusTextStyle = (status: ComplaintStatus) => {
    switch (status) {
      case 'resolved':
        return 'text-emerald-700 dark:text-emerald-300';
      case 'under_review':
        return 'text-amber-700 dark:text-amber-300';
      case 'rejected':
        return 'text-rose-700 dark:text-rose-300';
      default:
        return 'text-teal-700 dark:text-teal-300';
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <MessageSquareWarning className="h-5 w-5 text-teal-700 dark:text-teal-400" />
              <span>مركز الشكاوى والبلاغات</span>
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              تقديم البلاغات عن المشاوير أو التسعيرة أو الاستخدام، ومتابعة حالة المعالجة الإدارية بسرية تامة.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('my')}
            className={`min-h-[44px] rounded-xl px-4 py-2 font-bold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'my'
                ? 'bg-teal-700 dark:bg-teal-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Send className="h-4 w-4" />
            <span>شكاواي وتقديم بلاغ ({myComplaints.length})</span>
          </button>

          {canReviewComplaints && (
            <button
              type="button"
              onClick={() => setActiveTab('staff')}
              className={`min-h-[44px] rounded-xl px-4 py-2 font-bold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'staff'
                  ? 'bg-teal-700 dark:bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <ClipboardCheck className="h-4 w-4" />
              <span>مراجعة شكاوى المستخدمين</span>
              {staffStats.open + staffStats.underReview > 0 && (
                <span className="font-mono-tabular bg-amber-400 text-slate-950 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold">
                  {staffStats.open + staffStats.underReview}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {!isOnline && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-200">
          أنت حالياً دون اتصال: يمكنك إرسال شكوى جديدة وسيتم حفظها في طابور المزامنة المحلي ورفعها تلقائياً عند عودة الإنترنت.
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* TAB 1: SUBMIT & TRACK MY COMPLAINTS */}
      {activeTab === 'my' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Submission Form */}
          <form
            onSubmit={handleSubmitComplaint}
            className="lg:col-span-5 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 text-xs"
          >
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-600" />
              <span>تقديم شكوى أو بلاغ جديد</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  تصنيف الشكوى
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ComplaintCategory)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 font-semibold"
                >
                  {(Object.keys(COMPLAINT_CATEGORY_LABELS) as ComplaintCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {COMPLAINT_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  مستوى الأهمية
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as ComplaintPriority)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 font-semibold"
                >
                  {(Object.keys(COMPLAINT_PRIORITY_LABELS) as ComplaintPriority[]).map((pr) => (
                    <option key={pr} value={pr}>
                      {COMPLAINT_PRIORITY_LABELS[pr]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {myTrips.length > 0 && (
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ربط بمشوار معين (اختياري)
                </label>
                <select
                  value={selectedTripId}
                  onChange={(e) => {
                    const tid = e.target.value;
                    setSelectedTripId(tid);
                    const found = myTrips.find((t) => t.id === tid);
                    if (found) setSelectedDriverId(found.driverId);
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2"
                >
                  <option value="">بدون ربط بمشوار محدد</option>
                  {myTrips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.tripCode} — {t.originLabel} ← {t.destinationLabel} ({t.driverName})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!selectedTripId && drivers.length > 0 && (
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  السائق المعني (اختياري)
                </label>
                <select
                  value={selectedDriverId}
                  onChange={(e) => setSelectedDriverId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2"
                >
                  <option value="">شكوى عامة / تقنية دون تحديد سائق</option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.fullName} ({d.driverCode} · {d.plateNumber})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                عنوان الشكوى *
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={140}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="مثال: طلب أجرة أعلى من التسعيرة الرسمية"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                التفاصيل الكاملة *
              </label>
              <textarea
                rows={4}
                required
                minLength={5}
                maxLength={1500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="اشرح تفاصيل الواقعة، الوقت والمكان في عدن، وأي معلومات تساعد الإدارة في المعالجة السريعة..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2.5"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2.5 font-extrabold disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span>إرسال الشكوى للإدارة</span>
            </button>
          </form>

          {/* My Complaints History */}
          <div className="lg:col-span-7 space-y-3">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              سجل الشكاوى المقدّمة منك ({myComplaints.length})
            </h2>

            {myComplaints.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                لم تقدم أي شكاوى أو بلاغات حتى الآن. عند إرسال أي شكوى ستظهر هنا مع متابعة حالة المراجعة.
              </div>
            ) : (
              myComplaints.map((c) => (
                <div
                  key={c.id}
                  className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[11px]">
                        <strong className="text-teal-800 dark:text-teal-300">
                          {c.complaintCode}
                        </strong>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {COMPLAINT_CATEGORY_LABELS[c.category]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatRelativeAgeArabic(String(c.createdAt || ''))}
                        </span>
                      </div>
                      <h3 className="mt-1 text-sm font-extrabold text-slate-900 dark:text-white">
                        {c.subject}
                      </h3>
                    </div>

                    <span className={`text-xs font-extrabold ${getStatusTextStyle(c.status)}`}>
                      {COMPLAINT_STATUS_LABELS[c.status]}
                    </span>
                  </div>

                  {(c.tripCode || c.againstName) && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono-tabular">
                      {c.tripCode && <span>مشوار: {c.tripCode}</span>}
                      {c.tripCode && c.againstName && <span aria-hidden="true"> · </span>}
                      {c.againstName && (
                        <span>
                          الطرف المعني: {c.againstName}
                          {c.driverCode ? ` (${c.driverCode})` : ''}
                        </span>
                      )}
                    </div>
                  )}

                  {editingId === c.id ? (
                    <div className="space-y-2 pt-1">
                      <textarea
                        rows={3}
                        maxLength={1500}
                        value={editDescDraft}
                        onChange={(e) => setEditDescDraft(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveReporterFollowup(c)}
                          className="min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 font-bold"
                        >
                          حفظ التعديل
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 px-4 py-2 font-bold"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                      {c.description}
                    </p>
                  )}

                  {c.resolutionNote && (
                    <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 p-3 space-y-1">
                      <div className="font-bold text-emerald-900 dark:text-emerald-200">
                        رد الإدارة ({c.reviewedByName || 'فريق الرقابة'}):
                      </div>
                      <p className="text-emerald-800 dark:text-emerald-300 leading-relaxed">
                        {c.resolutionNote}
                      </p>
                    </div>
                  )}

                  {c.status === 'open' && editingId !== c.id && (
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(c.id);
                          setEditDescDraft(c.description);
                        }}
                        className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>إضافة تفاصيل قبل المراجعة</span>
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: STAFF COMPLAINT REVIEW & MODERATION */}
      {activeTab === 'staff' && canReviewComplaints && (
        <div className="space-y-4">
          {/* Summary KPI Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="text-slate-500 dark:text-slate-400">إجمالي الشكاوى</div>
              <div className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white font-mono-tabular">
                {staffStats.total}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="text-slate-500 dark:text-slate-400">جديدة بانتظار المراجعة</div>
              <div className="mt-1 text-xl font-extrabold text-teal-800 dark:text-teal-300 font-mono-tabular">
                {staffStats.open}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="text-slate-500 dark:text-slate-400">قيد التحقيق</div>
              <div className="mt-1 text-xl font-extrabold text-amber-600 font-mono-tabular">
                {staffStats.underReview}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="text-slate-500 dark:text-slate-400">تمت المعالجة والحل</div>
              <div className="mt-1 text-xl font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-tabular">
                {staffStats.resolved}
              </div>
            </div>
          </div>

          {/* Search & Status Filters */}
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-4 w-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ابحث برقم الشكوى، اسم المبلّغ، كود السائق، أو رقم المشوار..."
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-9 pl-3 py-2"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'open', 'under_review', 'resolved', 'rejected'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`min-h-[44px] rounded-xl px-3.5 py-2 font-bold transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === st
                      ? 'bg-teal-700 dark:bg-teal-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {st === 'all' ? 'الكل' : COMPLAINT_STATUS_LABELS[st].split(' — ')[0]}
                </button>
              ))}
            </div>
          </div>

          {/* Staff Complaints Queue */}
          {filteredStaffComplaints.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              لا توجد شكاوى مطابقة للتصفية الحالية.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredStaffComplaints.map((c) => {
                const isReviewOpen = reviewingId === c.id;
                return (
                  <div
                    key={c.id}
                    className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[11px]">
                          <strong className="text-teal-800 dark:text-teal-300">
                            {c.complaintCode}
                          </strong>
                          <span aria-hidden="true">·</span>
                          <span className="font-bold text-slate-700 dark:text-slate-300">
                            أهمية: {COMPLAINT_PRIORITY_LABELS[c.priority]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {COMPLAINT_CATEGORY_LABELS[c.category]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {formatRelativeAgeArabic(String(c.createdAt || ''))}
                          </span>
                        </div>
                        <h3 className="mt-1 text-sm font-extrabold text-slate-900 dark:text-white">
                          {c.subject}
                        </h3>
                        <div className="mt-1 text-slate-600 dark:text-slate-400">
                          المبلّغ: <strong>{c.reporterName}</strong> ({c.reporterPhone})
                          {c.againstName && (
                            <>
                              {' '}
                              · ضد: <strong>{c.againstName}</strong>{' '}
                              {c.driverCode ? `(${c.driverCode})` : ''}
                            </>
                          )}
                          {c.tripCode && (
                            <span className="font-mono-tabular"> · مشوار {c.tripCode}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className={`text-xs font-extrabold ${getStatusTextStyle(c.status)}`}>
                          {COMPLAINT_STATUS_LABELS[c.status]}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (isReviewOpen) {
                              setReviewingId(null);
                            } else {
                              setReviewingId(c.id);
                              setStaffStatusDraft(c.status);
                              setStaffPriorityDraft(c.priority);
                              setStaffNoteDraft(c.resolutionNote || '');
                            }
                          }}
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3.5 py-2 font-bold whitespace-nowrap"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>{isReviewOpen ? 'إغلاق' : 'مراجعة واتخاذ إجراء'}</span>
                        </button>
                      </div>
                    </div>

                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line bg-slate-50 dark:bg-slate-800/50 rounded-2xl p-3">
                      {c.description}
                    </p>

                    {c.resolutionNote && !isReviewOpen && (
                      <div className="text-[11px] text-emerald-800 dark:text-emerald-300">
                        قرار المراجعة ({c.reviewedByName}): {c.resolutionNote}
                      </div>
                    )}

                    {isReviewOpen && (
                      <div className="rounded-2xl border border-teal-700/30 bg-teal-50/40 dark:bg-teal-950/30 p-4 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                              تحديث الحالة
                            </label>
                            <select
                              value={staffStatusDraft}
                              onChange={(e) =>
                                setStaffStatusDraft(e.target.value as ComplaintStatus)
                              }
                              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2 font-bold"
                            >
                              {(Object.keys(COMPLAINT_STATUS_LABELS) as ComplaintStatus[]).map(
                                (st) => (
                                  <option key={st} value={st}>
                                    {COMPLAINT_STATUS_LABELS[st]}
                                  </option>
                                )
                              )}
                            </select>
                          </div>

                          <div>
                            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                              الأهمية
                            </label>
                            <select
                              value={staffPriorityDraft}
                              onChange={(e) =>
                                setStaffPriorityDraft(e.target.value as ComplaintPriority)
                              }
                              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2 font-bold"
                            >
                              {(Object.keys(COMPLAINT_PRIORITY_LABELS) as ComplaintPriority[]).map(
                                (pr) => (
                                  <option key={pr} value={pr}>
                                    {COMPLAINT_PRIORITY_LABELS[pr]}
                                  </option>
                                )
                              )}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                            ملاحظة القرار / الرد للمستخدم (سيصل كإشعار لمقدّم الشكوى)
                          </label>
                          <textarea
                            rows={3}
                            maxLength={600}
                            value={staffNoteDraft}
                            onChange={(e) => setStaffNoteDraft(e.target.value)}
                            placeholder="اكتب الإجراء المتخذ أو نتيجة التحقيق..."
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2"
                          />
                        </div>

                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setReviewingId(null)}
                            className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 px-4 py-2 font-bold"
                          >
                            إلغاء
                          </button>
                          <button
                            type="button"
                            disabled={savingStaffId === c.id}
                            onClick={() => handleStaffSave(c)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-5 py-2 font-extrabold disabled:opacity-50 whitespace-nowrap"
                          >
                            {savingStaffId === c.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-4 w-4" />
                            )}
                            <span>حفظ القرار وإشعار المبلّغ</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
