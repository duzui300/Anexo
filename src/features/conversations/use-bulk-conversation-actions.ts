import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { ConversationPatch } from '@/chatgpt/conversations';
import {
  retryFailedBulkItems,
  runBulkQueue,
  type BulkProgress,
  type BulkRunHandle,
} from '@/domain/bulk-runner';
import { dispatchAndCommit } from '@/stores/actions';

export type BulkActionKind = 'star' | 'unstar' | 'archive' | 'delete';

export interface BulkMoveResult {
  count: number;
  failed: number;
}

export interface UseBulkConversationActionsOptions {
  enabled?: boolean;
  initialMoveTarget?: string;
  autoEnterSelection?: boolean;
  exitOnComplete?: boolean;
  awaitMove?: boolean;
  resetMoveTargetAfterMove?: boolean;
  onMoveComplete?: (result: BulkMoveResult) => void;
  patchConversation: (input: { id: string; patch: ConversationPatch }) => Promise<unknown>;
  deleteConversation: (id: string) => Promise<unknown>;
}

export interface BulkConversationActionsState {
  selecting: boolean;
  selectedIds: Set<string>;
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
  bulkMoveTarget: string;
  setBulkMoveTarget: Dispatch<SetStateAction<string>>;
  bulkConfirm: boolean;
  setBulkConfirm: Dispatch<SetStateAction<boolean>>;
  bulkProgress: BulkProgress | null;
  bulkAction: BulkActionKind | null;
  bulkBusy: boolean;
  exitSelection: () => void;
  toggleSelectMode: () => void;
  toggleSelected: (id: string, checked: boolean) => void;
  bulkStar: (isStarred: boolean) => void;
  bulkArchive: () => void;
  bulkDelete: () => void;
  moveConversations: (ids: string[], folderId: string | null) => Promise<void>;
  bulkMove: () => Promise<void>;
  retryBulkFailed: () => void;
  resumeBulk: () => void;
  stopBulk: () => void;
}

