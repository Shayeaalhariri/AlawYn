import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cacheConversationsList,
  cacheMessagesList,
  getCachedConversationsList,
  getCachedMessagesList,
} from '../lib/offlineDb';
import type {
  ChatMessageRecord,
  ChatMessageType,
  ChatReportRecord,
  ChatReportStatus,
  ConversationRecord,
  UserProfile,
} from '../types';
import { createAppNotification } from './notificationService';
import { sanitizeString, writeAuditLog } from './userService';

function parseTimestampField(val: unknown): string {
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return '';
}

export function buildConversationId(uidA: string, uidB: string): string {
  const sorted = [uidA.trim(), uidB.trim()].sort();
  return `${sorted[0]}__${sorted[1]}`.slice(0, 128);
}

function normalizeConversationDoc(raw: Record<string, unknown>, id: string): ConversationRecord {
  return {
    ...(raw as unknown as ConversationRecord),
    id: String(raw.id ?? id),
    createdAt: parseTimestampField(raw.createdAt),
    updatedAt: parseTimestampField(raw.updatedAt),
  };
}

function normalizeMessageDoc(raw: Record<string, unknown>, id: string): ChatMessageRecord {
  return {
    ...(raw as unknown as ChatMessageRecord),
    id: String(raw.id ?? id),
    createdAt: parseTimestampField(raw.createdAt),
    updatedAt: parseTimestampField(raw.updatedAt),
  };
}

