import { useCallback, useEffect, useRef, useState } from 'react';
import { getConversation } from '@/chatgpt/conversations';
import { downloadText } from '@/data/import-export';
import {
  conversationFileName,
  conversationToHtml,
  conversationToMarkdown,
  printConversationAsPdf,
} from '@/domain/export-conversation';
import { t } from '@/i18n';

export type ConversationExportFormat = 'md' | 'html' | 'pdf';

export interface UseConversationExportOptions {
  onExportStart?: () => void;
}

export function useConversationExport({ onExportStart }: UseConversationExportOptions = {}) {
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const noticeTimerRef = useRef<number | null>(null);
  const onExportStartRef = useRef(onExportStart);

  useEffect(() => {
    onExportStartRef.current = onExportStart;
  }, [onExportStart]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  const exportConversation = useCallback(
    async (id: string, format: ConversationExportFormat) => {
      if (exportingId) return;
      setExportingId(id);
      onExportStartRef.current?.();
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      setExportNotice(null);
      try {
        const detail = await getConversation(id);
        if (!detail) throw new Error(t('sidebar.exportFailed'));
        if (format === 'pdf') {
          const ok = await printConversationAsPdf(detail);
          if (!ok) throw new Error(t('sidebar.exportFailed'));
          return;
        }
        const text = format === 'md' ? conversationToMarkdown(detail) : conversationToHtml(detail);
        downloadText(
          conversationFileName(detail, format),
          text,
          format === 'md' ? 'text/markdown;charset=utf-8' : 'text/html;charset=utf-8',
        );
      } catch {
        if (!mountedRef.current) return;
        setExportNotice(t('sidebar.exportFailed'));
        noticeTimerRef.current = window.setTimeout(() => {
          noticeTimerRef.current = null;
          if (mountedRef.current) setExportNotice(null);
        }, 3000);
      } finally {
        if (mountedRef.current) setExportingId(null);
      }
    },
    [exportingId],
  );

  return {
    exportingId,
    exportNotice,
    exportConversation,
  };
}
