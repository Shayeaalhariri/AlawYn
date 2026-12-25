import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronLeft,
  Copy,
  GripVertical,
  HelpCircle,
  Minimize2,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  ASSISTANT_ROLE_LABELS,
  ASSISTANT_ROLE_SCOPE_NOTES,
  type AssistantActionChip,
  type AssistantKnowledgeEntry,
  type AssistantRoleInput,
  getContextInfoForTab,
  getRoleEntries,
  matchAssistantIntent,
  normalizeAssistantRole,
} from '../data/assistantKnowledgeBase';
import type { DriverRecord, UserProfile } from '../types';
import type { NavSection } from './RoleHomeOverview';

export interface FloatingAssistantProps {
  currentUser: UserProfile | null;
  role?: AssistantRoleInput | null;
  activeTab: NavSection;
  myDriverRecord?: DriverRecord | null;
  isOnline?: boolean;
  onNavigate?: (section: NavSection) => void;
}

interface AssistantChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  title?: string;
  steps?: string[];
  actions?: AssistantActionChip[];
  suggestions?: AssistantKnowledgeEntry[];
  matched?: boolean;
  createdAt: string;
}

interface FloatingPosition {
  left: number;
  bottom: number;
}

const STORAGE_PREFIX = 'ala_wayn_assistant_history_v1';
const POSITION_STORAGE_KEY = 'ala_wayn_assistant_pos_v1';
const COLLAPSED_STORAGE_KEY = 'ala_wayn_assistant_collapsed_v1';

function getViewportBounds() {
  if (typeof window === 'undefined') {
    return { isMobile: true, minBottom: 88, maxBottom: 560, minLeft: 12, maxLeft: 240 };
  }
  const isMobile = window.innerWidth < 1024;
  return {
    isMobile,
    minBottom: isMobile ? 84 : 20,
    maxBottom: Math.max(isMobile ? 160 : 120, window.innerHeight - 84),
    minLeft: 12,
    maxLeft: Math.max(24, window.innerWidth - 190),
  };
}

function clampPosition(pos: FloatingPosition): FloatingPosition {
  const b = getViewportBounds();
  return {
    left: Math.min(Math.max(pos.left, b.minLeft), b.maxLeft),
    bottom: Math.min(Math.max(pos.bottom, b.minBottom), b.maxBottom),
  };
}