export function subscribeMyConversations(
  uid: string,
  onData: (conversations: ConversationRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const sortDesc = (items: ConversationRecord[]) =>
    [...items].sort((a, b) => {
      const tA = new Date(a.lastMessageAt || parseTimestampField(a.updatedAt) || 0).getTime();
      const tB = new Date(b.lastMessageAt || parseTimestampField(b.updatedAt) || 0).getTime();
      return tB - tA;
    });

  if (!navigator.onLine || !auth.currentUser) {
    getCachedConversationsList()
      .then((cached) =>
        onData(sortDesc(cached.filter((c) => c.participantUids.includes(uid))))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'conversations'),
    where('participantUids', 'array-contains', uid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortDesc(
        snap.docs.map((d) => normalizeConversationDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheConversationsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedConversationsList()
        .then((cached) =>
          onData(sortDesc(cached.filter((c) => c.participantUids.includes(uid))))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export function subscribeConversationMessages(
  conversationId: string,
  onData: (messages: ChatMessageRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const sortAsc = (items: ChatMessageRecord[]) =>
    [...items].sort((a, b) => {
      const tA = new Date(parseTimestampField(a.createdAt) || 0).getTime();
      const tB = new Date(parseTimestampField(b.createdAt) || 0).getTime();
      return tA - tB;
    });

  if (!navigator.onLine || !auth.currentUser) {
    getCachedMessagesList(conversationId)
      .then((cached) => onData(sortAsc(cached)))
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'conversations', conversationId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) =>
        normalizeMessageDoc(d.data() as Record<string, unknown>, d.id)
      );
      cacheMessagesList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedMessagesList(conversationId)
        .then((cached) => onData(sortAsc(cached)))
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export interface OpenConversationInput {
  passengerUid: string;
  passengerName: string;
  driverUid: string;
  driverName: string;
  driverId: string;
  driverCode: string;
  tripId?: string;
}

export async function getOrCreateConversation(
  input: OpenConversationInput
): Promise<ConversationRecord> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب فتح المحادثة الفورية اتصالاً بالإنترنت وجلسة سحابية مفعّلة.');
  }
  if (input.passengerUid === input.driverUid) {
    throw new Error('لا يمكن فتح محادثة مع نفس الحساب.');
  }

  const conversationId = buildConversationId(input.passengerUid, input.driverUid);
  const convRef = doc(db, 'conversations', conversationId);

  try {
    const existingSnap = await getDoc(convRef);
    if (existingSnap.exists()) {
      const conv = normalizeConversationDoc(
        existingSnap.data() as Record<string, unknown>,
        existingSnap.id
      );
      if (input.tripId && input.tripId !== conv.tripId) {
        await updateDoc(convRef, {
          tripId: sanitizeString(input.tripId, 128),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      return conv;
    }

    const participants = [input.passengerUid, input.driverUid].sort();
    const record: Omit<ConversationRecord, 'createdAt' | 'updatedAt'> = {
      id: conversationId,
      participantUids: participants,
      passengerUid: input.passengerUid,
      passengerName: sanitizeString(input.passengerName, 100),
      driverUid: input.driverUid,
      driverName: sanitizeString(input.driverName, 100),
      driverId: input.driverId,
      driverCode: sanitizeString(input.driverCode, 24) || 'DRV',
      tripId: sanitizeString(input.tripId || '', 128),
      lastMessagePreview: 'بدأت محادثة جديدة',
      lastMessageType: 'text',
      lastSenderUid: auth.currentUser.uid,
      lastMessageAt: new Date().toISOString(),
      unreadByPassenger: 0,
      unreadByDriver: 0,
      isReported: false,
    };

    await setDoc(convRef, {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return { ...record, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `conversations/${conversationId}`);
  }
}

/**
 * Compresses user image attachments so they reliably fit inside Firestore's message limit (<260KB).
 */
export async function compressChatImageFile(file: File): Promise<{
  dataUrl: string;
  mimeType: string;
}> {
  if (!file.type.startsWith('image/')) {
    throw new Error('الملف المختار ليس صورة صالحة.');
  }

  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
      el.src = imgUrl;
    });

    const maxDim = 960;
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر تجهيز ضغط الصورة.');
    ctx.drawImage(img, 0, 0, width, height);

    let quality = 0.72;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > 260_000 && quality > 0.3) {
      quality -= 0.12;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    if (dataUrl.length > 280_000) {
      throw new Error('حجم الصورة بعد الضغط ما زال كبيراً. اختر صورة أصغر.');
    }

    return { dataUrl, mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export async function blobToBoundedAudioDataUrl(blob: Blob): Promise<{
  dataUrl: string;
  mimeType: string;
}> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر معالجة التسجيل الصوتي.'));
    reader.readAsDataURL(blob);
  });

  if (dataUrl.length > 280_000) {
    throw new Error('التسجيل الصوتي طويل جداً. يرجى تسجيل رسالة صوتية أقصر (حتى 25 ثانية).');
  }
  return {
    dataUrl,
    mimeType: sanitizeString(blob.type || 'audio/webm', 60),
  };
}

export async function sendChatMessage(params: {
  conversation: ConversationRecord;
  sender: UserProfile;
  type: ChatMessageType;
  body: string;
  mediaDataUrl?: string;
  mediaMimeType?: string;
  audioDurationSec?: number;
}): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب إرسال الرسائل اتصالاً بالإنترنت.');
  }

  const { conversation, sender, type } = params;
  const recipientUid =
    sender.uid === conversation.passengerUid
      ? conversation.driverUid
      : conversation.passengerUid;

  const cleanBody = sanitizeString(params.body, 2000);
  const mediaDataUrl = params.mediaDataUrl ? params.mediaDataUrl.trim() : '';
  const mediaMimeType = sanitizeString(params.mediaMimeType || '', 60);
  const audioDurationSec = Math.max(0, Math.min(180, Math.trunc(params.audioDurationSec || 0)));

  if (type === 'text' && cleanBody.length === 0) {
    throw new Error('أدخل نص الرسالة أولاً.');
  }
  if ((type === 'image' || type === 'audio') && !mediaDataUrl) {
    throw new Error('المرفق غير جاهز للإرسال.');
  }
  if (mediaDataUrl.length > 295_000) {
    throw new Error('حجم المرفق يتجاوز الحد المسموح.');
  }

  const msgId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  const messagePayload: Omit<ChatMessageRecord, 'createdAt' | 'updatedAt'> = {
    id: msgId,
    conversationId: conversation.id,
    senderUid: sender.uid,
    senderName: sanitizeString(sender.fullName, 100),
    recipientUid,
    type,
    body: cleanBody,
    mediaDataUrl,
    mediaMimeType,
    audioDurationSec,
    status: 'sent',
    deliveredAt: '',
    readAt: '',
  };

  const previewText =
    type === 'image'
      ? cleanBody || '📷 صورة مرفقة'
      : type === 'audio'
      ? `🎤 رسالة صوتية (${audioDurationSec || 1} ث)`
      : cleanBody.slice(0, 140);

  const isSenderPassenger = sender.uid === conversation.passengerUid;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), {
      ...messagePayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'conversations', conversation.id), {
      lastMessagePreview: sanitizeString(previewText, 200),
      lastMessageType: type,
      lastSenderUid: sender.uid,
      lastMessageAt: nowIso,
      unreadByPassenger: isSenderPassenger
        ? conversation.unreadByPassenger
        : Math.min(999, (conversation.unreadByPassenger || 0) + 1),
      unreadByDriver: isSenderPassenger
        ? Math.min(999, (conversation.unreadByDriver || 0) + 1)
        : conversation.unreadByDriver,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `conversations/${conversation.id}/messages/${msgId}`
    );
  }

  void createAppNotification({
    recipientUid,
    recipientRole: isSenderPassenger ? 'driver' : 'passenger',
    senderUid: sender.uid,
    senderName: sender.fullName,
    type: 'chat_message',
    title: `رسالة جديدة من ${sender.fullName}`,
    body: previewText,
    targetSection: 'chat',
    targetEntityId: conversation.id,
  });
}

export async function markConversationMessagesRead(
  conversation: ConversationRecord,
  currentUid: string,
  messages: ChatMessageRecord[]
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  const toRead = messages.filter(
    (m) => m.recipientUid === currentUid && m.status !== 'read'
  );
  const isPassenger = currentUid === conversation.passengerUid;
  const hasUnreadCounter = isPassenger
    ? conversation.unreadByPassenger > 0
    : conversation.unreadByDriver > 0;

  if (toRead.length === 0 && !hasUnreadCounter) return;

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  toRead.slice(-25).forEach((m) => {
    batch.update(doc(db, 'conversations', conversation.id, 'messages', m.id), {
      status: 'read',
      deliveredAt: m.deliveredAt || nowIso,
      readAt: nowIso,
      updatedAt: serverTimestamp(),
    });
  });

  if (hasUnreadCounter) {
    batch.update(doc(db, 'conversations', conversation.id), {
      unreadByPassenger: isPassenger ? 0 : conversation.unreadByPassenger,
      unreadByDriver: isPassenger ? conversation.unreadByDriver : 0,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch {
    // Non-blocking read receipt sync
  }
}

export async function submitChatReport(params: {
  conversation: ConversationRecord;
  reporter: UserProfile;
  message: ChatMessageRecord | null;
  reason: string;
  recentMessages: ChatMessageRecord[];
}): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب إرسال البلاغ اتصالاً بالإنترنت.');
  }

  const { conversation, reporter, message, recentMessages } = params;
  const cleanReason = sanitizeString(params.reason, 300);
  if (cleanReason.length < 3) {
    throw new Error('يرجى كتابة سبب واضح للبلاغ (3 أحرف على الأقل).');
  }

  const isReporterPassenger = reporter.uid === conversation.passengerUid;
  const reportedUid = isReporterPassenger ? conversation.driverUid : conversation.passengerUid;
  const reportedName = isReporterPassenger ? conversation.driverName : conversation.passengerName;

  const excerptSource = message
    ? message.type === 'text'
      ? message.body
      : `[${message.type === 'image' ? 'صورة' : 'رسالة صوتية'}] ${message.body}`
    : conversation.lastMessagePreview;

  const contextSlice = recentMessages.slice(-6).map((m) => ({
    senderName: m.senderName,
    type: m.type,
    body: m.type === 'text' ? m.body.slice(0, 120) : `[${m.type}]`,
    at: parseTimestampField(m.createdAt),
  }));

  const reportId = `rep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const reportPayload: Omit<ChatReportRecord, 'createdAt' | 'updatedAt'> = {
    id: reportId,
    conversationId: conversation.id,
    messageId: message ? message.id : '',
    reporterUid: reporter.uid,
    reporterName: sanitizeString(reporter.fullName, 100),
    reportedUid,
    reportedName: sanitizeString(reportedName, 100),
    reason: cleanReason,
    messageExcerpt: sanitizeString(excerptSource, 1000),
    conversationContextJson: JSON.stringify(contextSlice).slice(0, 3900),
    status: 'open',
    reviewedBy: '',
    reviewNote: '',
    reviewedAt: '',
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'chat_reports', reportId), {
      ...reportPayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'conversations', conversation.id), {
      isReported: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `chat_reports/${reportId}`);
  }

  await writeAuditLog({
    actorUid: reporter.uid,
    actorName: reporter.fullName,
    actorRole: reporter.role,
    actionType: 'chat_report_submitted',
    targetType: 'chat_report',
    targetId: reportId,
    previousValue: conversation.id,
    newValue: cleanReason,
  }).catch(() => {});
}

export async function fetchChatReportsForModeration(): Promise<ChatReportRecord[]> {
  if (!navigator.onLine || !auth.currentUser) return [];
  const path = 'chat_reports';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      ...(d.data() as ChatReportRecord),
      id: d.id,
      createdAt: parseTimestampField(d.data().createdAt),
      updatedAt: parseTimestampField(d.data().updatedAt),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function reviewChatReport(
  reviewer: UserProfile,
  report: ChatReportRecord,
  nextStatus: ChatReportStatus,
  reviewNote: string
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب مراجعة البلاغ اتصالاً بالإنترنت.');
  }
  const nowIso = new Date().toISOString();
  const cleanNote = sanitizeString(reviewNote, 400);
  try {
    await updateDoc(doc(db, 'chat_reports', report.id), {
      status: nextStatus,
      reviewedBy: reviewer.uid,
      reviewNote: cleanNote,
      reviewedAt: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `chat_reports/${report.id}`);
  }

  await writeAuditLog({
    actorUid: reviewer.uid,
    actorName: reviewer.fullName,
    actorRole: reviewer.role,
    actionType: 'chat_report_reviewed',
    targetType: 'chat_report',
    targetId: report.id,
    previousValue: report.status,
    newValue: `${nextStatus}: ${cleanNote}`,
  }).catch(() => {});
}
