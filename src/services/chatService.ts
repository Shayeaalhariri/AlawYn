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
  enqueueOfflineOperation,
  getCachedConversationsList,
  getCachedMessagesList,
  getPendingOperations,
  upsertCachedConversation,
  upsertCachedMessage,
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

function ensureMinLength(value: string, minLen: number, fallback: string, maxLen: number): string {
  const clean = sanitizeString(value, maxLen);
  return clean.length >= minLen ? clean : fallback;
}

function clampUnread(value: unknown): number {
  const n = Math.trunc(Number(value) || 0);
  return Math.max(0, Math.min(10000, n));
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

  const emitCached = () => {
    getCachedConversationsList()
      .then((cached) =>
        onData(sortDesc(cached.filter((c) => c.participantUids.includes(uid))))
      )
      .catch(() => onData([]));
  };

  if (!navigator.onLine || !auth.currentUser) {
    emitCached();
    const handler = () => emitCached();
    window.addEventListener('alawayn:conversations-changed', handler);
    window.addEventListener('alawayn:sync-completed', handler);
    return () => {
      window.removeEventListener('alawayn:conversations-changed', handler);
      window.removeEventListener('alawayn:sync-completed', handler);
    };
  }

  let latestServerList: ConversationRecord[] = [];
  let hasServerSnapshot = false;

  const emitMergedWithPending = async () => {
    const [pendingOps, cached] = await Promise.all([
      getPendingOperations().catch(() => []),
      getCachedConversationsList().catch(() => []),
    ]);
    const pendingConvIds = new Set<string>();
    for (const op of pendingOps) {
      if (op.uid !== uid) continue;
      if (op.type === 'create_conversation') {
        const cid = String(op.payload.id ?? '');
        if (cid) pendingConvIds.add(cid);
      } else if (op.type === 'send_chat_message') {
        const msg = (op.payload.message || {}) as Record<string, unknown>;
        const conv = (op.payload.conversation || {}) as Record<string, unknown>;
        const cid = String(msg.conversationId ?? conv.id ?? '');
        if (cid) pendingConvIds.add(cid);
      }
    }

    const mergedMap = new Map<string, ConversationRecord>();
    for (const item of latestServerList) {
      mergedMap.set(item.id, item);
    }
    for (const c of cached) {
      if (!c.participantUids.includes(uid)) continue;
      if (pendingConvIds.has(c.id) && !mergedMap.has(c.id)) {
        mergedMap.set(c.id, c);
      }
    }
    const merged = sortDesc(Array.from(mergedMap.values()));
    if (merged.length > 0 || hasServerSnapshot) {
      cacheConversationsList(merged).catch(() => {});
      onData(merged);
    }
  };

  const q = query(
    collection(db, 'conversations'),
    where('participantUids', 'array-contains', uid),
    limit(60)
  );
  const unsub = onSnapshot(
    q,
    (snap) => {
      hasServerSnapshot = true;
      latestServerList = snap.docs.map((d) =>
        normalizeConversationDoc(d.data() as Record<string, unknown>, d.id)
      );
      void emitMergedWithPending();
    },
    (error) => {
      emitCached();
      if (onError) onError(error);
    }
  );

  const changeHandler = () => {
    if (hasServerSnapshot) {
      void emitMergedWithPending();
    } else {
      emitCached();
    }
  };
  window.addEventListener('alawayn:conversations-changed', changeHandler);
  window.addEventListener('alawayn:sync-completed', changeHandler);

  return () => {
    unsub();
    window.removeEventListener('alawayn:conversations-changed', changeHandler);
    window.removeEventListener('alawayn:sync-completed', changeHandler);
  };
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

  const emitCached = () => {
    getCachedMessagesList(conversationId)
      .then((cached) => onData(sortAsc(cached)))
      .catch(() => onData([]));
  };

  if (!navigator.onLine || !auth.currentUser) {
    emitCached();
    const handler = () => emitCached();
    window.addEventListener('alawayn:messages-changed', handler);
    window.addEventListener('alawayn:sync-completed', handler);
    return () => {
      window.removeEventListener('alawayn:messages-changed', handler);
      window.removeEventListener('alawayn:sync-completed', handler);
    };
  }

  let disposed = false;
  let unsubSnapshot: (() => void) | null = null;
  let latestServerList: ChatMessageRecord[] = [];
  let hasServerSnapshot = false;
  let waitingForParentSync = false;

  const emitMergedWithPending = async () => {
    if (disposed) return;
    const [pendingOps, cached] = await Promise.all([
      getPendingOperations().catch(() => []),
      getCachedMessagesList(conversationId).catch(() => []),
    ]);
    const pendingMsgIds = new Set<string>();
    for (const op of pendingOps) {
      if (op.type === 'send_chat_message') {
        const msg = (op.payload.message || {}) as Record<string, unknown>;
        if (String(msg.conversationId ?? '') === conversationId && msg.id) {
          pendingMsgIds.add(String(msg.id));
        }
      }
    }

    const mergedMap = new Map<string, ChatMessageRecord>();
    for (const item of latestServerList) {
      mergedMap.set(item.id, item);
    }
    for (const item of cached) {
      if (pendingMsgIds.has(item.id) && !mergedMap.has(item.id)) {
        mergedMap.set(item.id, item);
      }
    }
    const merged = sortAsc(Array.from(mergedMap.values()));
    if (hasServerSnapshot || merged.length > 0) {
      cacheMessagesList(merged).catch(() => {});
      onData(merged);
    }
  };

  const attachSnapshot = () => {
    if (disposed) return;
    if (unsubSnapshot) {
      unsubSnapshot();
      unsubSnapshot = null;
    }
    waitingForParentSync = false;
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(150)
    );
    unsubSnapshot = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        hasServerSnapshot = true;
        latestServerList = snap.docs.map((d) =>
          normalizeMessageDoc(d.data() as Record<string, unknown>, d.id)
        );
        void emitMergedWithPending();
      },
      (error) => {
        if (disposed) return;
        const code =
          typeof (error as { code?: unknown } | null)?.code === 'string'
            ? String((error as { code?: string }).code).toLowerCase()
            : '';
        if (code.includes('permission-denied')) {
          waitingForParentSync = true;
        }
        emitCached();
        if (onError) onError(error);
      }
    );
  };

  attachSnapshot();

  const onMessagesChanged = () => {
    if (disposed) return;
    if (hasServerSnapshot) {
      void emitMergedWithPending();
    } else {
      emitCached();
    }
  };

  const onSyncCompleted = () => {
    if (disposed) return;
    if (waitingForParentSync && navigator.onLine && auth.currentUser) {
      getDoc(doc(db, 'conversations', conversationId))
        .then((snap) => {
          if (!disposed && snap.exists()) {
            attachSnapshot();
          }
        })
        .catch(() => {});
      return;
    }
    if (hasServerSnapshot) {
      void emitMergedWithPending();
    }
  };

  window.addEventListener('alawayn:messages-changed', onMessagesChanged);
  window.addEventListener('alawayn:sync-completed', onSyncCompleted);

  return () => {
    disposed = true;
    if (unsubSnapshot) unsubSnapshot();
    window.removeEventListener('alawayn:messages-changed', onMessagesChanged);
    window.removeEventListener('alawayn:sync-completed', onSyncCompleted);
  };
}