export const FloatingAssistant: React.FC<FloatingAssistantProps> = ({
  currentUser,
  role,
  activeTab,
  myDriverRecord = null,
  isOnline = true,
  onNavigate,
}) => {
  const normalizedRole = useMemo(
    () => normalizeAssistantRole(role ?? currentUser?.role ?? 'passenger'),
    [role, currentUser?.role]
  );

  const storageKey = useMemo(() => {
    const uid = currentUser?.uid ? currentUser.uid.trim() : 'guest';
    return `${STORAGE_PREFIX}_${normalizedRole}_${uid}`;
  }, [normalizedRole, currentUser?.uid]);

  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [position, setPosition] = useState<FloatingPosition>(() => {
    const bounds = getViewportBounds();
    const fallback: FloatingPosition = { left: 16, bottom: bounds.minBottom };
    if (typeof window === 'undefined') return fallback;
    try {
      const raw = window.localStorage.getItem(POSITION_STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Partial<FloatingPosition>;
      if (typeof parsed.left === 'number' && typeof parsed.bottom === 'number') {
        return clampPosition({ left: parsed.left, bottom: parsed.bottom });
      }
      return fallback;
    } catch {
      return fallback;
    }
  });

  const [messages, setMessages] = useState<AssistantChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showContextBar, setShowContextBar] = useState(true);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origLeft: number;
    origBottom: number;
  } | null>(null);

  const contextInfo = useMemo(
    () => getContextInfoForTab(normalizedRole, activeTab, myDriverRecord),
    [normalizedRole, activeTab, myDriverRecord]
  );

  // Keep button clamped safely above bottom nav across viewport resizes
  useEffect(() => {
    const onResize = () => {
      setPosition((prev) => clampPosition(prev));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Load strict per-role conversation history from localStorage
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as AssistantChatMessage[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed.slice(-40));
          return;
        }
      }
    } catch {
      // Ignore storage parse failure and start clean
    }
    setMessages([]);
  }, [storageKey]);

  const persistMessages = useCallback(
    (next: AssistantChatMessage[]) => {
      const trimmed = next.slice(-40);
      setMessages(trimmed);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(trimmed));
      } catch {
        // Ignore quota errors
      }
    },
    [storageKey]
  );

  // Scroll to bottom when opening or receiving new message
  useEffect(() => {
    if (!isOpen) return;
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [isOpen, messages.length]);

  // Close drawer with Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const toggleMinimize = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !isMinimized;
    setIsMinimized(next);
    try {
      window.localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Ignore clicks on the inner collapse button
    if ((e.target as HTMLElement).closest('button[data-collapse-btn="true"]')) return;
    dragStateRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: position.left,
      origBottom: position.bottom,
    };
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st || !st.active) return;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (Math.hypot(dx, dy) >= 6) {
        st.moved = true;
      }
      if (!st.moved) return;
      const next = clampPosition({
        left: st.origLeft + dx,
        bottom: st.origBottom - dy,
      });
      setPosition(next);
    };

    const onPointerUp = () => {
      const st = dragStateRef.current;
      if (!st || !st.active) return;
      st.active = false;
      if (st.moved) {
        setPosition((curr) => {
          const clamped = clampPosition(curr);
          try {
            window.localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(clamped));
          } catch {
            // Ignore
          }
          return clamped;
        });
      } else {
        setIsOpen(true);
        window.setTimeout(() => inputRef.current?.focus(), 120);
      }
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  const copyTextSafely = async (text: string, id: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const buildEntryReply = useCallback(
    (entry: AssistantKnowledgeEntry): AssistantChatMessage => {
      const uid = currentUser?.uid || '';
      const hydratedActions = entry.actions.map((act) => {
        if (act.type === 'copy_referral' && uid) {
          const origin =
            typeof window !== 'undefined' ? window.location.origin : 'https://ala-wayn.ai.studio';
          return { ...act, copyPayload: `${origin}/?ref=${encodeURIComponent(uid)}` };
        }
        return act;
      });

      const stepsText = entry.steps?.length
        ? entry.steps.map((s, idx) => `${idx + 1}. ${s}`).join('\n')
        : '';
      const copyStepsAction: AssistantActionChip | null = stepsText
        ? {
            id: `copy_steps_${entry.id}`,
            label: 'نسخ الخطوات',
            type: 'copy_text',
            copyPayload: `${entry.title}\n${stepsText}`,
          }
        : null;

      return {
        id: `asst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sender: 'assistant',
        title: entry.title,
        text: entry.summary,
        steps: entry.steps,
        actions: copyStepsAction ? [...hydratedActions, copyStepsAction] : hydratedActions,
        matched: true,
        createdAt: new Date().toISOString(),
      };
    },
    [currentUser?.uid]
  );

  const submitQuery = (rawText: string, directEntryId?: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    const userMsg: AssistantChatMessage = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };

    let assistantMsg: AssistantChatMessage;
    if (directEntryId) {
      const found = getRoleEntries(normalizedRole).find((e) => e.id === directEntryId);
      if (found) {
        assistantMsg = buildEntryReply(found);
      } else {
        const res = matchAssistantIntent(trimmed, normalizedRole, activeTab, currentUser);
        assistantMsg = res.entry
          ? buildEntryReply(res.entry)
          : {
              id: `asst_${Date.now()}`,
              sender: 'assistant',
              text: 'لم أجد إجابة مطابقة مباشرة داخل صلاحيات حسابك الحالي، إليك أقرب 3 موضوعات متاحة لك:',
              suggestions: res.suggestions,
              matched: false,
              createdAt: new Date().toISOString(),
            };
      }
    } else {
      const res = matchAssistantIntent(trimmed, normalizedRole, activeTab, currentUser);
      if (res.matched && res.entry) {
        assistantMsg = {
          ...buildEntryReply(res.entry),
          suggestions: res.suggestions.length > 0 ? res.suggestions : undefined,
        };
      } else {
        assistantMsg = {
          id: `asst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          sender: 'assistant',
          title: 'موضوعات مقترحة ضمن نطاق حسابك',
          text: 'لم أعثر على تطابق دقيق لهذا السؤال. اختر أحد الموضوعات الأقرب المتاحة لدورك أدناه:',
          suggestions: res.suggestions.slice(0, 3),
          matched: false,
          createdAt: new Date().toISOString(),
        };
      }
    }

    persistMessages([...messages, userMsg, assistantMsg]);
    setInputValue('');
  };

  const handleActionClick = (chip: AssistantActionChip) => {
    if (chip.type === 'navigate' && chip.targetSection && onNavigate) {
      onNavigate(chip.targetSection);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setIsOpen(false);
      }
      return;
    }
    if ((chip.type === 'copy_referral' || chip.type === 'copy_text') && chip.copyPayload) {
      void copyTextSafely(chip.copyPayload, chip.id);
    }
  };

  const handleClearChat = () => {
    persistMessages([]);
    setInputValue('');
  };

  return (
    <>
      {/* Draggable / Collapsible Floating Trigger above Mobile Bottom Nav */}
      {!isOpen && (
        <div
          onPointerDown={handlePointerDown}
          style={{
            left: `${position.left}px`,
            bottom: `${position.bottom}px`,
            touchAction: 'none',
          }}
          className="fixed z-40 select-none flex items-center gap-1"
        >
          <div
            role="button"
            tabIndex={0}
            aria-label="فتح المساعد الذكي لمنصة على وين"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsOpen(true);
              }
            }}
            className={`group flex items-center gap-2 rounded-2xl border border-teal-700/25 dark:border-teal-400/30 bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white shadow-lg shadow-slate-900/20 dark:shadow-black/50 transition-colors cursor-grab active:cursor-grabbing ${
              isMinimized ? 'h-12 w-12 justify-center p-0' : 'min-h-[46px] px-3.5 py-2'
            }`}
          >
            {!isMinimized && (
              <GripVertical className="h-3.5 w-3.5 text-teal-200/80 shrink-0 hidden sm:block" />
            )}
            <Bot className="h-5 w-5 shrink-0" />
            {!isMinimized && (
              <span className="text-xs font-extrabold whitespace-nowrap">المساعد الذكي</span>
            )}
            <button
              type="button"
              data-collapse-btn="true"
              onClick={toggleMinimize}
              title={isMinimized ? 'توسيع زر المساعد' : 'تصغير زر المساعد'}
              aria-label={isMinimized ? 'توسيع زر المساعد' : 'تصغير زر المساعد'}
              className={`inline-flex items-center justify-center rounded-lg hover:bg-white/15 transition-colors cursor-pointer ${
                isMinimized
                  ? 'hidden'
                  : 'h-7 w-7 mr-0.5 text-teal-100 hover:text-white'
              }`}
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
          </div>
          {isMinimized && (
            <button
              type="button"
              data-collapse-btn="true"
              onClick={toggleMinimize}
              title="إظهار التسمية"
              aria-label="إظهار تسمية المساعد"
              className="h-7 w-7 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 shadow flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Assistant Overlay (Mobile Bottom Sheet / Desktop Floating Card) */}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-end justify-start bg-slate-950/35 sm:bg-transparent backdrop-blur-[1px] sm:backdrop-blur-none sm:pointer-events-none"
          onClick={() => setIsOpen(false)}
        >
          <section
            dir="rtl"
            aria-label="المساعد الذكي لمنصة على وين"
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto w-full sm:w-[420px] sm:mr-auto sm:ml-5 sm:mb-5 max-h-[86vh] sm:max-h-[78vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden pb-safe"
          >
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-10 w-10 rounded-xl bg-teal-700 dark:bg-teal-600 text-white flex items-center justify-center shrink-0">
                  <Bot className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    مساعد على وين الذكي
                  </h3>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
                    <ShieldCheck className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                    <span className="font-semibold text-teal-800 dark:text-teal-300">
                      {ASSISTANT_ROLE_LABELS[normalizedRole]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{isOnline ? 'فوري محلياً' : 'وضع دون إنترنت'}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearChat}
                    title="محادثة جديدة"
                    aria-label="محادثة جديدة"
                    className="h-10 px-2.5 rounded-xl text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>مسح</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="إغلاق المساعد"
                  className="h-10 w-10 rounded-xl text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Scope Info Line */}
            <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-white dark:bg-slate-900 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              نطاق المساعدة: {ASSISTANT_ROLE_SCOPE_NOTES[normalizedRole]}
            </div>

            {/* Context Awareness Quick Status Card */}
            <div className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-slate-800 dark:text-slate-200 truncate">
                  الصفحة الحالية: {contextInfo.tabLabel}
                </div>
                <button
                  type="button"
                  onClick={() => setShowContextBar((v) => !v)}
                  className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline shrink-0 cursor-pointer"
                >
                  {showContextBar ? 'إخفاء المقترحات' : 'إظهار المقترحات'}
                </button>
              </div>

              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                {contextInfo.statusHint}
              </p>

              {showContextBar && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {contextInfo.quickPrompts.map((qp) => (
                    <button
                      key={qp.id}
                      type="button"
                      onClick={() => submitQuery(qp.query, qp.entryId)}
                      className="min-h-[36px] text-right rounded-xl border border-teal-700/20 dark:border-teal-400/25 bg-white dark:bg-slate-900 hover:bg-teal-50 dark:hover:bg-teal-950/40 px-3 py-1.5 text-[11px] font-bold text-teal-900 dark:text-teal-200 transition-colors cursor-pointer"
                    >
                      {qp.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Chat Conversation Body */}
            <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3 bg-white dark:bg-slate-900">
              {messages.length === 0 ? (
                <div className="py-6 text-center space-y-2.5">
                  <div className="mx-auto h-11 w-11 rounded-2xl bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 flex items-center justify-center">
                    <HelpCircle className="h-5 w-5" />
                  </div>
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                    أهلاً بك{currentUser?.fullName ? `، ${currentUser.fullName}` : ''}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                    اكتب سؤالك باللهجة اليمنية أو العربية الفصحى، أو اختر أحد الأسئلة السريعة أعلاه للحصول على خطوات فورية.
                  </p>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.sender === 'user' ? 'items-start' : 'items-end'
                    }`}
                  >
                    {msg.sender === 'user' ? (
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-teal-700 dark:bg-teal-600 text-white px-3.5 py-2.5 text-xs font-semibold leading-relaxed shadow-sm">
                        {msg.text}
                      </div>
                    ) : (
                      <div className="w-full rounded-2xl rounded-tl-sm border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-2.5">
                        {msg.title && (
                          <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                            {msg.title}
                          </div>
                        )}
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          {msg.text}
                        </p>

                        {msg.steps && msg.steps.length > 0 && (
                          <ol className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-decimal list-inside leading-relaxed pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                            {msg.steps.map((step, idx) => (
                              <li key={idx}>{step}</li>
                            ))}
                          </ol>
                        )}

                        {msg.actions && msg.actions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {msg.actions.map((act) => {
                              const isCopied = copiedId === act.id;
                              const isCopyType =
                                act.type === 'copy_referral' || act.type === 'copy_text';
                              if (isCopyType && !act.copyPayload) return null;
                              return (
                                <button
                                  key={act.id}
                                  type="button"
                                  onClick={() => handleActionClick(act)}
                                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                                    act.type === 'navigate'
                                      ? 'bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white'
                                      : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  {act.type === 'navigate' ? (
                                    <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                                  ) : isCopied ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  <span>{isCopied ? 'تم النسخ' : act.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {msg.suggestions && msg.suggestions.length > 0 && (
                          <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1.5">
                            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                              {msg.matched ? 'موضوعات ذات صلة:' : 'أقرب 3 موضوعات متاحة لك:'}
                            </div>
                            <div className="flex flex-col gap-1.5">
                              {msg.suggestions.map((sug) => (
                                <button
                                  key={sug.id}
                                  type="button"
                                  onClick={() => submitQuery(sug.title, sug.id)}
                                  className="min-h-[38px] w-full text-right rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-600 dark:hover:border-teal-400 px-3 py-2 text-[11px] font-bold text-slate-800 dark:text-slate-200 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                                >
                                  <span className="truncate">{sug.title}</span>
                                  <ChevronLeft className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
              <div ref={listEndRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitQuery(inputValue);
              }}
              className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900 flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="اسأل عن الخريطة، الباصات، الاشتراك..."
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-teal-600"
              />
              <button
                type="submit"
                disabled={!inputValue.trim()}
                aria-label="إرسال السؤال"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white inline-flex items-center justify-center px-3.5 disabled:opacity-45 transition-colors cursor-pointer"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </section>
        </div>
      )}
    </>
  );
};
