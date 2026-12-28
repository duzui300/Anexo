import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { ChatGptRequestOptions } from '@/chatgpt/client';
import { getConversation, type ConversationPatch } from '@/chatgpt/conversations';
import { downloadBlob } from '@/data/import-export';
import {
  retryFailedBulkItems,
  runBulkQueue,
  type BulkProgress,
  type BulkRunHandle,
} from '@/domain/bulk-runner';
import { buildConversationZip, printBulkConversationsAsPdf } from '@/domain/export-bulk';
import { t } from '@/i18n';
import { dispatchAndCommit } from '@/stores/actions';
import type { ConversationDetail } from '@/types/chatgpt';

export type BulkActionKind = 'star' | 'unstar' | 'archive' | 'delete' | 'export-zip' | 'export-pdf';

type BulkExportActionKind = 'export-zip' | 'export-pdf';

function isExportAction(action: BulkActionKind): action is BulkExportActionKind {
  return action === 'export-zip' || action === 'export-pdf';
}

export interface BulkMoveResult {
  count: number;
  failed: number;
}

export interface MoveConversationsOptions {
  clearSelection?: boolean;
}

export interface UseBulkConversationActionsOptions {
  enabled?: boolean;
  resetKey?: string;
  visibleIds?: readonly string[];
  validFolderIds?: readonly string[];
  initialMoveTarget?: string;
  autoEnterSelection?: boolean;
  exitOnComplete?: boolean;
  awaitMove?: boolean;
  resetMoveTargetAfterMove?: boolean;
  onMoveComplete?: (result: BulkMoveResult) => void;
  patchConversation: (input: {
    id: string;
    patch: ConversationPatch;
    signal?: AbortSignal;
  }) => Promise<unknown>;
  deleteConversation: (input: { id: string; signal?: AbortSignal }) => Promise<unknown>;
  fetchConversation?: (
    id: string,
    options?: ChatGptRequestOptions,
  ) => Promise<ConversationDetail | null>;
}

export interface BulkConversationActionsState {
  selecting: boolean;
  selectionActive: boolean;
  selectedIds: Set<string>;
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
  bulkMoveTarget: string;
  setBulkMoveTarget: Dispatch<SetStateAction<string>>;
  bulkConfirm: boolean;
  setBulkConfirm: Dispatch<SetStateAction<boolean>>;
  bulkProgress: BulkProgress | null;
  bulkAction: BulkActionKind | null;
  bulkBusy: boolean;
  bulkExportNotice: string | null;
  bulkExportFetchedCount: number;
  exitSelection: () => void;
  toggleSelectMode: () => void;
  toggleSelected: (id: string, checked: boolean) => void;
  bulkStar: (isStarred: boolean) => void;
  bulkArchive: () => void;
  bulkDelete: () => void;
  bulkExportZip: () => void;
  bulkExportPdf: () => void;
  exportBulkFetched: () => void;
  moveConversations: (
    ids: string[],
    folderId: string | null,
    options?: MoveConversationsOptions,
  ) => Promise<void>;
  bulkMove: () => Promise<void>;
  retryBulkFailed: () => void;
  resumeBulk: () => void;
  stopBulk: () => void;
}

