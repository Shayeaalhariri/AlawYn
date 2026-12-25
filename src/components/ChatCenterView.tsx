import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  Check,
  CheckCheck,
  Copy,
  Download,
  Flag,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Mic,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  Undo2,
  UserPlus,
  Volume2,
  X,
} from 'lucide-react';
import { useMediaPolicy } from '../contexts/MediaPolicyContext';
import {
  blobToBoundedAudioDataUrl,
  canActorDeleteChatMessage,
  compressChatImageFile,
  deleteChatMessage,
  deleteChatMessageAttachment,
  fetchAllConversationMessages,
  fetchChatReportsForModeration,
  formatFullChatTranscript,
  getMessageAttachments,
  markConversationMessagesRead,
  reviewChatReport,
  sendChatMessage,
  submitChatReport,
  subscribeConversationMessages,
} from '../services/chatService';
import {
  resolveActiveStorageKind,
  triggerProtectedMediaDownload,
  uploadImageToActiveStorage,
} from '../services/mediaStorage';
import { type R2UploadProgressState } from '../services/r2MediaService';
import {
  CHAT_REPORT_STATUS_LABELS,
  MEDIA_DOWNLOAD_DISABLED_MSG_AR,
  MEDIA_UPLOAD_DISABLED_MSG_AR,
  type ChatMessageAttachment,
  type ChatMessageRecord,
  type ChatReportRecord,
  type ChatReportStatus,
  type ConversationRecord,
  type DriverRecord,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
} from '../types';
import { SecureMediaImage } from './SecureMediaImage';

interface ChatCenterViewProps {
  user: UserProfile;
  conversations: ConversationRecord[];
  activeConversationId: string | null;
  onSelectConversation: (conversationId: string | null) => void;
  canReviewReports: boolean;
  drivers?: DriverRecord[];
  onStartConversationWithDriver?: (driver: DriverRecord) => Promise<void>;
}

const QUICK_STARTER_PHRASES = [
  'السلام عليكم، أنا في نقطة التجمع حالياً',
  'كم تبعد عن الموقع تقريباً؟',
  'وصلت إلى نقطة الالتقاء المحددة',
];