export function useBulkConversationActions({
  enabled = true,
  initialMoveTarget = '',
  autoEnterSelection = false,
  exitOnComplete = false,
  awaitMove = false,
  resetMoveTargetAfterMove = false,
  onMoveComplete,
  patchConversation,
  deleteConversation,
}: UseBulkConversationActionsOptions): BulkConversationActionsState {
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMoveTarget, setBulkMoveTarget] = useState(initialMoveTarget);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<BulkProgress | null>(null);
  const [bulkAction, setBulkAction] = useState<BulkActionKind | null>(null);
  const bulkHandleRef = useRef<BulkRunHandle | null>(null);
  const mountedRef = useRef(true);
  const bulkBusy = bulkProgress?.status === 'running' || bulkProgress?.status === 'paused';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      bulkHandleRef.current?.stop();
    };
  }, []);

  const exitSelection = useCallback(() => {
    bulkHandleRef.current?.stop();
    bulkHandleRef.current = null;
    setBulkProgress(null);
    setBulkAction(null);
    setSelecting(false);
    setSelectedIds(new Set());
    setBulkConfirm(false);
  }, []);

  const toggleSelectMode = useCallback(() => {
    bulkHandleRef.current?.stop();
    bulkHandleRef.current = null;
    setBulkProgress(null);
    setBulkAction(null);
    setSelecting((current) => !current);
    setSelectedIds(new Set());
    setBulkConfirm(false);
  }, []);

  const toggleSelected = (id: string, checked: boolean) => {
    if (!enabled || bulkBusy) return;
    setBulkConfirm(false);
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
    if (checked && autoEnterSelection) setSelecting(true);
  };

  const executeBulkItem = async (action: BulkActionKind, id: string) => {
    if (action === 'star') {
      await patchConversation({ id, patch: { isStarred: true } });
    } else if (action === 'unstar') {
      await patchConversation({ id, patch: { isStarred: false } });
    } else if (action === 'archive') {
      await patchConversation({ id, patch: { isArchived: true } });
    } else {
      await deleteConversation(id);
    }
  };

  const finishBulkRun = async (action: BulkActionKind, handle: BulkRunHandle) => {
    bulkHandleRef.current = handle;
    setBulkAction(action);
    setBulkConfirm(false);
    const result = await handle.promise;
    if (!mountedRef.current || bulkHandleRef.current !== handle) return;
    bulkHandleRef.current = null;
    if (result.status === 'stopped') {
      setBulkProgress(result);
      setSelectedIds(new Set([...result.failedIds, ...result.remainingIds]));
    } else if (result.failedIds.length > 0) {
      setBulkProgress(result);
      setSelectedIds(new Set(result.failedIds));
    } else if (exitOnComplete) {
      exitSelection();
    } else {
      setSelectedIds(new Set());
      setBulkProgress(null);
      setBulkAction(null);
    }
  };

  const runBulkAction = (action: BulkActionKind) => {
    if (selectedIds.size === 0 || bulkBusy) return;
    const handle = runBulkQueue({
      ids: [...selectedIds],
      runItem: (id) => executeBulkItem(action, id),
      onProgress: (progress) => {
        if (mountedRef.current) setBulkProgress(progress);
      },
    });
    void finishBulkRun(action, handle);
  };

  const retryBulkFailed = () => {
    if (!bulkAction || !bulkProgress || bulkProgress.failedIds.length === 0 || bulkBusy) return;
    const handle = retryFailedBulkItems(bulkProgress, {
      runItem: (id) => executeBulkItem(bulkAction, id),
      onProgress: (progress) => {
        if (mountedRef.current) setBulkProgress(progress);
      },
    });
    void finishBulkRun(bulkAction, handle);
  };

  const resumeBulk = () => {
    bulkHandleRef.current?.resume();
  };

  const stopBulk = () => {
    bulkHandleRef.current?.stop();
  };

  const bulkStar = (isStarred: boolean) => {
    runBulkAction(isStarred ? 'star' : 'unstar');
  };

  const bulkArchive = () => {
    runBulkAction('archive');
  };

  const bulkDelete = () => {
    if (selectedIds.size === 0 || bulkBusy) return;
    if (!bulkConfirm) {
      setBulkConfirm(true);
      setBulkProgress(null);
      setBulkAction(null);
      return;
    }
    runBulkAction('delete');
  };

  const moveConversations = async (ids: string[], folderId: string | null) => {
    if (ids.length === 0) return;
    if (awaitMove) {
      const results = await Promise.allSettled(
        ids.map((conversationId) =>
          dispatchAndCommit({ kind: 'conversation/move', conversationId, folderId }),
        ),
      );
      const failed = results.filter((result) => result.status === 'rejected').length;
      onMoveComplete?.({ count: ids.length, failed });
      if (exitOnComplete) exitSelection();
      else setSelectedIds(new Set());
      return;
    }
    for (const id of ids) {
      void dispatchAndCommit({ kind: 'conversation/move', conversationId: id, folderId });
    }
    if (exitOnComplete) exitSelection();
    else setSelectedIds(new Set());
  };

  const bulkMove = async () => {
    if (selectedIds.size === 0 || !bulkMoveTarget || bulkBusy) return;
    const target = bulkMoveTarget === 'unfiled' ? null : bulkMoveTarget;
    await moveConversations([...selectedIds], target);
    if (resetMoveTargetAfterMove) setBulkMoveTarget(initialMoveTarget);
  };

  return {
    selecting,
    selectedIds,
    setSelectedIds,
    bulkMoveTarget,
    setBulkMoveTarget,
    bulkConfirm,
    setBulkConfirm,
    bulkProgress,
    bulkAction,
    bulkBusy,
    exitSelection,
    toggleSelectMode,
    toggleSelected,
    bulkStar,
    bulkArchive,
    bulkDelete,
    moveConversations,
    bulkMove,
    retryBulkFailed,
    resumeBulk,
    stopBulk,
  };
}
