import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Smartphone, Star, UserCheck, X } from 'lucide-react';
import { usePriceVisibility } from '../contexts/PriceVisibilityContext';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import { submitTripRating } from '../services/ratingService';
import {
  APP_CURRENCY_LABEL_AR,
  HIDDEN_PRICE_LABEL_AR,
  type TripRatingRecord,
  type TripRecord,
  type UserProfile,
} from '../types';

interface TripRatingModalProps {
  profile: UserProfile;
  trip: TripRecord;
  onClose: () => void;
  onSubmitted: (rating: TripRatingRecord) => void;
}

const STAR_LABELS: Record<number, string> = {
  1: 'ضعيف جداً',
  2: 'بحاجة لتحسين',
  3: 'جيد',
  4: 'جيد جداً',
  5: 'ممتاز',
};

export const TripRatingModal: React.FC<TripRatingModalProps> = ({
  profile,
  trip,
  onClose,
  onSubmitted,
}) => {
  const { canViewAllPrices } = usePriceVisibility();
  const [driverStars, setDriverStars] = useState(5);
  const [appStars, setAppStars] = useState(5);
  const [comment, setComment] = useState('');
  const [appComment, setAppComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const saved = await submitTripRating(profile, trip, {
        driverStars,
        appStars,
        comment,
        appComment,
      });
      onSubmitted(saved);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر حفظ التقييم حالياً.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-bold text-teal-800 dark:text-teal-300 font-mono-tabular">
              {trip.tripCode} · تقييم ما بعد المشوار
            </div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              كيف كانت رحلتك مع {trip.driverName}؟
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة التقييم"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          {/* Trip Summary */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5 text-xs space-y-1">
            <div className="font-bold text-slate-900 dark:text-white">
              {trip.originLabel} ← {trip.destinationLabel}
            </div>
            <div className="text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 font-mono-tabular">
              <span>الكابتن: {trip.driverName} ({trip.driverCode})</span>
              <span aria-hidden="true">·</span>
              <span>
                {canViewAllPrices
                  ? `الأجرة: ${trip.fareYer.toLocaleString('en-US')} ${APP_CURRENCY_LABEL_AR}`
                  : HIDDEN_PRICE_LABEL_AR}
              </span>
            </div>
          </div>

          {/* Driver Rating */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                <UserCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>تقييم السائق والمركبة</span>
              </label>
              <span className="text-xs font-bold text-amber-600 dark:text-amber-400 font-mono-tabular">
                {driverStars} / 5 · {STAR_LABELS[driverStars]}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              {[1, 2, 3, 4, 5].map((star) => {
                const active = star <= driverStars;
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setDriverStars(star)}
                    aria-label={`تقييم السائق ${star} نجوم`}
                    className={`flex-1 min-h-[48px] rounded-xl border flex items-center justify-center transition-colors ${
                      active
                        ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-500'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-300 dark:text-slate-600 hover:border-amber-300'
                    }`}
                  >
                    <Star className={`h-6 w-6 ${active ? 'fill-amber-400 text-amber-500' : ''}`} />
                  </button>
                );
              })}
            </div>

            <textarea
              rows={2}
              maxLength={400}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="ملاحظاتك عن التزام السائق، نظافة المركبة، والالتزام بالتسعيرة (اختياري)..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {/* App Rating */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Smartphone className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>تقييم تطبيق «على وين»</span>
              </label>
              <span className="text-xs font-bold text-teal-800 dark:text-teal-300 font-mono-tabular">
                {appStars} / 5 · {STAR_LABELS[appStars]}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              {[1, 2, 3, 4, 5].map((star) => {
                const active = star <= appStars;
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setAppStars(star)}
                    aria-label={`تقييم التطبيق ${star} نجوم`}
                    className={`flex-1 min-h-[48px] rounded-xl border flex items-center justify-center transition-colors ${
                      active
                        ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-300 dark:text-slate-600 hover:border-teal-400'
                    }`}
                  >
                    <Star
                      className={`h-6 w-6 ${
                        active ? 'fill-teal-600 text-teal-700 dark:fill-teal-400 dark:text-teal-300' : ''
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <textarea
              rows={2}
              maxLength={400}
              value={appComment}
              onChange={(e) => setAppComment(e.target.value)}
              placeholder="اقتراحاتك لتحسين دقة الخريطة، الإشعارات، أو سرعة الطلب في عدن (اختياري)..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              لاحقاً
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2 text-xs font-extrabold disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              <span>اعتماد التقييم</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