function formatChatTime(val: unknown): string {
  if (!val) return '';
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ar-YE', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDayHeading(val: unknown): string {
  if (!val) return 'اليوم';
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return 'اليوم';
  const now = new Date();
  const todayKey = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === todayKey) return 'اليوم';
  if (d.toDateString() === yesterday.toDateString()) return 'أمس';
  return d.toLocaleDateString('ar-YE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function getDateGroupKey(val: unknown): string {
  if (!val) return 'today';
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return 'today';
  return d.toDateString();
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

function getInitials(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'ع';
  const parts = clean.split(/\s+/);
  return parts[0].charAt(0).toUpperCase();
}

export const ChatCenterView: React.FC<ChatCenterViewProps> = ({
  user,
  conversations,
  activeConversationId,
  onSelectConversation,
  canReviewReports,
  drivers = [],
  onStartConversationWithDriver,
}) => {
  const { policy: mediaPolicy } = useMediaPolicy();
  const [downloadingLightbox, setDownloadingLightbox] = useState(false);
  const [subTab, setSubTab] = useState<'chats' | 'reports'>('chats');
  const [searchTerm, setSearchTerm] = useState('');
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [textBody, setTextBody] = useState('');
  const [sending, setSending] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordSecondsRef = useRef(0);
  const cancelRecordingRef = useRef(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<{
    message?: ChatMessageRecord;
    attachmentId?: string;
    legacySrc?: string;
    r2Key?: string;
    storageProvider?: 'firestore' | 'r2' | 'b2';
  } | null>(null);
  const [imageUploadStatus, setImageUploadStatus] = useState<R2UploadProgressState | null>(null);
  const pendingImageFileRef = useRef<File | null>(null);

  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    message: ChatMessageRecord;
    attachment?: ChatMessageAttachment;
  } | null>(null);
  const [deletingNow, setDeletingNow] = useState(false);
  const [copyingFullChat, setCopyingFullChat] = useState(false);
  const [copiedFullChat, setCopiedFullChat] = useState(false);
  const [transcriptModal, setTranscriptModal] = useState<{
    title: string;
    text: string;
    messageCount: number;
  } | null>(null);
  const transcriptTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  interface PendingDeleteTask {
    id: string;
    conversation: ConversationRecord;
    message: ChatMessageRecord;
    mode: 'full' | 'attachment';
    attachmentId?: string;
    labelAr: string;
  }
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTask | null>(null);
  const pendingDeleteRef = useRef<PendingDeleteTask | null>(null);
  const pendingDeleteTimerRef = useRef<number | null>(null);
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const longPressTimerRef = useRef<number | null>(null);

  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [driverSearch, setDriverSearch] = useState('');
  const [startingDriverId, setStartingDriverId] = useState<string | null>(null);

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
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [activeConversationId, conversations]
  );
  const activeConvRef = useRef<ConversationRecord | null>(activeConv);
  activeConvRef.current = activeConv;
  const userRef = useRef<UserProfile>(user);
  userRef.current = user;
  const messagesRef = useRef<ChatMessageRecord[]>(messages);
  messagesRef.current = messages;

  useEffect(() => {
    if (!activeConversationId && conversations.length > 0 && window.innerWidth >= 1024) {
      onSelectConversation(conversations[0].id);
    }
  }, [activeConversationId, conversations, onSelectConversation]);

  const activeConvId = activeConv?.id ?? null;

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    const unsub = subscribeConversationMessages(
      activeConvId,
      (list) => {
        setMessages(list);
        const latestConv = activeConvRef.current;
        if (latestConv && latestConv.id === activeConvId) {
          void markConversationMessagesRead(latestConv, user.uid, list);
        }
      },
      (err) => {
        console.warn('Conversation messages listener notice:', err);
      }
    );
    return () => unsub();
  }, [activeConvId, user.uid]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeConv?.id]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [textBody]);

  useEffect(() => {
    if (subTab === 'reports' && canReviewReports) {
      setLoadingReports(true);
      fetchChatReportsForModeration()
        .then(setReports)
        .catch(() => {})
        .finally(() => setLoadingReports(false));
    }
  }, [canReviewReports, subTab]);

  const stopAudioPlayback = useCallback((messageId: string, attachmentId?: string) => {
    const keysToStop: string[] = [];
    audioElementsRef.current.forEach((_el, key) => {
      if (attachmentId) {
        if (key === `${messageId}:${attachmentId}`) keysToStop.push(key);
      } else if (key === messageId || key.startsWith(`${messageId}:`)) {
        keysToStop.push(key);
      }
    });
    for (const key of keysToStop) {
      const el = audioElementsRef.current.get(key);
      if (el) {
        try {
          el.pause();
          el.currentTime = 0;
          el.removeAttribute('src');
          el.load();
        } catch {
          // Ignore audio teardown errors
        }
        audioElementsRef.current.delete(key);
      }
    }
  }, []);

  const executePendingDelete = useCallback(
    async (task: PendingDeleteTask) => {
      if (pendingDeleteTimerRef.current) {
        window.clearTimeout(pendingDeleteTimerRef.current);
        pendingDeleteTimerRef.current = null;
      }
      pendingDeleteRef.current = null;
      setPendingDelete(null);
      setDeletingNow(true);
      try {
        const remaining = messages.filter((m) => m.id !== task.message.id);
        if (task.mode === 'attachment' && task.attachmentId) {
          await deleteChatMessageAttachment({
            conversation: task.conversation,
            actor: user,
            message: task.message,
            attachmentId: task.attachmentId,
            remainingMessages: messages,
          });
        } else {
          await deleteChatMessage({
            conversation: task.conversation,
            actor: user,
            message: task.message,
            remainingMessages: remaining,
          });
        }
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'تعذر إتمام عملية الحذف.',
        });
      } finally {
        setDeletingNow(false);
      }
    },
    [messages, user]
  );

  const cancelPendingDeleteUndo = useCallback(() => {
    if (pendingDeleteTimerRef.current) {
      window.clearTimeout(pendingDeleteTimerRef.current);
      pendingDeleteTimerRef.current = null;
    }
    pendingDeleteRef.current = null;
    setPendingDelete(null);
    setFeedback({ type: 'success', text: 'تم التراجع عن الحذف واستعادة العنصر.' });
  }, []);

  const scheduleDeleteWithUndo = useCallback(
    (params: { message: ChatMessageRecord; mode: 'full' | 'attachment'; attachment?: ChatMessageAttachment }) => {
      if (!activeConv) return;
      const { message, mode, attachment } = params;
      if (!canActorDeleteChatMessage(user, message)) {
        setFeedback({
          type: 'error',
          text: 'لا تملك صلاحية حذف هذا العنصر. الحذف متاح لصاحب الرسالة أو المشرف العام فقط.',
        });
        return;
      }

      // Immediately flush any previous queued delete so no confirmed delete is lost
      if (pendingDeleteRef.current) {
        void executePendingDelete(pendingDeleteRef.current);
      }

      // Immediately stop active audio playback if target is or contains audio
      if (mode === 'attachment' && attachment) {
        if (attachment.kind === 'audio') {
          stopAudioPlayback(message.id, attachment.id);
        }
      } else if (
        message.type === 'audio' ||
        (Array.isArray(message.attachments) && message.attachments.some((a) => a.kind === 'audio'))
      ) {
        stopAudioPlayback(message.id);
      }

      if (lightboxMedia?.message?.id === message.id) {
        if (mode === 'full' || !attachment || lightboxMedia.attachmentId === attachment.id) {
          setLightboxMedia(null);
        }
      }

      const labelAr =
        mode === 'attachment' && attachment
          ? attachment.kind === 'audio'
            ? 'التسجيل الصوتي'
            : 'الصورة المحددة'
          : message.type === 'audio'
          ? 'الرسالة الصوتية'
          : message.type === 'image'
          ? 'الصورة المرفقة'
          : 'الرسالة النصية';

      const task: PendingDeleteTask = {
        id: `${message.id}_${Date.now()}`,
        conversation: activeConv,
        message,
        mode,
        attachmentId: attachment?.id,
        labelAr,
      };
      pendingDeleteRef.current = task;
      setPendingDelete(task);
      setDeleteConfirm(null);
      setOpenMenuMsgId(null);

      pendingDeleteTimerRef.current = window.setTimeout(() => {
        if (pendingDeleteRef.current?.id === task.id) {
          void executePendingDelete(task);
        }
      }, 5000);
    },
    [activeConv, executePendingDelete, lightboxMedia, stopAudioPlayback, user]
  );

  useEffect(() => {
    if (!openMenuMsgId) return;
    const onDocClick = () => setOpenMenuMsgId(null);
    window.addEventListener('click', onDocClick);
    return () => window.removeEventListener('click', onDocClick);
  }, [openMenuMsgId]);

  useEffect(() => {
    // Flush queued deletion when switching conversations
    if (pendingDeleteRef.current && pendingDeleteRef.current.conversation.id !== activeConvId) {
      void executePendingDelete(pendingDeleteRef.current);
    }
    setOpenMenuMsgId(null);
    setDeleteConfirm(null);
  }, [activeConvId, executePendingDelete]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
      if (pendingDeleteTimerRef.current) window.clearTimeout(pendingDeleteTimerRef.current);
      if (pendingDeleteRef.current) {
        const task = pendingDeleteRef.current;
        pendingDeleteRef.current = null;
        if (task.mode === 'attachment' && task.attachmentId) {
          void deleteChatMessageAttachment({
            conversation: task.conversation,
            actor: userRef.current,
            message: task.message,
            attachmentId: task.attachmentId,
            remainingMessages: messagesRef.current,
          }).catch(() => {});
        } else {
          void deleteChatMessage({
            conversation: task.conversation,
            actor: userRef.current,
            message: task.message,
            remainingMessages: messagesRef.current.filter((m) => m.id !== task.message.id),
          }).catch(() => {});
        }
      }
      audioElementsRef.current.forEach((el) => {
        try {
          el.pause();
          el.removeAttribute('src');
        } catch {
          // Ignore
        }
      });
      audioElementsRef.current.clear();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        cancelRecordingRef.current = true;
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const displayedMessages = useMemo(() => {
    if (!pendingDelete) return messages;
    return messages
      .filter((m) => {
        if (m.id !== pendingDelete.message.id) return true;
        if (pendingDelete.mode === 'full') return false;
        return true;
      })
      .map((m) => {
        if (m.id !== pendingDelete.message.id || pendingDelete.mode !== 'attachment' || !pendingDelete.attachmentId) {
          return m;
        }
        const atts = getMessageAttachments(m);
        const remaining = atts.filter((a) => a.id !== pendingDelete.attachmentId);
        if (Array.isArray(m.attachments) && m.attachments.length > 1) {
          return {
            ...m,
            attachments: remaining,
            type: remaining.some((a) => a.kind === 'image')
              ? ('image' as const)
              : remaining.some((a) => a.kind === 'audio')
              ? ('audio' as const)
              : ('text' as const),
          };
        }
        // Single media with text caption -> preview as text only
        return {
          ...m,
          type: 'text' as const,
          mediaDataUrl: '',
          mediaKey: undefined,
          storageProvider: undefined,
          attachments: undefined,
        };
      });
  }, [messages, pendingDelete]);

  const handleScrollContainer = useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 140);
  }, []);

  const counterpartName = useCallback(
    (conv: ConversationRecord) =>
      conv.passengerUid === user.uid ? conv.driverName : conv.passengerName,
    [user.uid]
  );

  const counterpartMeta = useCallback(
    (conv: ConversationRecord) =>
      conv.passengerUid === user.uid ? `سائق · ${conv.driverCode}` : 'راكب',
    [user.uid]
  );

  const unreadForMe = useCallback(
    (conv: ConversationRecord) =>
      conv.passengerUid === user.uid ? conv.unreadByPassenger : conv.unreadByDriver,
    [user.uid]
  );

  const filteredConversations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conv) => {
      const name = counterpartName(conv).toLowerCase();
      const code = (conv.driverCode || '').toLowerCase();
      const preview = (conv.lastMessagePreview || '').toLowerCase();
      return name.includes(q) || code.includes(q) || preview.includes(q);
    });
  }, [conversations, counterpartName, searchTerm]);

  const availableDriversToStart = useMemo(() => {
    const q = driverSearch.trim().toLowerCase();
    return drivers
      .filter((d) => d.uid !== user.uid && d.approvalStatus === 'approved' && d.isActive)
      .filter((d) => {
        if (!q) return true;
        return (
          d.fullName.toLowerCase().includes(q) ||
          d.driverCode.toLowerCase().includes(q) ||
          d.areaName.toLowerCase().includes(q)
        );
      });
  }, [drivers, driverSearch, user.uid]);

  const sendTextMessageDirect = async (rawText: string) => {
    if (!activeConv || !rawText.trim() || sending) return;
    setSending(true);
    setFeedback(null);
    const trimmed = rawText.trim();
    try {
      setTextBody('');
      await sendChatMessage({
        conversation: activeConv,
        sender: user,
        type: 'text',
        body: trimmed,
      });
    } catch (err) {
      setTextBody(trimmed);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر إرسال الرسالة.',
      });
    } finally {
      setSending(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendTextMessageDirect(textBody);
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sending && !isRecording && textBody.trim()) {
        void sendTextMessageDirect(textBody);
      }
    }
  };

  const uploadAndSendChatImage = async (file: File) => {
    if (!activeConv) return;
    if (!mediaPolicy.allowUpload) {
      setImageUploadStatus({
        phase: 'error',
        progress: 0,
        message: MEDIA_UPLOAD_DISABLED_MSG_AR,
      });
      setFeedback({
        type: 'error',
        text: MEDIA_UPLOAD_DISABLED_MSG_AR,
      });
      return;
    }
    setSending(true);
    setFeedback(null);
    pendingImageFileRef.current = file;
    try {
      const activeKind = await resolveActiveStorageKind();
      if (activeKind !== 'none') {
        const uploaded = await uploadImageToActiveStorage({
          file,
          category: 'chat-image',
          ownerId: activeConv.id,
          uploadContext: 'chat_image',
          onStatus: setImageUploadStatus,
        });
        await sendChatMessage({
          conversation: activeConv,
          sender: user,
          type: 'image',
          body: textBody.trim(),
          mediaDataUrl: '',
          mediaKey: uploaded.key,
          storageProvider: uploaded.storageProvider,
          mediaMimeType: uploaded.mimeType,
        });
        pendingImageFileRef.current = null;
        setImageUploadStatus(null);
        setTextBody('');
      } else {
        setImageUploadStatus({
          phase: 'compressing',
          progress: 40,
          message: 'جارٍ ضغط الصورة للإرسال…',
        });
        const compressed = await compressChatImageFile(file);
        await sendChatMessage({
          conversation: activeConv,
          sender: user,
          type: 'image',
          body: textBody.trim(),
          mediaDataUrl: compressed.dataUrl,
          mediaMimeType: compressed.mimeType,
        });
        pendingImageFileRef.current = null;
        setImageUploadStatus(null);
        setTextBody('');
        setFeedback({
          type: 'success',
          text: 'تم إرسال الصورة عبر التخزين الاحتياطي الحالي لعدم تفعيل Backblaze B2 أو Cloudflare R2 بعد.',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إرسال الصورة.';
      setImageUploadStatus({
        phase: 'error',
        progress: 0,
        message: msg,
      });
      setFeedback({
        type: 'error',
        text: msg,
      });
    } finally {
      setSending(false);
    }
  };

  const uploadAndSendMultipleChatImages = async (files: File[]) => {
    if (!activeConv || files.length === 0) return;
    if (!mediaPolicy.allowUpload) {
      setImageUploadStatus({
        phase: 'error',
        progress: 0,
        message: MEDIA_UPLOAD_DISABLED_MSG_AR,
      });
      setFeedback({ type: 'error', text: MEDIA_UPLOAD_DISABLED_MSG_AR });
      return;
    }
    const batch = files.slice(0, 6);
    setSending(true);
    setFeedback(null);
    try {
      const activeKind = await resolveActiveStorageKind();
      const uploadedAttachments: ChatMessageAttachment[] = [];
      for (let i = 0; i < batch.length; i += 1) {
        const f = batch[i];
        setImageUploadStatus({
          phase: 'uploading',
          progress: Math.round(((i + 0.5) / batch.length) * 100),
          message: `جارٍ رفع الصورة ${i + 1} من ${batch.length}…`,
        });
        if (activeKind !== 'none') {
          const uploaded = await uploadImageToActiveStorage({
            file: f,
            category: 'chat-image',
            ownerId: activeConv.id,
            uploadContext: 'chat_image',
          });
          uploadedAttachments.push({
            id: `img_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 5)}`,
            kind: 'image',
            mediaDataUrl: '',
            mediaKey: uploaded.key,
            storageProvider: uploaded.storageProvider,
            mediaMimeType: uploaded.mimeType,
          });
        } else {
          const compressed = await compressChatImageFile(f);
          if (compressed.dataUrl.length > 195_000) {
            throw new Error(`الصورة رقم ${i + 1} كبيرة جداً للرفع المتعدد بدون تخزين سحابي.`);
          }
          uploadedAttachments.push({
            id: `img_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 5)}`,
            kind: 'image',
            mediaDataUrl: compressed.dataUrl,
            mediaMimeType: compressed.mimeType,
          });
        }
      }
      await sendChatMessage({
        conversation: activeConv,
        sender: user,
        type: 'image',
        body: textBody.trim(),
        mediaDataUrl: '',
        mediaMimeType: uploadedAttachments[0]?.mediaMimeType || 'image/webp',
        attachments: uploadedAttachments,
      });
      setImageUploadStatus(null);
      setTextBody('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إرسال الصور.';
      setImageUploadStatus({ phase: 'error', progress: 0, message: msg });
      setFeedback({ type: 'error', text: msg });
    } finally {
      setSending(false);
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length === 0 || !activeConv) return;
    if (fileList.length === 1) {
      await uploadAndSendChatImage(fileList[0]);
      return;
    }
    await uploadAndSendMultipleChatImages(fileList);
  };

  const stopVoiceRecording = (cancel = false) => {
    cancelRecordingRef.current = cancel;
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
    cancelRecordingRef.current = false;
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
        preferredMime
          ? { mimeType: preferredMime, audioBitsPerSecond: 16000 }
          : { audioBitsPerSecond: 16000 }
      );
      recordChunksRef.current = [];
      recordSecondsRef.current = 0;
      setRecordSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (cancelRecordingRef.current) {
          cancelRecordingRef.current = false;
          recordChunksRef.current = [];
          return;
        }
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
          stopVoiceRecording(false);
        }
      }, 1000);
    } catch {
      setFeedback({
        type: 'error',
        text: 'يرجى السماح بالوصول إلى الميكروفون لتسجيل رسالة صوتية.',
      });
    }
  };

  const handleStartWithDriver = async (driver: DriverRecord) => {
    if (!onStartConversationWithDriver) return;
    setStartingDriverId(driver.id);
    setFeedback(null);
    try {
      await onStartConversationWithDriver(driver);
      setShowNewChatModal(false);
      setDriverSearch('');
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر فتح المحادثة مع السائق.',
      });
    } finally {
      setStartingDriverId(null);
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
        prev.map((r) =>
          r.id === rep.id ? { ...r, status, reviewNote: reviewNotes[rep.id] || 'تمت المراجعة' } : r
        )
      );
      setFeedback({ type: 'success', text: 'تم تحديث حالة البلاغ في سجل المراجعة.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر حفظ مراجعة البلاغ.',
      });
    }
  };

  const totalUnread = useMemo(
    () => conversations.reduce((acc, c) => acc + unreadForMe(c), 0),
    [conversations, unreadForMe]
  );

  return (
    <div
      className={`flex flex-col gap-3 ${
        subTab === 'chats'
          ? 'h-[calc(100dvh-10.75rem)] sm:h-[calc(100dvh-12rem)] lg:h-[calc(100dvh-8.25rem)] min-h-[440px] max-h-[860px]'
          : ''
      }`}
    >
      {/* Compact Workspace Toolbar */}
      <div className="shrink-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#0B4F4A] dark:text-teal-300 flex items-center justify-center shrink-0">
            <MessageCircle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
              المحادثات الداخلية المباشرة
            </h2>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="font-mono-tabular">{conversations.length} محادثة</span>
              {totalUnread > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-teal-700 dark:text-teal-300 font-semibold font-mono-tabular">
                    {totalUnread} غير مقروءة
                  </span>
                </>
              )}
              <span className="hidden sm:inline" aria-hidden="true">
                ·
              </span>
              <span className="hidden sm:inline truncate">تواصل مباشر بين الراكب والسائق</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onStartConversationWithDriver && availableDriversToStart.length > 0 && (
            <button
              type="button"
              onClick={() => setShowNewChatModal(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#0B4F4A] hover:bg-[#093e3a] text-white text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>محادثة جديدة</span>
            </button>
          )}

          {canReviewReports && (
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setSubTab('chats')}
                className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  subTab === 'chats'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                المحادثات
              </button>
              <button
                type="button"
                onClick={() => setSubTab('reports')}
                className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  subTab === 'reports'
                    ? 'bg-rose-700 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>البلاغات</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`shrink-0 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-bold underline shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {subTab === 'chats' ? (
        /* Unified Viewport-Fitted Split Chat Workspace */
        <div className="flex-1 min-h-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Conversations Sidebar */}
          <aside
            className={`lg:col-span-4 min-h-0 flex flex-col lg:border-l border-slate-200 dark:border-slate-800 ${
              activeConversationId ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {/* Sidebar Search */}
            <div className="shrink-0 p-3 border-b border-slate-100 dark:border-slate-800 space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="بحث بالاسم أو رمز السائق..."
                  className="w-full min-h-[40px] pr-9 pl-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>

            {/* Conversations List */}
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {filteredConversations.length === 0 ? (
                <div className="p-6 text-center space-y-3 flex flex-col items-center justify-center h-full">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                    <MessageCircle className="w-6 h-6" />
                  </div>
                  <div className="space-y-1 max-w-xs">
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                      {searchTerm.trim()
                        ? 'لا توجد نتائج مطابقة للبحث'
                        : 'لا توجد محادثات مفتوحة بعد'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {searchTerm.trim()
                        ? 'جرّب البحث باسم مختلف أو امسح مربع البحث.'
                        : 'ابدأ محادثة مباشرة مع أي سائق معتمد لتنسيق نقطة التجمع والأجرة.'}
                    </p>
                  </div>
                  {!searchTerm.trim() &&
                    onStartConversationWithDriver &&
                    availableDriversToStart.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowNewChatModal(true)}
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0B4F4A] hover:bg-[#093e3a] text-white text-xs font-bold flex items-center gap-2 transition-colors"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>بدء محادثة مع سائق</span>
                      </button>
                    )}
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const unread = unreadForMe(conv);
                  const selected = activeConv?.id === conv.id;
                  const name = counterpartName(conv);
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => onSelectConversation(conv.id)}
                      className={`w-full min-h-[72px] text-right px-3.5 py-3 transition-colors flex items-center gap-3 ${
                        selected
                          ? 'bg-teal-50/90 dark:bg-teal-950/45'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div
                        className={`w-11 h-11 rounded-full flex items-center justify-center font-extrabold text-sm shrink-0 ${
                          selected
                            ? 'bg-[#0B4F4A] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {getInitials(name)}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                            {name}
                          </p>
                          <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                            {formatChatTime(conv.lastMessageAt)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {conv.lastMessagePreview || 'بدأت محادثة جديدة'}
                          </p>
                          {unread > 0 && (
                            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#0B4F4A] text-white text-[10px] font-mono-tabular font-extrabold flex items-center justify-center shrink-0">
                              {unread > 99 ? '99+' : unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Active Conversation Thread */}
          <section
            className={`lg:col-span-8 min-h-0 flex flex-col bg-slate-50/50 dark:bg-slate-950/30 ${
              !activeConversationId ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {!activeConv ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                <div className="w-16 h-16 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-teal-800 dark:text-teal-300">
                  <MessageCircle className="w-8 h-8" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <p className="text-base font-extrabold text-slate-800 dark:text-slate-200">
                    اختر محادثة لعرض الرسائل
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    تظهر هنا رسائلك النصية والصوتية وصور مواقع التجمع مع السائقين والركاب.
                  </p>
                </div>
                {onStartConversationWithDriver && availableDriversToStart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowNewChatModal(true)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0B4F4A] hover:bg-[#093e3a] text-white text-xs font-bold flex items-center gap-2 transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>محادثة جديدة مع سائق</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Thread Header */}
                <div className="shrink-0 px-3.5 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectConversation(null)}
                      className="lg:hidden min-h-[42px] min-w-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                      aria-label="العودة لقائمة المحادثات"
                    >
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <div className="w-10 h-10 rounded-full bg-teal-50 dark:bg-teal-950/70 text-[#0B4F4A] dark:text-teal-300 font-extrabold text-sm flex items-center justify-center shrink-0">
                      {getInitials(counterpartName(activeConv))}
                    </div>

                    <div className="min-w-0">
                      <p className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
                        {counterpartName(activeConv)}
                      </p>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        <span className="font-mono-tabular">{counterpartMeta(activeConv)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">محادثة خاصة محمية</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={copyingFullChat}
                      onClick={async () => {
                        if (!activeConv) return;
                        setCopyingFullChat(true);
                        setFeedback(null);
                        try {
                          const allMsgs = await fetchAllConversationMessages(activeConv.id, displayedMessages);
                          const transcript = formatFullChatTranscript(activeConv, allMsgs);

                          let copied = false;
                          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                            try {
                              await navigator.clipboard.writeText(transcript);
                              copied = true;
                            } catch {
                              copied = false;
                            }
                          }
                          if (!copied) {
                            try {
                              const ta = document.createElement('textarea');
                              ta.value = transcript;
                              ta.setAttribute('readonly', '');
                              ta.style.position = 'fixed';
                              ta.style.opacity = '0';
                              document.body.appendChild(ta);
                              ta.select();
                              copied = document.execCommand('copy');
                              document.body.removeChild(ta);
                            } catch {
                              copied = false;
                            }
                          }

                          if (copied) {
                            setCopiedFullChat(true);
                            window.setTimeout(() => setCopiedFullChat(false), 2500);
                            setFeedback({
                              type: 'success',
                              text: `تم نسخ المحادثة كاملة بدون نقص (${allMsgs.length} رسالة — ${transcript.length.toLocaleString('ar-YE')} حرف).`,
                            });
                          } else {
                            setTranscriptModal({
                              title: `نسخة المحادثة الكاملة — ${counterpartName(activeConv)}`,
                              text: transcript,
                              messageCount: allMsgs.length,
                            });
                          }
                        } catch (err) {
                          setFeedback({
                            type: 'error',
                            text: err instanceof Error ? err.message : 'تعذر نسخ المحادثة كاملة.',
                          });
                        } finally {
                          setCopyingFullChat(false);
                        }
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-teal-200 dark:border-teal-800 text-[#0B4F4A] dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-xs font-bold flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors disabled:opacity-60"
                      title="نسخ المحادثة كاملة بدون نقص حرف واحد"
                    >
                      {copyingFullChat ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : copiedFullChat ? (
                        <Check className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="hidden sm:inline">
                        {copiedFullChat ? 'تم النسخ' : 'نسخ الدردشة كاملة'}
                      </span>
                      <span className="sm:hidden">{copiedFullChat ? 'نُسخت' : 'نسخ'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setReportTargetMsg(null);
                        setShowReportModal(true);
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900/80 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
                    >
                      <Flag className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">إبلاغ عن المحادثة</span>
                      <span className="sm:hidden">إبلاغ</span>
                    </button>
                  </div>
                </div>

                {/* Messages Scroll Viewport */}
                <div className="relative flex-1 min-h-0 flex flex-col">
                  <div
                    ref={messagesScrollRef}
                    onScroll={handleScrollContainer}
                    className="flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-2.5"
                  >
                    {displayedMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4 space-y-4">
                        <div className="space-y-1 max-w-sm">
                          <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
                            {messages.length > 0
                              ? 'لا توجد رسائل معروضة في هذه المحادثة حالياً'
                              : `بداية محادثة جديدة مع ${counterpartName(activeConv)}`}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            أرسل رسالة نصية أو صورة لموقع التجمع أو تسجيلاً صوتياً سريعاً.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2 max-w-md">
                          {QUICK_STARTER_PHRASES.map((phrase) => (
                            <button
                              key={phrase}
                              type="button"
                              disabled={sending}
                              onClick={() => void sendTextMessageDirect(phrase)}
                              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-700 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                            >
                              {phrase}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      displayedMessages.map((m, idx) => {
                        const isMine = m.senderUid === user.uid;
                        const canDelete = canActorDeleteChatMessage(user, m);
                        const atts = getMessageAttachments(m);
                        const imageAtts = atts.filter((a) => a.kind === 'image');
                        const audioAtts = atts.filter((a) => a.kind === 'audio');
                        const hasTextBody = Boolean((m.body || '').trim());
                        const isMultiPart = atts.length > 1 || (atts.length === 1 && hasTextBody);
                        const prev = idx > 0 ? displayedMessages[idx - 1] : null;
                        const showDayHeading =
                          !prev || getDateGroupKey(prev.createdAt) !== getDateGroupKey(m.createdAt);

                        return (
                          <React.Fragment key={m.id}>
                            {showDayHeading && (
                              <div className="py-2 flex items-center justify-center">
                                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                  {formatDayHeading(m.createdAt)}
                                </span>
                              </div>
                            )}

                            <div className={`group flex flex-col ${isMine ? 'items-start' : 'items-end'}`}>
                              <div
                                onTouchStart={() => {
                                  if (!canDelete) return;
                                  if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
                                  longPressTimerRef.current = window.setTimeout(() => {
                                    setOpenMenuMsgId(m.id);
                                  }, 550);
                                }}
                                onTouchEnd={() => {
                                  if (longPressTimerRef.current) {
                                    window.clearTimeout(longPressTimerRef.current);
                                    longPressTimerRef.current = null;
                                  }
                                }}
                                onTouchMove={() => {
                                  if (longPressTimerRef.current) {
                                    window.clearTimeout(longPressTimerRef.current);
                                    longPressTimerRef.current = null;
                                  }
                                }}
                                className={`relative max-w-[86%] sm:max-w-[74%] lg:max-w-[66%] rounded-2xl px-3.5 py-2.5 space-y-1.5 border ${
                                  isMine
                                    ? 'bg-[#0B4F4A] text-white border-[#093e3a] rounded-tr-sm'
                                    : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-800 rounded-tl-sm'
                                }`}
                              >
                                {/* Images (single or multi-image grid) */}
                                {imageAtts.length > 0 && (
                                  <div
                                    className={
                                      imageAtts.length > 1
                                        ? 'grid grid-cols-2 gap-1.5'
                                        : 'block'
                                    }
                                  >
                                    {imageAtts.map((imgAtt) => (
                                      <div key={imgAtt.id} className="relative overflow-hidden rounded-xl group/att">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setLightboxMedia({
                                              message: m,
                                              attachmentId: imgAtt.id,
                                              legacySrc: imgAtt.mediaDataUrl,
                                              r2Key: imgAtt.mediaKey,
                                              storageProvider: imgAtt.storageProvider,
                                            })
                                          }
                                          className="block w-full overflow-hidden rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                                          title="عرض الصورة بالحجم الكامل"
                                        >
                                          <SecureMediaImage
                                            legacySrc={imgAtt.mediaDataUrl}
                                            r2Key={imgAtt.mediaKey}
                                            storageProvider={imgAtt.storageProvider}
                                            alt="مرفق المحادثة"
                                            className={
                                              imageAtts.length > 1
                                                ? 'h-32 sm:h-36 w-full object-cover rounded-xl bg-black/10'
                                                : 'max-h-64 min-h-[120px] w-full object-cover rounded-xl bg-black/10'
                                            }
                                          />
                                        </button>
                                        {canDelete && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setDeleteConfirm({ message: m, attachment: imgAtt });
                                            }}
                                            aria-label="حذف هذه الصورة"
                                            title="حذف هذه الصورة"
                                            className="absolute top-1.5 left-1.5 min-h-[30px] min-w-[30px] rounded-full bg-black/65 hover:bg-rose-700 text-white flex items-center justify-center transition-colors shadow-sm"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {/* Voice notes */}
                                {audioAtts.map((audAtt) => {
                                  const audioMapKey = `${m.id}:${audAtt.id}`;
                                  return (
                                    <div key={audAtt.id} className="space-y-1.5 min-w-[195px] max-w-[265px]">
                                      <div className="flex items-center justify-between gap-2 text-[11px] opacity-90">
                                        <span className="flex items-center gap-1.5">
                                          <Volume2 className="w-3.5 h-3.5 shrink-0" />
                                          <span>رسالة صوتية</span>
                                        </span>
                                        <div className="flex items-center gap-2">
                                          <span className="font-mono-tabular">
                                            {formatDuration(audAtt.audioDurationSec || 1)}
                                          </span>
                                          {canDelete && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setDeleteConfirm({ message: m, attachment: audAtt })
                                              }
                                              aria-label="حذف التسجيل الصوتي"
                                              title="حذف التسجيل الصوتي"
                                              className={`p-1 rounded-lg transition-colors ${
                                                isMine
                                                  ? 'hover:bg-rose-600/80 text-white/90'
                                                  : 'hover:bg-rose-100 dark:hover:bg-rose-950/60 text-rose-600'
                                              }`}
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <audio
                                        ref={(el) => {
                                          if (el) {
                                            audioElementsRef.current.set(audioMapKey, el);
                                          } else {
                                            audioElementsRef.current.delete(audioMapKey);
                                          }
                                        }}
                                        controls
                                        src={audAtt.mediaDataUrl}
                                        className="w-full h-9"
                                      />
                                    </div>
                                  );
                                })}

                                {m.body && (
                                  <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words">
                                    {m.body}
                                  </p>
                                )}

                                <div className="flex items-center justify-between gap-3 pt-0.5 text-[10px] opacity-85 font-mono-tabular">
                                  <span>{formatChatTime(m.createdAt) || 'الآن'}</span>
                                  <div className="flex items-center gap-2">
                                    {!isMine && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setReportTargetMsg(m);
                                          setShowReportModal(true);
                                        }}
                                        className="font-sans underline hover:text-rose-500"
                                      >
                                        إبلاغ
                                      </button>
                                    )}
                                    {canDelete && (
                                      <div className="relative">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenMenuMsgId((prevId) => (prevId === m.id ? null : m.id));
                                          }}
                                          aria-label="خيارات الرسالة"
                                          title="خيارات الرسالة"
                                          className={`p-1 rounded-lg transition-colors font-sans ${
                                            isMine
                                              ? 'hover:bg-white/15 text-white/90'
                                              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
                                          }`}
                                        >
                                          <MoreVertical className="w-3.5 h-3.5" />
                                        </button>

                                        {openMenuMsgId === m.id && (
                                          <div
                                            onClick={(e) => e.stopPropagation()}
                                            className={`absolute bottom-full mb-1 z-30 min-w-[178px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-lg p-1 font-sans text-xs ${
                                              isMine ? 'left-0' : 'right-0'
                                            }`}
                                          >
                                            {isMultiPart && atts.length === 1 && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setOpenMenuMsgId(null);
                                                  setDeleteConfirm({ message: m, attachment: atts[0] });
                                                }}
                                                className="w-full text-right px-3 py-2 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-semibold flex items-center gap-2"
                                              >
                                                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                                <span>
                                                  {atts[0].kind === 'audio'
                                                    ? 'حذف التسجيل فقط'
                                                    : 'حذف الصورة فقط'}
                                                </span>
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenMenuMsgId(null);
                                                setDeleteConfirm({ message: m });
                                              }}
                                              className="w-full text-right px-3 py-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-bold flex items-center gap-2"
                                            >
                                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                              <span>حذف الرسالة بالكامل</span>
                                            </button>
                                          </div>
                                        )}
                                      </div>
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
                          </React.Fragment>
                        );
                      })
                    )}
                    <div ref={messagesEndRef} />
                  </div>

                  {showScrollBottom && (
                    <button
                      type="button"
                      onClick={() =>
                        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
                      }
                      aria-label="الانتقال لأحدث الرسائل"
                      className="absolute bottom-3 left-4 w-10 h-10 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-md flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Image Upload Progress / Retry Strip */}
                {imageUploadStatus && imageUploadStatus.phase !== 'idle' && imageUploadStatus.phase !== 'done' && (
                  <div
                    className={`shrink-0 px-3.5 py-2 border-t text-xs flex items-center justify-between gap-3 ${
                      imageUploadStatus.phase === 'error'
                        ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
                        : 'bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-900 text-teal-900 dark:text-teal-200'
                    }`}
                  >
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        {imageUploadStatus.phase !== 'error' && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        )}
                        <span className="font-bold truncate">{imageUploadStatus.message}</span>
                      </div>
                      {imageUploadStatus.phase !== 'error' && (
                        <div className="h-1.5 w-full rounded-full bg-teal-200/70 dark:bg-teal-900 overflow-hidden">
                          <div
                            className="h-full bg-[#0B4F4A] dark:bg-teal-400 transition-all duration-200"
                            style={{ width: `${Math.max(8, imageUploadStatus.progress)}%` }}
                          />
                        </div>
                      )}
                    </div>
                    {imageUploadStatus.phase === 'error' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {pendingImageFileRef.current && (
                          <button
                            type="button"
                            disabled={sending}
                            onClick={() => {
                              if (pendingImageFileRef.current) {
                                void uploadAndSendChatImage(pendingImageFileRef.current);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>إعادة المحاولة</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setImageUploadStatus(null);
                            pendingImageFileRef.current = null;
                          }}
                          className="p-1 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/50"
                          aria-label="إغلاق"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Pending Delete Undo Banner (5-second window) */}
                {pendingDelete && (
                  <div className="shrink-0 px-3.5 py-2.5 border-t border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/50 text-amber-950 dark:text-amber-100 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Trash2 className="w-4 h-4 text-rose-600 shrink-0" />
                      <span className="font-bold truncate">
                        تم حذف {pendingDelete.labelAr} — سيتم الإزالة النهائية خلال ثوانٍ
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={cancelPendingDeleteUndo}
                        className="min-h-[34px] px-3 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 font-extrabold inline-flex items-center gap-1 hover:bg-amber-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>تراجع</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingNow}
                        onClick={() => void executePendingDelete(pendingDelete)}
                        className="min-h-[34px] px-2.5 rounded-lg text-rose-700 dark:text-rose-300 font-bold hover:underline"
                      >
                        حذف الآن
                      </button>
                    </div>
                  </div>
                )}

                {/* Responsive Composer Bar */}
                <form
                  onSubmit={handleSendText}
                  className="shrink-0 p-2.5 sm:p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-end gap-2"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={handleImagePick}
                  />

                  <button
                    type="button"
                    disabled={sending || isRecording || !mediaPolicy.allowUpload}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed shrink-0 transition-colors"
                    title={mediaPolicy.allowUpload ? 'إرسال صورة' : MEDIA_UPLOAD_DISABLED_MSG_AR}
                    aria-label={mediaPolicy.allowUpload ? 'إرسال صورة' : MEDIA_UPLOAD_DISABLED_MSG_AR}
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>

                  {isRecording ? (
                    <div className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-600 shrink-0" />
                        <span className="text-xs font-bold text-rose-800 dark:text-rose-200 truncate">
                          جاري التسجيل الصوتي
                        </span>
                        <span className="font-mono-tabular text-xs font-extrabold text-rose-700 dark:text-rose-300 shrink-0">
                          {formatDuration(recordSeconds)} / 0:25
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => stopVoiceRecording(true)}
                          className="min-h-[36px] px-2.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800"
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          onClick={() => stopVoiceRecording(false)}
                          className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>إرسال</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void startVoiceRecording()}
                        className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 shrink-0 transition-colors"
                        title="تسجيل رسالة صوتية"
                        aria-label="تسجيل رسالة صوتية"
                      >
                        <Mic className="w-5 h-5" />
                      </button>

                      <textarea
                        ref={textareaRef}
                        rows={1}
                        value={textBody}
                        onChange={(e) => setTextBody(e.target.value)}
                        onKeyDown={handleTextareaKeyDown}
                        maxLength={2000}
                        placeholder="اكتب رسالتك هنا..."
                        className="flex-1 min-w-0 min-h-[44px] max-h-28 py-2.5 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-base sm:text-sm text-slate-900 dark:text-white resize-none focus:outline-none focus:border-teal-700 leading-snug"
                      />

                      <button
                        type="submit"
                        disabled={sending || !textBody.trim()}
                        className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[#0B4F4A] hover:bg-[#093e3a] disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors"
                        aria-label="إرسال الرسالة"
                      >
                        {sending ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                      </button>
                    </>
                  )}
                </form>
              </>
            )}
          </section>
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
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-rose-700 dark:text-rose-300">
                      مُبلّغ: {rep.reporterName} ← ضد: {rep.reportedName}
                    </span>
                    <span className="font-bold text-slate-600 dark:text-slate-300">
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
                      className="flex-1 min-w-[200px] min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void handleReviewReport(rep, 'action_taken')}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-700 text-white text-xs font-bold whitespace-nowrap"
                    >
                      تأكيد المخالفة واتخاذ إجراء
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReviewReport(rep, 'dismissed')}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold whitespace-nowrap"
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

      {/* New Driver Conversation Picker Modal */}
      {showNewChatModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden flex flex-col max-h-[80dvh]">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-[#0B4F4A] dark:text-teal-300" />
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  بدء محادثة مباشرة مع سائق
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNewChatModal(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-100 dark:border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={driverSearch}
                  onChange={(e) => setDriverSearch(e.target.value)}
                  placeholder="ابحث باسم السائق أو الرمز أو المنطقة..."
                  className="w-full min-h-[40px] pr-9 pl-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {availableDriversToStart.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  لا يوجد سائقون متاحون مطابقون للبحث.
                </p>
              ) : (
                availableDriversToStart.map((drv) => (
                  <button
                    key={drv.id}
                    type="button"
                    disabled={startingDriverId === drv.id}
                    onClick={() => void handleStartWithDriver(drv)}
                    className="w-full p-3.5 text-right hover:bg-slate-50 dark:hover:bg-slate-800/50 flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#0B4F4A] dark:text-teal-300 font-extrabold text-sm flex items-center justify-center shrink-0">
                        {getInitials(drv.fullName)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {drv.fullName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          <span className="font-mono-tabular">{drv.driverCode}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{VEHICLE_TYPE_LABELS[drv.vehicleType]}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{drv.areaName}</span>
                        </p>
                      </div>
                    </div>
                    {startingDriverId === drv.id ? (
                      <Loader2 className="w-4 h-4 animate-spin text-teal-700 shrink-0" />
                    ) : (
                      <span className="text-xs font-bold text-[#0B4F4A] dark:text-teal-300 shrink-0">
                        مراسلة
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxMedia && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxMedia(null)}
        >
          <div className="absolute top-4 left-4 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            {mediaPolicy.allowDownload ? (
              <button
                type="button"
                disabled={downloadingLightbox}
                onClick={async () => {
                  setDownloadingLightbox(true);
                  try {
                    await triggerProtectedMediaDownload({
                      r2Key: lightboxMedia.r2Key,
                      legacySrc: lightboxMedia.legacySrc,
                      storageProvider: lightboxMedia.storageProvider,
                      filename: 'ala-wayn-chat-image.webp',
                    });
                  } catch (err) {
                    setFeedback({
                      type: 'error',
                      text: err instanceof Error ? err.message : MEDIA_DOWNLOAD_DISABLED_MSG_AR,
                    });
                  } finally {
                    setDownloadingLightbox(false);
                  }
                }}
                className="min-h-[44px] px-4 rounded-full bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-60"
              >
                {downloadingLightbox ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>تنزيل الصورة</span>
              </button>
            ) : (
              <span className="min-h-[44px] px-3.5 rounded-full bg-black/60 border border-white/20 text-amber-200 text-xs font-semibold inline-flex items-center">
                {MEDIA_DOWNLOAD_DISABLED_MSG_AR}
              </span>
            )}
            {lightboxMedia.message &&
              canActorDeleteChatMessage(user, lightboxMedia.message) && (
                <button
                  type="button"
                  onClick={() => {
                    const msg = lightboxMedia.message!;
                    const att = lightboxMedia.attachmentId
                      ? getMessageAttachments(msg).find((a) => a.id === lightboxMedia.attachmentId)
                      : undefined;
                    setLightboxMedia(null);
                    setDeleteConfirm({ message: msg, attachment: att });
                  }}
                  className="min-h-[44px] px-4 rounded-full bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>حذف الصورة</span>
                </button>
              )}
            <button
              type="button"
              onClick={() => setLightboxMedia(null)}
              className="min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
              aria-label="إغلاق معاينة الصورة"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div onClick={(e) => e.stopPropagation()} className="max-w-full max-h-[85dvh] flex items-center justify-center">
            <SecureMediaImage
              legacySrc={lightboxMedia.legacySrc}
              r2Key={lightboxMedia.r2Key}
              storageProvider={lightboxMedia.storageProvider}
              alt="معاينة الصورة المرفقة"
              className="max-w-full max-h-[85dvh] rounded-2xl object-contain"
            />
          </div>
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
      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setDeleteConfirm(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            {(() => {
              const targetMsg = deleteConfirm.message;
              const targetAtt = deleteConfirm.attachment;
              const allAtts = getMessageAttachments(targetMsg);
              const hasText = Boolean((targetMsg.body || '').trim());
              const hasMultiParts = allAtts.length > 1 || (allAtts.length === 1 && hasText);
              const targetTypeLabel = targetAtt
                ? targetAtt.kind === 'audio'
                  ? 'التسجيل الصوتي'
                  : 'الصورة المحددة'
                : targetMsg.type === 'audio'
                ? 'الرسالة الصوتية'
                : targetMsg.type === 'image'
                ? allAtts.length > 1
                  ? `الرسالة (${allAtts.length} صور)`
                  : 'الصورة المرفقة'
                : 'الرسالة النصية';

              return (
                <>
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0">
                      <Trash2 className="w-5 h-5" />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                        تأكيد حذف {targetTypeLabel}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {targetAtt && hasMultiParts
                          ? 'تحتوي هذه الرسالة على أكثر من عنصر. يمكنك حذف هذا المرفق فقط مع إبقاء بقية الرسالة، أو حذف الرسالة بالكامل مع جميع مرفقاتها.'
                          : 'سيتم حذف العنصر من المحادثة ومن التخزين السحابي نهائياً بعد مهلة تراجع قصيرة (5 ثوانٍ).'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 pt-1">
                    {targetAtt && hasMultiParts && (
                      <button
                        type="button"
                        onClick={() =>
                          scheduleDeleteWithUndo({
                            message: targetMsg,
                            mode: 'attachment',
                            attachment: targetAtt,
                          })
                        }
                        className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold transition-colors"
                      >
                        {targetAtt.kind === 'audio'
                          ? 'حذف التسجيل الصوتي فقط (إبقاء باقي الرسالة)'
                          : 'حذف هذه الصورة فقط (إبقاء باقي الرسالة)'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        scheduleDeleteWithUndo({
                          message: targetMsg,
                          mode: 'full',
                        })
                      }
                      className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-extrabold transition-colors"
                    >
                      {hasMultiParts ? 'حذف الرسالة بالكامل بكل مرفقاتها' : 'تأكيد الحذف'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleteConfirm(null)}
                      className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      إلغاء
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
      {/* Full Transcript Copy / Download Fallback Modal */}
      {transcriptModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setTranscriptModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[85dvh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col gap-3 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                  {transcriptModal.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {transcriptModal.messageCount} رسالة · {transcriptModal.text.length.toLocaleString('ar-YE')} حرف
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTranscriptModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              ref={transcriptTextareaRef}
              readOnly
              value={transcriptModal.text}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full flex-1 min-h-[260px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs leading-relaxed text-slate-900 dark:text-slate-100 font-sans whitespace-pre-wrap"
            />

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  transcriptTextareaRef.current?.focus();
                  transcriptTextareaRef.current?.select();
                  try {
                    document.execCommand('copy');
                  } catch {
                    // User can manually press Ctrl+C / Copy
                  }
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[#0B4F4A] hover:bg-[#093e3a] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Copy className="w-4 h-4" />
                <span>تحديد ونسخ الكل</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([transcriptModal.text], { type: 'text/plain;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `ala-wayn-chat-${Date.now()}.txt`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-4 h-4" />
                <span>تنزيل كملف نصي (TXT)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
