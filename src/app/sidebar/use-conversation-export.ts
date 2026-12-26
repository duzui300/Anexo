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
  onExportSuccess?: () => void;
}

export function useConversationExport({
  onExportStart,
  onExportSuccess,
}: UseConversationExportOptions = {}) {
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const exportingRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);
  const onExportStartRef = useRef(onExportStart);
  const onExportSuccessRef = useRef(onExportSuccess);

  useEffect(() => {
    onExportStartRef.current = onExportStart;
  }, [onExportStart]);

  useEffect(() => {
    onExportSuccessRef.current = onExportSuccess;
  }, [onExportSuccess]);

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

  const exportConversation = useCallback(async (id: string, format: ConversationExportFormat) => {
    if (exportingRef.current) return;
    exportingRef.current = true;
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
        onExportSuccessRef.current?.();
        return;
      }
      const text = format === 'md' ? conversationToMarkdown(detail) : conversationToHtml(detail);
      downloadText(
        conversationFileName(detail, format),
        text,
        format === 'md' ? 'text/markdown;charset=utf-8' : 'text/html;charset=utf-8',
      );
      onExportSuccessRef.current?.();
    } catch {
      if (!mountedRef.current) return;
      setExportNotice(t('sidebar.exportFailed'));
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null;
        if (mountedRef.current) setExportNotice(null);
      }, 3000);
    } finally {
      exportingRef.current = false;
      if (mountedRef.current) setExportingId(null);
    }
  }, []);

  return {
    exportingId,
    exportNotice,
    exportConversation,
  };
}
