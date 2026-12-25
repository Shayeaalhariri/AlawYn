import React from 'react';
import { Ban, Check, Lock, User } from 'lucide-react';
import type { SharedRouteRecord, SharedRouteSeatState } from '../types/sharedRoute';

interface SharedRouteSeatGridProps {
  route: SharedRouteRecord;
  currentUid: string;
  isDriver: boolean;
  canBook: boolean;
  selectedSeat: number | null;
  onSelectSeat: (seatNumber: number) => void;
  onToggleDisableSeat?: (seatNumber: number) => void;
  busy?: boolean;
}

export const SharedRouteSeatGrid: React.FC<SharedRouteSeatGridProps> = ({
  route,
  currentUid,
  isDriver,
  canBook,
  selectedSeat,
  onSelectSeat,
  onToggleDisableSeat,
  busy = false,
}) => {
  const totalSeats = Math.max(0, route.seatCapacity || 0);
  const seats = Array.from({ length: totalSeats }, (_, idx) => idx + 1);

  if (totalSeats === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
        لم يتم تعيين مركبة أو مقاعد بعد — بانتظار قبول سائق معتمد لهذا الطلب.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded bg-emerald-600 inline-block" />
          <span>متاح للحجز</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded bg-rose-600 inline-block" />
          <span>محجوز</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 rounded bg-slate-400 dark:bg-slate-600 inline-block" />
          <span>معطّل</span>
        </span>
        {selectedSeat !== null && (
          <span className="inline-flex items-center gap-1.5 font-bold text-teal-800 dark:text-teal-300">
            <span className="h-3.5 w-3.5 rounded ring-2 ring-teal-600 bg-emerald-600 inline-block" />
            <span>المقعد المختار: #{selectedSeat}</span>
          </span>
        )}
      </div>

      {/* Vehicle layout grid */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pb-2 border-b border-slate-200/80 dark:border-slate-800">
          <span className="font-bold text-slate-700 dark:text-slate-200">
            مقدمة المركبة — مقعد السائق ({route.driverName || 'غير محدد'})
          </span>
          <span className="font-mono-tabular">
            المحجوز: {route.bookedSeatsCount} / {route.bookableSeatsCount} (الحد الأدنى للانطلاق: {route.minSeatsToDepart})
          </span>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
          {seats.map((seatNum) => {
            const key = String(seatNum);
            const state: SharedRouteSeatState = route.seatStates?.[key] || 'available';
            const holderUid = route.seatHolders?.[key] || '';
            const holderName = route.seatHolderNames?.[key] || '';
            const isMine = Boolean(currentUid && holderUid === currentUid);
            const isSelected = selectedSeat === seatNum;

            const colorClass =
              state === 'available'
                ? isSelected
                  ? 'bg-emerald-700 text-white border-emerald-900 ring-2 ring-teal-500'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
                : state === 'booked'
                ? isMine
                  ? 'bg-rose-700 text-white border-rose-900 ring-2 ring-amber-400'
                  : 'bg-rose-600/90 text-white border-rose-700 opacity-95'
                : 'bg-slate-300 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-400/70 dark:border-slate-600';

            const clickable = isDriver
              ? state !== 'booked' && Boolean(onToggleDisableSeat) && !busy
              : canBook && state === 'available' && !busy;

            return (
              <button
                key={seatNum}
                type="button"
                disabled={!clickable}
                onClick={() => {
                  if (isDriver && onToggleDisableSeat && state !== 'booked') {
                    onToggleDisableSeat(seatNum);
                  } else if (canBook && state === 'available') {
                    onSelectSeat(seatNum);
                  }
                }}
                title={
                  state === 'booked'
                    ? isMine
                      ? `مقعدك (#${seatNum})`
                      : `محجوز${isDriver && holderName ? `: ${holderName}` : ''}`
                    : state === 'disabled'
                    ? isDriver
                      ? 'اضغط لإعادة تفعيل المقعد'
                      : 'مقعد معطّل'
                    : isDriver
                    ? 'اضغط لتعطيل المقعد'
                    : `اختيار المقعد #${seatNum}`
                }
                className={`min-h-[58px] rounded-xl border p-2 flex flex-col items-center justify-center gap-1 transition-all ${colorClass} ${
                  clickable ? 'cursor-pointer active:scale-[0.98]' : 'cursor-not-allowed'
                }`}
              >
                <div className="flex items-center gap-1 text-xs font-extrabold font-mono-tabular">
                  {state === 'available' ? (
                    isSelected ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <User className="h-3.5 w-3.5" />
                    )
                  ) : state === 'booked' ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Ban className="h-3.5 w-3.5" />
                  )}
                  <span>#{seatNum}</span>
                </div>
                <span className="text-[10px] font-bold truncate max-w-full">
                  {state === 'booked'
                    ? isMine
                      ? 'مقعدك'
                      : isDriver && holderName
                      ? holderName
                      : 'محجوز'
                    : state === 'disabled'
                    ? 'معطّل'
                    : 'متاح'}
                </span>
              </button>
            );
          })}
        </div>

        {isDriver && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            وضع السائق: يمكنك الضغط على أي مقعد غير محجوز لتعطيله (رمادي) أو إعادة إتاحته (أخضر). لا يمكن تعطيل المقاعد المحجوزة.
          </p>
        )}
      </div>
    </div>
  );
};