export interface OpenConversationInput {
  passengerUid: string;
  passengerName: string;
  driverUid: string;
  driverName: string;
  driverId: string;
  driverCode: string;
  tripId?: string;
  actorUid?: string;
}

export async function getOrCreateConversation(
  input: OpenConversationInput
): Promise<ConversationRecord> {
  if (input.passengerUid === input.driverUid) {
    throw new Error('لا يمكن فتح محادثة مع نفس الحساب.');
  }

  const conversationId = buildConversationId(input.passengerUid, input.driverUid);
  const participants = [input.passengerUid, input.driverUid].sort();
  const nowIso = new Date().toISOString();
  const actorUid = input.actorUid || auth.currentUser?.uid || input.passengerUid;

  const buildLocalConv = (existing?: ConversationRecord | null): ConversationRecord => {
    if (existing) {
      return input.tripId && input.tripId !== existing.tripId
        ? { ...existing, tripId: sanitizeString(input.tripId, 128), updatedAt: nowIso }
        : existing;
    }
    return {
      id: conversationId,
      participantUids: participants,
      passengerUid: input.passengerUid,
      passengerName: ensureMinLength(input.passengerName, 2, 'راكب على وين', 100),
      driverUid: input.driverUid,
      driverName: ensureMinLength(input.driverName, 2, 'سائق معتمد', 100),
      driverId: input.driverId,
      driverCode: ensureMinLength(input.driverCode, 2, 'DRV', 24),
      tripId: sanitizeString(input.tripId || '', 128),
      lastMessagePreview: 'بدأت محادثة جديدة',
      lastMessageType: 'text',
      lastSenderUid: actorUid,
      lastMessageAt: nowIso,
      unreadByPassenger: 0,
      unreadByDriver: 0,
      isReported: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  };

  const openLocallyAndQueue = async (): Promise<ConversationRecord> => {
    const cached = await getCachedConversationsList().catch(() => []);
    const existing = cached.find((c) => c.id === conversationId) ?? null;
    const conv = buildLocalConv(existing);
    await upsertCachedConversation(conv).catch(() => {});
    if (!existing) {
      const { createdAt: _c, updatedAt: _u, ...cleanConv } = conv;
      await enqueueOfflineOperation({
        clientRequestId: `conv_${conversationId}`,
        type: 'create_conversation',
        uid: actorUid,
        titleAr: `فتح محادثة مع ${conv.driverName}`,
        payload: cleanConv,
      }).catch(() => {});
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('alawayn:conversations-changed'));
    }
    return conv;
  };

  if (!navigator.onLine || !auth.currentUser) {
    return openLocallyAndQueue();
  }

  const convRef = doc(db, 'conversations', conversationId);
  try {
    let existingSnap = null;
    try {
      existingSnap = await getDoc(convRef);
    } catch {
      // If doc does not exist or getDoc threw before doc creation, proceed to setDoc
      existingSnap = null;
    }

    if (existingSnap && existingSnap.exists()) {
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
      await upsertCachedConversation(conv).catch(() => {});
      return conv;
    }

    const record: Omit<ConversationRecord, 'createdAt' | 'updatedAt'> = {
      id: conversationId,
      participantUids: participants,
      passengerUid: input.passengerUid,
      passengerName: ensureMinLength(input.passengerName, 2, 'راكب على وين', 100),
      driverUid: input.driverUid,
      driverName: ensureMinLength(input.driverName, 2, 'سائق معتمد', 100),
      driverId: ensureMinLength(input.driverId || input.driverUid, 1, input.driverUid, 128),
      driverCode: ensureMinLength(input.driverCode, 2, 'DRV', 24),
      tripId: sanitizeString(input.tripId || '', 128),
      lastMessagePreview: 'بدأت محادثة جديدة',
      lastMessageType: 'text',
      lastSenderUid: auth.currentUser.uid,
      lastMessageAt: nowIso.slice(0, 40),
      unreadByPassenger: 0,
      unreadByDriver: 0,
      isReported: false,
    };

    await setDoc(convRef, {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const fullConv: ConversationRecord = {
      ...record,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await upsertCachedConversation(fullConv).catch(() => {});
    return fullConv;
  } catch (error) {
    console.warn('Falling back to local conversation cache:', error);
    return openLocallyAndQueue();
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

  const currentAuthUid = auth.currentUser?.uid || sender.uid;

  const messagePayload: Omit<ChatMessageRecord, 'createdAt' | 'updatedAt'> = {
    id: msgId,
    conversationId: conversation.id,
    senderUid: currentAuthUid,
    senderName: ensureMinLength(sender.fullName, 2, 'مستخدم على وين', 100),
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

  const isSenderPassenger = currentAuthUid === conversation.passengerUid;
  const nextUnreadPassenger = isSenderPassenger
    ? clampUnread(conversation.unreadByPassenger)
    : clampUnread(clampUnread(conversation.unreadByPassenger) + 1);
  const nextUnreadDriver = isSenderPassenger
    ? clampUnread(clampUnread(conversation.unreadByDriver) + 1)
    : clampUnread(conversation.unreadByDriver);

  const saveLocalAndQueue = async () => {
    const localMsg: ChatMessageRecord = {
      ...messagePayload,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const updatedConv: ConversationRecord = {
      ...conversation,
      lastMessagePreview: sanitizeString(previewText, 200),
      lastMessageType: type,
      lastSenderUid: currentAuthUid,
      lastMessageAt: nowIso.slice(0, 40),
      unreadByPassenger: nextUnreadPassenger,
      unreadByDriver: nextUnreadDriver,
      updatedAt: nowIso,
    };
    const { createdAt: _c, updatedAt: _u, ...cleanConv } = conversation;
    await upsertCachedMessage(localMsg).catch(() => {});
    await upsertCachedConversation(updatedConv).catch(() => {});
    await enqueueOfflineOperation({
      clientRequestId: `chat_msg_${msgId}`,
      type: 'send_chat_message',
      uid: currentAuthUid,
      titleAr: `إرسال رسالة في المحادثة`,
      payload: {
        message: messagePayload,
        conversation: cleanConv,
        previewText: sanitizeString(previewText, 200),
        lastMessageAt: nowIso.slice(0, 40),
        unreadByPassenger: nextUnreadPassenger,
        unreadByDriver: nextUnreadDriver,
      },
    }).catch(() => {});
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('alawayn:messages-changed'));
      window.dispatchEvent(new Event('alawayn:conversations-changed'));
    }
  };

  if (!navigator.onLine || !auth.currentUser) {
    await saveLocalAndQueue();
    return;
  }

  try {
    const convRef = doc(db, 'conversations', conversation.id);
    let convExists = false;
    try {
      const convSnap = await getDoc(convRef);
      convExists = convSnap.exists();
    } catch {
      convExists = false;
    }

    if (!convExists) {
      const { createdAt: _c, updatedAt: _u, ...cleanConv } = conversation;
      await setDoc(convRef, {
        ...cleanConv,
        passengerName: ensureMinLength(cleanConv.passengerName, 2, 'راكب على وين', 100),
        driverName: ensureMinLength(cleanConv.driverName, 2, 'سائق معتمد', 100),
        driverCode: ensureMinLength(cleanConv.driverCode, 2, 'DRV', 24),
        driverId: ensureMinLength(cleanConv.driverId || cleanConv.driverUid, 1, cleanConv.driverUid, 128),
        lastMessagePreview: sanitizeString(previewText, 200),
        lastMessageType: type,
        lastSenderUid: auth.currentUser.uid,
        lastMessageAt: nowIso.slice(0, 40),
        unreadByPassenger: nextUnreadPassenger,
        unreadByDriver: nextUnreadDriver,
        isReported: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), {
      ...messagePayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(convRef, {
      lastMessagePreview: sanitizeString(previewText, 200),
      lastMessageType: type,
      lastSenderUid: auth.currentUser.uid,
      lastMessageAt: nowIso.slice(0, 40),
      unreadByPassenger: nextUnreadPassenger,
      unreadByDriver: nextUnreadDriver,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await upsertCachedMessage({ ...messagePayload, createdAt: nowIso, updatedAt: nowIso }).catch(() => {});
  } catch (error) {
    const errCode =
      typeof (error as { code?: unknown } | null)?.code === 'string'
        ? String((error as { code?: string }).code).toLowerCase()
        : '';
    const errMsg = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
    const isPermissionOrValidation =
      errCode.includes('permission-denied') ||
      errCode.includes('invalid-argument') ||
      errMsg.includes('permission-denied') ||
      errMsg.includes('missing or insufficient permissions');
    if (isPermissionOrValidation && navigator.onLine) {
      handleFirestoreError(error, OperationType.CREATE, `conversations/${conversation.id}/messages/${msgId}`);
    }
    console.warn('Queueing chat message offline after transient Firestore failure:', error);
    await saveLocalAndQueue();
    return;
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
      unreadByPassenger: isPassenger ? 0 : clampUnread(conversation.unreadByPassenger),
      unreadByDriver: isPassenger ? clampUnread(conversation.unreadByDriver) : 0,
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
    reporterName: ensureMinLength(reporter.fullName, 2, 'مستخدم على وين', 100),
    reportedUid,
    reportedName: ensureMinLength(reportedName, 2, 'طرف المحادثة', 100),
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
