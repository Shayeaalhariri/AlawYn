import React, { useCallback, useEffect, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { fetchAuditLogs } from '../services/userService';
import { type AuditLogEntry, ROLE_LABELS } from '../types';

interface AuditLogsPanelProps {
  isOnline: boolean;
}

const ACTION_TYPE_LABELS: Record<string, string> = {
  media_policy_updated: 'تعديل سياسة رفع/تنزيل الصور',
  media_user_override_updated: 'تحديث استثناء صور لمستخدم',
  media_user_override_deleted: 'حذف استثناء صور لمستخدم',
  driver_default_price_updated: 'تحديث السعر الافتراضي للباص',
  chat_message_deleted: 'حذف رسالة محادثة',
  chat_attachment_deleted: 'حذف مرفق من رسالة محادثة',
};

export const AuditLogsPanel: React.FC<AuditLogsPanelProps> = ({ isOnline }) => {
  const [logs, setLogs] = useState<(AuditLogEntry & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAuditLogs();
      setLogs(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل سجل التدقيق.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <History className="h-5 w-5 text-teal-800 dark:text-teal-400" />
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              سجل التدقيق والرقابة (Audit Log)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              سجل غير قابل للتعديل أو الحذف يوثّق جميع عمليات الإدارة والحسابات.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadLogs}
          disabled={loading || !isOnline}
          className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">جاري تحميل السجلات...</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">لا توجد سجلات تدقيق بعد.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-bold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">المنفذ</th>
                  <th className="py-3 px-4">العملية</th>
                  <th className="py-3 px-4">العنصر المتأثر</th>
                  <th className="py-3 px-4">التفاصيل (قبل / بعد)</th>
                  <th className="py-3 px-4">التاريخ والوقت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {log.actorName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {ROLE_LABELS[log.actorRole] || log.actorRole}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono-tabular font-semibold text-teal-800 dark:text-teal-300">
                        {log.actionType}
                      </div>
                      {ACTION_TYPE_LABELS[log.actionType] && (
                        <div className="text-[11px] text-slate-600 dark:text-slate-400">
                          {ACTION_TYPE_LABELS[log.actionType]}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-600 dark:text-slate-400">
                      {log.targetType} / {log.targetId.slice(0, 12)}
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      {log.previousValue && (
                        <div className="text-[11px] text-slate-500 truncate">
                          السابق: {log.previousValue}
                        </div>
                      )}
                      {log.newValue && (
                        <div className="text-[11px] text-slate-800 dark:text-slate-200 truncate">
                          الجديد: {log.newValue}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                      {log.createdAt
                        ? new Date(String(log.createdAt)).toLocaleString('ar-YE', {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
