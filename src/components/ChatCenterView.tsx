import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCheck,
  Flag,
  Image as ImageIcon,
  MessageCircle,
  Mic,
  Send,
  ShieldAlert,
  Square,
  Volume2,
} from 'lucide-react';
import {
  blobToBoundedAudioDataUrl,
  compressChatImageFile,
  fetchChatReportsForModeration,
  markConversationMessagesRead,
  reviewChatReport,
  sendChatMessage,
  submitChatReport,
  subscribeConversationMessages,
} from '../services/chatService';
import {
  CHAT_REPORT_STATUS_LABELS,
  type ChatMessageRecord,
  type ChatReportRecord,
  type ChatReportStatus,
  type ConversationRecord,
  type UserProfile,
} from '../types';

interface ChatCenterViewProps {
  user: UserProfile;
  conversations: ConversationRecord[];
  activeConversationId: string | null;
  onSelectConversation: (conversationId: string | null) => void;
  canReviewReports: boolean;
}

export const ChatCenterView: React.FC<ChatCenterViewProps> = ({
  user,
  conversations,
  activeConversationId,
  onSelectConversation,
  canReviewReports,
}) => {
  const [subTab, setSubTab] = useState<'chats' | 'reports'>('chats');
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [textBody, setTextBody] = useState('');
  const [sending, setSending] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordSecondsRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const [reportTargetMsg, setReportTargetMsg] = useState<ChatMessageRecord | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  const [reports, setReports] = useState<ChatReportRecord[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const activeConv = useMemo(
    () =>
      conversations.find((c) => c.id === activeConversationId) ||
      conversations[0] ||
      null,
    [activeConversationId, conversations]
  );

  useEffect(() => {
    if (!activeConversationId && conversations.length > 0 && window.innerWidth >= 1024) {
      onSelectConversation(conversations[0].id);
    }
  }, [activeConversationId, conversations, onSelectConversation]);

  useEffect(() => {
    if (!activeConv) {
      setMessages([]);
      return;
    }
    const unsub = subscribeConversationMessages(activeConv.id, (list) => {
      setMessages(list);
      void markConversationMessagesRead(activeConv, user.uid, list);
    });
    return () => unsub();
  }, [activeConv, user.uid]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    if (subTab === 'reports' && canReviewReports) {
      setLoadingReports(true);
      fetchChatReportsForModeration()
        .then(setReports)
        .catch(() => {})
        .finally(() => setLoadingReports(false));
    }
  }, [canReviewReports, subTab]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !textBody.trim()) return;
    setSending(true);
    setFeedback(null);
    try {
      const msg = textBody;
      setTextBody('');
      await sendChatMessage({
        conversation: activeConv,
        sender: user,
        type: 'text',
        body: msg,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر إرسال الرسالة.',
      });
    } finally {
      setSending(false);
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeConv) return;
    setSending(true);
    setFeedback(null);
    try {
      const compressed = await compressChatImageFile(file);
      await sendChatMessage({
        conversation: activeConv,
        sender: user,
        type: 'image',
        body: textBody.trim(),
        mediaDataUrl: compressed.dataUrl,
        mediaMimeType: compressed.mimeType,
      });
      setTextBody('');
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر إرسال الصورة.',
      });
    } finally {
      setSending(false);
    }
  };

  const stopVoiceRecording = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const startVoiceRecording = async () => {
    if (!activeConv) return;
    setFeedback(null);
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      setFeedback({
        type: 'error',
        text: 'المتصفح لا يدعم تسجيل الرسائل الصوتية مباشرة.',
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
      const recorder = new MediaRecorder(
        stream,
        preferredMime ? { mimeType: preferredMime, audioBitsPerSecond: 16000 } : { audioBitsPerSecond: 16000 }
      );
      recordChunksRef.current = [];
      recordSecondsRef.current = 0;
      setRecordSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const duration = Math.max(1, recordSecondsRef.current);
        const blob = new Blob(recordChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 200 || !activeConv) return;
        setSending(true);
        try {
          const encoded = await blobToBoundedAudioDataUrl(blob);
          await sendChatMessage({
            conversation: activeConv,
            sender: user,
            type: 'audio',
            body: '',
            mediaDataUrl: encoded.dataUrl,
            mediaMimeType: encoded.mimeType,
            audioDurationSec: duration,
          });
        } catch (err) {
          setFeedback({
            type: 'error',
            text: err instanceof Error ? err.message : 'تعذر إرسال التسجيل الصوتي.',
          });
        } finally {
          setSending(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        recordSecondsRef.current += 1;
        setRecordSeconds(recordSecondsRef.current);
        if (recordSecondsRef.current >= 25) {
          stopVoiceRecording();
        }
      }, 1000);
    } catch {
      setFeedback({
        type: 'error',
        text: 'يرجى السماح بالوصول إلى الميكروفون لتسجيل رسالة صوتية.',
      });
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv) return;
    setSubmittingReport(true);
    setFeedback(null);
    try {
      await submitChatReport({
        conversation: activeConv,
        reporter: user,
        message: reportTargetMsg,
        reason: reportReason,
        recentMessages: messages,
      });
      setShowReportModal(false);
      setReportReason('');
      setReportTargetMsg(null);
      setFeedback({
        type: 'success',
        text: 'تم إرسال البلاغ بنجاح للمراجعة الإدارية وفق سياسة الخصوصية.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر إرسال البلاغ.',
      });
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleReviewReport = async (rep: ChatReportRecord, status: ChatReportStatus) => {
    setFeedback(null);
    try {
      await reviewChatReport(user, rep, status, reviewNotes[rep.id] || 'تمت المراجعة');
      setReports((prev) =>
        prev.map((r) => (r.id === rep.id ? { ...r, status, reviewNote: reviewNotes[rep.id] || 'تمت المراجعة' } : r))
      );
      setFeedback({ type: 'success', text: 'تم تحديث حالة البلاغ في سجل المراجعة.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر حفظ مراجعة البلاغ.',
      });
    }
  };

  const counterpartName = (conv: ConversationRecord) =>
    conv.passengerUid === user.uid ? `${conv.driverName} (${conv.driverCode})` : conv.passengerName;

  const unreadForMe = (conv: ConversationRecord) =>
    conv.passengerUid === user.uid ? conv.unreadByPassenger : conv.unreadByDriver;

  return (
    <div className="space-y-4">
      {/* Header & Tabs */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#0B4F4A] dark:text-teal-300 flex items-center justify-center">
            <MessageCircle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              المحادثات الداخلية المباشرة
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              تواصل مباشر ومشفر الخصوصية بين الراكب والسائق (نص، صور، ورسائل صوتية) دون كشف للأطراف الخارجية.
            </p>
          </div>
        </div>

        {canReviewReports && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSubTab('chats')}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold ${
                subTab === 'chats'
                  ? 'bg-[#0B4F4A] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              محادثاتي ({conversations.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('reports')}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
                subTab === 'reports'
                  ? 'bg-rose-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
              بلاغات المحادثات
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline text-xs">
            إغلاق
          </button>
        </div>
      )}

      {subTab === 'chats' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[540px]">
          {/* Conversations List */}
          <div
            className={`lg:col-span-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col ${
              activeConversationId ? 'hidden lg:flex' : 'flex'
            }`}
          >
            <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300">
              قائمة المحادثات ({conversations.length})
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {conversations.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <MessageCircle className="w-9 h-9 mx-auto text-slate-400" />
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
                    لا توجد محادثات مفتوحة بعد
                  </p>
                  <p className="text-xs text-slate-500">
                    اختر سائقاً من الخريطة أو صفحة المشاوير واضغط «بدء محادثة داخلية».
                  </p>
                </div>
              ) : (
                conversations.map((conv) => {
                  const unread = unreadForMe(conv);
                  const selected = activeConv?.id === conv.id;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => onSelectConversation(conv.id)}
                      className={`w-full text-right p-3.5 transition-colors flex items-start justify-between gap-2 ${
                        selected
                          ? 'bg-teal-50 dark:bg-teal-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                          {counterpartName(conv)}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {conv.lastMessagePreview || 'بدأت محادثة جديدة'}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="text-[10px] font-mono text-slate-400">
                          {conv.lastMessageAt
                            ? new Date(conv.lastMessageAt).toLocaleTimeString('ar-YE', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </span>
                        {unread > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#0B4F4A] text-white text-[10px] font-mono font-bold flex items-center justify-center">
                            {unread}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Active Thread */}
          <div
            className={`lg:col-span-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden ${
              !activeConversationId ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {!activeConv ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
                <MessageCircle className="w-12 h-12 text-slate-300 dark:text-slate-700 mb-2" />
                <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
                  اختر محادثة لعرض الرسائل
                </p>
              </div>
            ) : (
              <>
                {/* Thread Top Bar */}
                <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/40">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectConversation(null)}
                      className="lg:hidden min-h-[40px] min-w-[40px] rounded-xl border border-slate-300 dark:border-slate-700 flex items-center justify-center"
                      aria-label="العودة لقائمة المحادثات"
                    >
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                        {counterpartName(activeConv)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        محادثة خاصة بين الراكب والسائق • رمز السائق {activeConv.driverCode}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReportTargetMsg(null);
                      setShowReportModal(true);
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-1.5 shrink-0"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    إبلاغ عن المحادثة
                  </button>
                </div>

                {/* Messages Scroll */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[420px] bg-slate-50/50 dark:bg-slate-950/30">
                  {messages.length === 0 ? (
                    <p className="text-xs text-center text-slate-400 py-10">
                      ابدأ المحادثة بإرسال رسالة نصية أو صوتية أو صورة موقع التجمع.
                    </p>
                  ) : (
                    messages.map((m) => {
                      const isMine = m.senderUid === user.uid;
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${isMine ? 'items-start' : 'items-end'}`}
                        >
                          <div
                            className={`max-w-[85%] sm:max-w-[72%] rounded-2xl px-3.5 py-2.5 space-y-2 border ${
                              isMine
                                ? 'bg-[#0B4F4A] text-white border-[#093e3a]'
                                : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {m.type === 'image' && m.mediaDataUrl && (
                              <img
                                src={m.mediaDataUrl}
                                alt="مرفق المحادثة"
                                className="rounded-xl max-h-60 object-contain bg-black/10"
                              />
                            )}
                            {m.type === 'audio' && m.mediaDataUrl && (
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5 text-[11px] opacity-85">
                                  <Volume2 className="w-3.5 h-3.5" />
                                  <span>رسالة صوتية ({m.audioDurationSec || 1} ثانية)</span>
                                </div>
                                <audio controls src={m.mediaDataUrl} className="w-56 sm:w-64 h-9" />
                              </div>
                            )}
                            {m.body && <p className="text-xs sm:text-sm leading-relaxed">{m.body}</p>}

                            <div className="flex items-center justify-between gap-3 text-[10px] opacity-80 font-mono">
                              <span>
                                {m.createdAt
                                  ? new Date(String(m.createdAt)).toLocaleTimeString('ar-YE', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })
                                  : 'الآن'}
                              </span>
                              <div className="flex items-center gap-2">
                                {!isMine && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReportTargetMsg(m);
                                      setShowReportModal(true);
                                    }}
                                    className="underline hover:text-rose-500"
                                  >
                                    إبلاغ
                                  </button>
                                )}
                                {isMine && (
                                  <span title={m.status === 'read' ? 'تمت القراءة' : 'تم الإرسال'}>
                                    {m.status === 'read' ? (
                                      <CheckCheck className="w-3.5 h-3.5 text-sky-300 inline" />
                                    ) : (
                                      <Check className="w-3.5 h-3.5 inline" />
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Composer Bar */}
                <form
                  onSubmit={handleSendText}
                  className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-white dark:bg-slate-900"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleImagePick}
                  />
                  <button
                    type="button"
                    disabled={sending || isRecording}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="إرسال صورة"
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>

                  <button
                    type="button"
                    disabled={sending}
                    onClick={isRecording ? stopVoiceRecording : () => void startVoiceRecording()}
                    className={`min-h-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-bold transition-colors ${
                      isRecording
                        ? 'bg-rose-600 text-white border-rose-700 animate-pulse'
                        : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title={isRecording ? 'إيقاف وإرسال الصوت' : 'تسجيل رسالة صوتية'}
                  >
                    {isRecording ? (
                      <>
                        <Square className="w-4 h-4 fill-current" />
                        <span className="font-mono">{recordSeconds}ث</span>
                      </>
                    ) : (
                      <Mic className="w-5 h-5" />
                    )}
                  </button>

                  <input
                    type="text"
                    value={textBody}
                    onChange={(e) => setTextBody(e.target.value)}
                    disabled={isRecording}
                    maxLength={2000}
                    placeholder={
                      isRecording ? 'جاري تسجيل الرسالة الصوتية...' : 'اكتب رسالتك هنا...'
                    }
                    className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white"
                  />

                  <button
                    type="submit"
                    disabled={sending || isRecording || !textBody.trim()}
                    className="min-h-[44px] min-w-[48px] px-4 rounded-xl bg-[#0B4F4A] hover:bg-[#093e3a] disabled:opacity-50 text-white flex items-center justify-center"
                    aria-label="إرسال الرسالة"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      ) : (
        /* Moderated Chat Reports Review Tab */
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              مراجعة البلاغات على المحادثات (مقيدة بالخصوصية)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              يظهر هنا فقط المقتطف المبلّغ عنه وسياق الرسائل المرفق وقت البلاغ، ولا يمكن تصفح باقي المحادثات الخاصة.
            </p>
          </div>

          {loadingReports ? (
            <p className="text-xs text-slate-500">جاري تحميل البلاغات...</p>
          ) : reports.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              لا توجد بلاغات محادثات مسجلة حالياً.
            </p>
          ) : (
            <div className="space-y-3">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-rose-700 dark:text-rose-300">
                      مُبلّغ: {rep.reporterName} ← ضد: {rep.reportedName}
                    </span>
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                      الحالة: {CHAT_REPORT_STATUS_LABELS[rep.status]}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    السبب: {rep.reason}
                  </p>
                  {rep.messageExcerpt && (
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800">
                      المحتوى المبلّغ عنه: «{rep.messageExcerpt}»
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <input
                      type="text"
                      value={reviewNotes[rep.id] ?? rep.reviewNote}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [rep.id]: e.target.value }))
                      }
                      placeholder="ملاحظة المراجعة الإدارية..."
                      className="flex-1 min-w-[200px] min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleReviewReport(rep, 'action_taken')}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-700 text-white text-xs font-bold"
                    >
                      تأكيد المخالفة واتخاذ إجراء
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReviewReport(rep, 'dismissed')}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold"
                    >
                      إغلاق البلاغ
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Report Modal */}
      {showReportModal && activeConv && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReport}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-extrabold text-base">
              <Flag className="w-5 h-5" />
              <span>إبلاغ عن إساءة في المحادثة</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              سيتم مشاركة المقتطف المحدد وآخر الرسائل السياقية مع فريق المراجعة المختص فقط لحماية الخصوصية.
            </p>
            {reportTargetMsg && (
              <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-200">
                الرسالة المحددة: {reportTargetMsg.body || `[${reportTargetMsg.type}]`}
              </div>
            )}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                سبب البلاغ
              </label>
              <textarea
                required
                minLength={3}
                maxLength={300}
                rows={3}
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                placeholder="اشرح سبب البلاغ (إساءة لفظية، مخالفة تسعيرة، سلوك غير لائق...)"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowReportModal(false);
                  setReportTargetMsg(null);
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-700 text-white text-xs font-bold"
              >
                {submittingReport ? 'جاري الإرسال...' : 'إرسال البلاغ'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