export function useBulkConversationActions({
  enabled = true,
  resetKey,
  visibleIds,
  validFolderIds,
  initialMoveTarget = '',
  autoEnterSelection = false,
  exitOnComplete = false,
  awaitMove = false,
  resetMoveTargetAfterMove = false,
  onMoveComplete,
  patchConversation,
  deleteConversation,
  fetchConversation = getConversation,
}: UseBulkConversationActionsOptions): BulkConversationActionsState {
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMoveTarget, setBulkMoveTarget] = useState(initialMoveTarget);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<BulkProgress | null>(null);
  const [bulkAction, setBulkAction] = useState<BulkActionKind | null>(null);
  const [bulkExportNotice, setBulkExportNotice] = useState<string | null>(null);
  const [bulkExportFetchedCount, setBulkExportFetchedCount] = useState(0);
  const bulkHandleRef = useRef<BulkRunHandle | null>(null);
  const exportBufferRef = useRef<Map<string, ConversationDetail>>(new Map());
  const exportOrderRef = useRef<string[]>([]);
  const runIdRef = useRef(0);
  const lastResetKeyRef = useRef(resetKey);
  const mountedRef = useRef(true);
  const selectionActive = enabled && selecting;
  const bulkBusy = bulkProgress?.status === 'running' || bulkProgress?.status === 'paused';

  const clearExportBuffer = useCallback(() => {
    exportBufferRef.current.clear();
    exportOrderRef.current = [];
    setBulkExportFetchedCount(0);
  }, []);

  const hasPendingBulkState = () =>
    bulkBusy ||
    bulkProgress !== null ||
    bulkAction !== null ||
    bulkHandleRef.current !== null ||
    exportBufferRef.current.size > 0 ||
    exportOrderRef.current.length > 0;

  const isValidMoveTarget = (target: string) =>
    target === '' || target === 'unfiled' || !validFolderIds || validFolderIds.includes(target);

  useEffect(() => {
    mountedRef.current = true;
    const exportBuffer = exportBufferRef.current;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      bulkHandleRef.current?.stop();
      bulkHandleRef.current = null;
      exportBuffer.clear();
      exportOrderRef.current = [];
    };
  }, []);

  const exitSelection = useCallback(() => {
    runIdRef.current += 1;
    bulkHandleRef.current?.stop();
    bulkHandleRef.current = null;
    clearExportBuffer();
    setBulkProgress(null);
    setBulkAction(null);
    setBulkExportNotice(null);
    setSelecting(false);
    setSelectedIds(new Set());
    setBulkConfirm(false);
    setBulkMoveTarget(initialMoveTarget);
  }, [clearExportBuffer, initialMoveTarget]);

  useEffect(() => {
    if (enabled) return;
    exitSelection();
  }, [enabled, exitSelection]);

  useEffect(() => {
    if (Object.is(lastResetKeyRef.current, resetKey)) return;
    lastResetKeyRef.current = resetKey;
    exitSelection();
  }, [resetKey, exitSelection]);

  useEffect(() => {
    if (!visibleIds || selectedIds.size === 0) return;
    const visible = new Set(visibleIds);
    const next = new Set([...selectedIds].filter((id) => visible.has(id)));
    if (next.size === selectedIds.size) return;
    setSelectedIds(next);
    setBulkConfirm(false);
    setBulkExportNotice(null);
  }, [visibleIds, selectedIds]);

  useEffect(() => {
    if (!validFolderIds) return;
    if (bulkMoveTarget === '' || bulkMoveTarget === 'unfiled') return;
    if (!validFolderIds.includes(bulkMoveTarget)) {
      setBulkMoveTarget(initialMoveTarget);
    }
  }, [validFolderIds, bulkMoveTarget, initialMoveTarget]);

  const toggleSelectMode = useCallback(() => {
    if (!enabled) return;
    runIdRef.current += 1;
    bulkHandleRef.current?.stop();
    bulkHandleRef.current = null;
    clearExportBuffer();
    setBulkProgress(null);
    setBulkAction(null);
    setBulkExportNotice(null);
    setSelecting((current) => !current);
    setSelectedIds(new Set());
    setBulkConfirm(false);
    setBulkMoveTarget(initialMoveTarget);
  }, [enabled, clearExportBuffer, initialMoveTarget]);

  const toggleSelected = (id: string, checked: boolean) => {
    if (!enabled || bulkBusy) return;
    setBulkConfirm(false);
    setBulkExportNotice(null);
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
    if (checked && autoEnterSelection) setSelecting(true);
  };

  const executeBulkItem = async (action: BulkActionKind, id: string, signal: AbortSignal) => {
    if (action === 'star') {
      await patchConversation({ id, patch: { isStarred: true }, signal });
    } else if (action === 'unstar') {
      await patchConversation({ id, patch: { isStarred: false }, signal });
    } else if (action === 'archive') {
      await patchConversation({ id, patch: { isArchived: true }, signal });
    } else if (action === 'delete') {
      await deleteConversation({ id, signal });
    } else {
      const detail = await fetchConversation(id, { signal });
      if (!detail) {
        throw new Error('Conversation detail unavailable');
      }
      exportBufferRef.current.set(id, detail);
      if (mountedRef.current) {
        setBulkExportFetchedCount(exportBufferRef.current.size);
      }
    }
  };

  const finalizeExport = async (
    action: BulkExportActionKind,
    details: ConversationDetail[],
    runId: number,
  ) => {
    if (details.length === 0) {
      if (mountedRef.current && runIdRef.current === runId) {
        setBulkExportNotice(t('sidebar.bulkExportNone'));
      }
      return;
    }

    try {
      if (action === 'export-pdf') {
        const ok = await printBulkConversationsAsPdf(details);
        if (!mountedRef.current || runIdRef.current !== runId) return;
        if (!ok) {
          setBulkExportNotice(t('sidebar.exportFailed'));
        }
        return;
      }

      const now = new Date();
      const result = buildConversationZip(details, now, { includePrintableHtml: true });
      downloadBlob(
        `anexo-conversations-${now.toISOString().slice(0, 10)}.zip`,
        result.bytes,
        'application/zip',
      );
      if (mountedRef.current && runIdRef.current === runId) {
        setBulkExportNotice(t('sidebar.bulkExportDone', { count: String(details.length) }));
      }
    } catch {
      if (mountedRef.current && runIdRef.current === runId) {
        setBulkExportNotice(t('sidebar.exportFailed'));
      }
    }
  };

  const finishBulkRun = async (action: BulkActionKind, handle: BulkRunHandle, runId: number) => {
    bulkHandleRef.current = handle;
    setBulkAction(action);
    setBulkConfirm(false);
    const result = await handle.promise;
    if (!mountedRef.current || runIdRef.current !== runId || bulkHandleRef.current !== handle) {
      return;
    }
    bulkHandleRef.current = null;
    if (result.status === 'stopped') {
      clearExportBuffer();
      setBulkProgress(result);
      setSelectedIds(new Set([...result.failedIds, ...result.remainingIds]));
      return;
    }
    if (result.failedIds.length > 0) {
      setBulkProgress(result);
      setSelectedIds(new Set(result.failedIds));
      if (isExportAction(action) && exportBufferRef.current.size === 0) {
        setBulkExportNotice(t('sidebar.bulkExportNone'));
      }
      return;
    }
    if (isExportAction(action)) {
      const details: ConversationDetail[] = [];
      for (const id of exportOrderRef.current) {
        const detail = exportBufferRef.current.get(id);
        if (detail) details.push(detail);
      }
      clearExportBuffer();
      await finalizeExport(action, details, runId);
      if (!mountedRef.current || runIdRef.current !== runId) return;
      setBulkProgress(null);
      setBulkAction(null);
      return;
    }
    if (exitOnComplete) {
      exitSelection();
    } else {
      setSelectedIds(new Set());
      setBulkProgress(null);
      setBulkAction(null);
    }
  };

  const runBulkAction = (action: BulkActionKind) => {
    if (!enabled || selectedIds.size === 0 || bulkBusy) return;
    const ids = [...selectedIds];
    clearExportBuffer();
    if (isExportAction(action)) {
      exportOrderRef.current = ids;
    }
    setBulkExportNotice(null);
    const runId = ++runIdRef.current;
    const handle = runBulkQueue({
      ids,
      runItem: (id, signal) => executeBulkItem(action, id, signal),
      onProgress: (progress) => {
        if (mountedRef.current && runIdRef.current === runId) {
          setBulkProgress(progress);
        }
      },
    });
    void finishBulkRun(action, handle, runId);
  };

  const retryBulkFailed = () => {
    if (
      !enabled ||
      !bulkAction ||
      !bulkProgress ||
      bulkProgress.failedIds.length === 0 ||
      bulkBusy
    ) {
      return;
    }
    const action = bulkAction;
    if (isExportAction(action) && exportOrderRef.current.length === 0) {
      exportOrderRef.current = [...new Set(bulkProgress.failedIds)];
    }
    setBulkExportNotice(null);
    const runId = ++runIdRef.current;
    const handle = retryFailedBulkItems(bulkProgress, {
      runItem: (id, signal) => executeBulkItem(action, id, signal),
      onProgress: (progress) => {
        if (mountedRef.current && runIdRef.current === runId) {
          setBulkProgress(progress);
        }
      },
    });
    void finishBulkRun(action, handle, runId);
  };

  const resumeBulk = () => {
    bulkHandleRef.current?.resume();
  };

  const stopBulk = () => {
    clearExportBuffer();
    setBulkExportNotice(null);
    bulkHandleRef.current?.stop();
  };

  const bulkStar = (isStarred: boolean) => {
    runBulkAction(isStarred ? 'star' : 'unstar');
  };

  const bulkArchive = () => {
    runBulkAction('archive');
  };

  const bulkDelete = () => {
    if (!enabled || selectedIds.size === 0 || bulkBusy) return;
    if (!bulkConfirm) {
      setBulkConfirm(true);
      setBulkProgress(null);
      setBulkAction(null);
      setBulkExportNotice(null);
      return;
    }
    runBulkAction('delete');
  };

  const bulkExportZip = () => {
    runBulkAction('export-zip');
  };

  const bulkExportPdf = () => {
    runBulkAction('export-pdf');
  };

  const exportBulkFetched = () => {
    if (
      !enabled ||
      bulkBusy ||
      !bulkAction ||
      !isExportAction(bulkAction) ||
      exportBufferRef.current.size === 0
    ) {
      return;
    }
    const action = bulkAction;
    const details: ConversationDetail[] = [];
    for (const id of exportOrderRef.current) {
      const detail = exportBufferRef.current.get(id);
      if (detail) details.push(detail);
    }
    clearExportBuffer();
    setBulkExportNotice(null);
    const runId = ++runIdRef.current;
    void (async () => {
      await finalizeExport(action, details, runId);
      if (!mountedRef.current || runIdRef.current !== runId) return;
      setBulkProgress(null);
      setBulkAction(null);
    })();
  };

  const moveConversations = async (
    ids: string[],
    folderId: string | null,
    options?: MoveConversationsOptions,
  ) => {
    if (ids.length === 0) return;
    const clearSelection = options?.clearSelection ?? false;
    const results = await Promise.allSettled(
      ids.map((conversationId) =>
        dispatchAndCommit({ kind: 'conversation/move', conversationId, folderId }),
      ),
    );
    const failedIds = ids.filter((_, index) => results[index]?.status === 'rejected');
    if (awaitMove) {
      onMoveComplete?.({ count: ids.length, failed: failedIds.length });
      if (clearSelection && mountedRef.current) {
        if (exitOnComplete) {
          if (!hasPendingBulkState()) exitSelection();
        } else {
          setSelectedIds(new Set());
        }
      }
      return;
    }
    if (!mountedRef.current || !clearSelection) return;
    if (failedIds.length > 0) {
      setSelectedIds(new Set(failedIds));
      return;
    }
    if (exitOnComplete) {
      if (!hasPendingBulkState()) exitSelection();
    } else {
      setSelectedIds(new Set());
    }
  };

  const bulkMove = async () => {
    if (!enabled || selectedIds.size === 0 || !bulkMoveTarget || bulkBusy) return;
    if (!isValidMoveTarget(bulkMoveTarget)) return;
    const target = bulkMoveTarget === 'unfiled' ? null : bulkMoveTarget;
    await moveConversations([...selectedIds], target, { clearSelection: true });
    if (resetMoveTargetAfterMove) setBulkMoveTarget(initialMoveTarget);
  };

  return {
    selecting,
    selectionActive,
    selectedIds,
    setSelectedIds,
    bulkMoveTarget,
    setBulkMoveTarget,
    bulkConfirm,
    setBulkConfirm,
    bulkProgress,
    bulkAction,
    bulkBusy,
    bulkExportNotice,
    bulkExportFetchedCount,
    exitSelection,
    toggleSelectMode,
    toggleSelected,
    bulkStar,
    bulkArchive,
    bulkDelete,
    bulkExportZip,
    bulkExportPdf,
    exportBulkFetched,
    moveConversations,
    bulkMove,
    retryBulkFailed,
    resumeBulk,
    stopBulk,
  };
}
