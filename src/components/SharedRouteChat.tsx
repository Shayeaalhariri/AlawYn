import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Lock, MessageCircle, Send } from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import {
  sendSharedRouteMessage,
  subscribeRouteMessages,
} from '../services/sharedRouteService';
import type { UserProfile } from '../types';
import type {
  SharedRouteMessageRecord,
  SharedRouteRecord,
} from '../types/sharedRoute';

interface SharedRouteChatProps {
  route: SharedRouteRecord;
  currentUser: UserProfile;
  isParticipant: boolean;
}

function formatMessageTime(createdAt: unknown): string {
  const ts = createdAt as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toLocaleTimeString('ar-YE', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return '';
}

export const SharedRouteChat: React.FC<SharedRouteChatProps> = ({
  route,
  currentUser,
  isParticipant,
}) => {
  const [messages, setMessages] = useState<SharedRouteMessageRecord[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const canAccess =
    isParticipant ||
    currentUser.role === 'super_admin' ||
    route.driverUid === currentUser.uid ||
    route.createdByUid === currentUser.uid;

  useEffect(() => {
    if (!canAccess) {
      setMessages([]);
      return;
    }
    const unsub = subscribeRouteMessages(
      route.id,
      canAccess,
      (list) => setMessages(list),
      (err) => setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحميل رسائل الرحلة.'))
    );
    return unsub;
  }, [route.id, canAccess]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  if (!canAccess) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2">
        <Lock className="h-5 w-5 text-slate-400 mx-auto" />
        <div className="text-xs font-extrabold text-slate-700 dark:text-slate-200">
          المحادثة الجماعية مقصورة على المشاركين في هذه الرحلة فقط
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          احجز مقعداً في هذه الرحلة لتنضم تلقائياً إلى محادثة الركاب والسائق.
        </p>
      </div>
    );
  }

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setErrorMsg(null);
    try {
      await sendSharedRouteMessage({ route, sender: currentUser, text });
      setDraft('');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر إرسال الرسالة.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-white">
          <MessageCircle className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          <span>محادثة الرحلة الجماعية ({route.participantUids?.length || 1} مشارك)</span>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          للمشاركين فقط
        </span>
      </div>

      {errorMsg && (
        <div className="px-4 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-200 border-b border-rose-200 dark:border-rose-800">
          {errorMsg}
        </div>
      )}

      <div className="max-h-72 min-h-[160px] overflow-y-auto p-4 space-y-2.5">
        {messages.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            لا توجد رسائل بعد. ابدأ التنسيق مع المشاركين في الرحلة حول نقطة التجمع وموعد الانطلاق.
          </div>
        ) : (
          messages.map((msg) => {
            const isMe = msg.senderUid === currentUser.uid;
            const roleLabel =
              msg.senderRole === 'driver'
                ? 'السائق'
                : msg.senderRole === 'admin'
                ? 'الإدارة'
                : 'راكب';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMe ? 'items-start' : 'items-end'}`}
              >
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mb-0.5 px-1">
                  {msg.senderName} · {roleLabel}
                  {formatMessageTime(msg.createdAt) ? ` · ${formatMessageTime(msg.createdAt)}` : ''}
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                    isMe
                      ? 'bg-teal-700 dark:bg-teal-600 text-white rounded-tr-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-tl-sm'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={handleSend}
        className="p-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 bg-slate-50/70 dark:bg-slate-900"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="اكتب رسالة لمشاركي الرحلة..."
          maxLength={600}
          className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          aria-label="إرسال"
          className="min-h-[42px] min-w-[42px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white inline-flex items-center justify-center px-3 disabled:opacity-50 cursor-pointer"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
};
