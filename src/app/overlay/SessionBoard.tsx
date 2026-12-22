import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Bookmark, CheckSquare, Search, Sparkles, Square, StickyNote, X } from 'lucide-react';
import { ChatGptApiError } from '@/chatgpt/client';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import {
  retryFailedBulkItems,
  runBulkQueue,
  type BulkProgress,
  type BulkRunHandle,
} from '@/domain/bulk-runner';
import { mergeConversationSummaries } from '@/domain/conversation-list';
import { countAssignedConversations, folderDescendantIds } from '@/domain/folder-tree';
import { countByConversationId, listFolderPaths } from '@/domain/session-board';
import { groupByTimeBucket } from '@/domain/time-buckets';
import {
  conversationItems,
  useConversationDelete,
  useConversationIndex,
  useConversationPatch,
  useConversationSearch,
} from '@/features/conversations/hooks';
import { useDebouncedValue } from '@/features/conversations/use-debounced-value';
import { t } from '@/i18n';
import { dispatchAndCommit } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { AnexoMark } from '@/ui/AnexoMark';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { TIME_KEYS } from '../sidebar/ConversationSection';
import { SessionAiDrawer } from './SessionAiDrawer';
import {
  SessionBoardCard,
  computeMoveMenuPosition,
  hasDraggedConversationIds,
  readDraggedIds,
  writeDraggedIds,
  type MoveMenuState,
} from './SessionBoardCard';
import { SessionBoardRail, type BoardScope } from './SessionBoardRail';
import { SessionMoveMenu } from './SessionMoveMenu';

type BulkActionKind = 'star' | 'unstar' | 'archive' | 'delete';

function errorMessage(error: unknown): string {
  if (error instanceof ChatGptApiError) {
    if (error.status === 401) return t('sidebar.signIn');
    if (error.status === 429) return t('sidebar.rateLimited');
  }
  return t('sidebar.loadFailed');
}

export function SessionBoard({ onClose }: { onClose: () => void }) {
  const db = useDbStore((state) => state.db);
  const settings = useSettings();
  const currentConversationId = useCurrentConversationId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const moveTriggerRef = useRef<HTMLElement | null>(null);

  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query.trim(), 220);
  const [scope, setScope] = useState<BoardScope>('all');
  const [notesOnly, setNotesOnly] = useState(false);
  const [bookmarksOnly, setBookmarksOnly] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMoveTarget, setBulkMoveTarget] = useState('');
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<BulkProgress | null>(null);
  const [bulkAction, setBulkAction] = useState<BulkActionKind | null>(null);
  const bulkHandleRef = useRef<BulkRunHandle | null>(null);
  const mountedRef = useRef(true);
  const [draggingIds, setDraggingIds] = useState<Set<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [moveMenu, setMoveMenu] = useState<MoveMenuState | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const selectionActive = settings.features.bulk && selecting;
  const bulkBusy = bulkProgress?.status === 'running' || bulkProgress?.status === 'paused';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      bulkHandleRef.current?.stop();
    };
  }, []);

  const closeMoveMenu = (restoreFocus: boolean) => {
    setMoveMenu(null);
    if (!restoreFocus) return;
    window.requestAnimationFrame(() => {
      if (moveTriggerRef.current?.isConnected) moveTriggerRef.current.focus();
    });
  };

  useDialogFocus(dialogRef, onClose, searchRef, () => {
    if (!moveMenu) return false;
    closeMoveMenu(true);
    return true;
  });

  const index = useConversationIndex(true);
  const items = useMemo(() => conversationItems(index.data), [index.data]);
  const total = index.data?.pages[0]?.total ?? null;
  const serverSearch = useConversationSearch(debouncedQuery);
  const searchItems = useMemo(() => conversationItems(serverSearch.data), [serverSearch.data]);
  const immediateQuery = query.trim();
  const pending = immediateQuery !== debouncedQuery;
  const needle = (pending ? immediateQuery : debouncedQuery).toLowerCase();
  const localMatches = useMemo(() => {
    if (!needle) return items;
    return items.filter((conversation) => conversation.title.toLowerCase().includes(needle));
  }, [items, needle]);
  const sourceItems = useMemo(() => {
    if (!needle) return items;
    // While the debounce settles, show local title matches immediately. Once it
    // has settled, server results can match message content, so keep them
    // without title-filtering.
    if (pending) return localMatches;
    return mergeConversationSummaries(searchItems, localMatches);
  }, [items, localMatches, needle, pending, searchItems]);

  const folderRows = useMemo(() => listFolderPaths(db.folders), [db.folders]);
  const pathById = useMemo(
    () => new Map(folderRows.map((row) => [row.folder.id, row.fullPath])),
    [folderRows],
  );
  const folderCounts = useMemo(
    () => countAssignedConversations(db.folders, db.conversationFolders),
    [db.folders, db.conversationFolders],
  );
  const noteCounts = useMemo(() => countByConversationId(db.notes), [db.notes]);
  const bookmarkCounts = useMemo(() => countByConversationId(db.bookmarks), [db.bookmarks]);
  const starredCount = useMemo(
    () => items.filter((conversation) => conversation.isStarred).length,
    [items],
  );
  const unfiledCount = useMemo(
    () => items.filter((conversation) => !db.conversationFolders[conversation.id]).length,
    [items, db.conversationFolders],
  );

  useEffect(() => {
    if (!settings.features.notes) setNotesOnly(false);
  }, [settings.features.notes]);

  useEffect(() => {
    if (settings.features.sidebar) return;
    onClose();
  }, [onClose, settings.features.sidebar]);

  useEffect(() => {
    if (!settings.features.bookmarks) setBookmarksOnly(false);
  }, [settings.features.bookmarks]);

  useEffect(() => {
    if (settings.features.bulk) return;
    bulkHandleRef.current?.stop();
    bulkHandleRef.current = null;
    setBulkProgress(null);
    setBulkAction(null);
    setSelecting(false);
    setSelectedIds(new Set());
    setBulkConfirm(false);
  }, [settings.features.bulk]);

  useEffect(() => {
    if (typeof scope === 'object' && !db.folders[scope.folderId]) setScope('all');
  }, [db.folders, scope]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const selectedFolderIds = useMemo(
    () => (typeof scope === 'object' ? folderDescendantIds(db.folders, scope.folderId) : null),
    [db.folders, scope],
  );

  const filtered = useMemo(() => {
    return sourceItems.filter((conversation) => {
      const assigned = db.conversationFolders[conversation.id] ?? null;
      if (scope === 'starred' && !conversation.isStarred) return false;
      if (scope === 'unfiled' && assigned !== null) return false;
      if (typeof scope === 'object') {
        if (assigned === null || selectedFolderIds?.has(assigned) !== true) return false;
      }
      if (notesOnly && !noteCounts.has(conversation.id)) return false;
      if (bookmarksOnly && !bookmarkCounts.has(conversation.id)) return false;
      return true;
    });
  }, [
    bookmarkCounts,
    bookmarksOnly,
    db.conversationFolders,
    noteCounts,
    notesOnly,
    scope,
    selectedFolderIds,
    sourceItems,
  ]);

  const groups = useMemo(
    () => groupByTimeBucket(filtered, (conversation) => conversation.updateTime),
    [filtered],
  );

  // A scope or filter change makes a hidden selection dangerous, because the
  // bulk bar would act on chats the user can no longer see.
  useEffect(() => {
    bulkHandleRef.current?.stop();
    bulkHandleRef.current = null;
    setBulkProgress(null);
    setBulkAction(null);
    setMoveMenu(null);
    setSelecting(false);
    setSelectedIds(new Set());
    setBulkConfirm(false);
  }, [scope, notesOnly, bookmarksOnly, immediateQuery]);

  useEffect(() => {
    setSelectedIds((current) => {
      if (current.size === 0) return current;
      const visible = new Set(filtered.map((conversation) => conversation.id));
      const next = new Set([...current].filter((id) => visible.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [filtered]);

  const loading = pending || (debouncedQuery ? serverSearch.isPending : index.isPending);
  const error = debouncedQuery ? serverSearch.error : index.error;
  const hasNextPage = debouncedQuery ? serverSearch.hasNextPage : index.hasNextPage;
  const isFetchingNextPage = debouncedQuery
    ? serverSearch.isFetchingNextPage
    : index.isFetchingNextPage;

  const loadMore = () => {
    if (debouncedQuery) void serverSearch.fetchNextPage();
    else void index.fetchNextPage();
  };
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMoreRef.current();
      },
      { rootMargin: '240px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage]);

  const retry = () => {
    if (debouncedQuery) void serverSearch.refetch();
    else void index.refetch();
  };

  const patch = useConversationPatch();
  const deleteChat = useConversationDelete();

  const exitSelection = () => {
    bulkHandleRef.current?.stop();
    bulkHandleRef.current = null;
    setBulkProgress(null);
    setBulkAction(null);
    setSelecting(false);
    setSelectedIds(new Set());
    setBulkConfirm(false);
  };

  const toggleSelectMode = () => {
    if (selecting) exitSelection();
    else setSelecting(true);
  };

  const toggleSelected = (id: string, checked: boolean) => {
    if (!settings.features.bulk || bulkBusy) return;
    setBulkConfirm(false);
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
    if (checked) setSelecting(true);
  };

  const moveConversations = async (ids: string[], folderId: string | null) => {
    if (ids.length === 0) return;
    const results = await Promise.allSettled(
      ids.map((conversationId) =>
        dispatchAndCommit({ kind: 'conversation/move', conversationId, folderId }),
      ),
    );
    const failed = results.filter((result) => result.status === 'rejected').length;
    setNotice(
      failed > 0
        ? { text: t('board.moveFailed'), error: true }
        : { text: t('board.moved', { count: ids.length }), error: false },
    );
    exitSelection();
    setDropTarget(null);
  };

  const openMoveMenu = (conversationId: string, anchor: HTMLElement) => {
    if (moveMenu?.conversationId === conversationId) {
      setMoveMenu(null);
      return;
    }

    moveTriggerRef.current = anchor;
    setMoveMenu(computeMoveMenuPosition(conversationId, anchor));
  };

  const chooseMoveTarget = (folderId: string | null) => {
    if (!moveMenu) return;
    const conversationId = moveMenu.conversationId;
    closeMoveMenu(true);
    if ((db.conversationFolders[conversationId] ?? null) === folderId) return;
    void moveConversations([conversationId], folderId);
  };

  const executeBulkItem = async (action: BulkActionKind, id: string) => {
    if (action === 'star') {
      await patch.mutateAsync({ id, patch: { isStarred: true } });
    } else if (action === 'unstar') {
      await patch.mutateAsync({ id, patch: { isStarred: false } });
    } else if (action === 'archive') {
      await patch.mutateAsync({ id, patch: { isArchived: true } });
    } else {
      await deleteChat.mutateAsync(id);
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
    } else {
      exitSelection();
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

  const bulkStar = (isStarred: boolean) => {
    runBulkAction(isStarred ? 'star' : 'unstar');
  };

  const bulkArchive = () => {
    runBulkAction('archive');
  };

  const bulkMove = async () => {
    if (selectedIds.size === 0 || !bulkMoveTarget || bulkBusy) return;
    const target = bulkMoveTarget === 'unfiled' ? null : bulkMoveTarget;
    await moveConversations([...selectedIds], target);
    setBulkMoveTarget('');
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

  const openConversation = (id: string) => {
    onClose();
    if (id === currentConversationId) return;
    window.location.assign(`/c/${id}`);
  };

  const startDrag = (event: DragEvent<HTMLElement>, id: string) => {
    const ids = selectedIds.has(id) ? [...selectedIds] : [id];
    writeDraggedIds(event.dataTransfer, id, ids);
    setDraggingIds(new Set(ids));
  };

  const endDrag = () => {
    setDraggingIds(new Set());
    setDropTarget(null);
  };

  const dragOverTarget = (event: DragEvent<HTMLElement>, target: string) => {
    if (!hasDraggedConversationIds(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(target);
  };

  const dragLeaveTarget = (event: DragEvent<HTMLElement>, target: string) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTarget((current) => (current === target ? null : current));
  };

  const dropOnTarget = (event: DragEvent<HTMLElement>, folderId: string | null) => {
    event.preventDefault();
    const ids = readDraggedIds(event.dataTransfer);
    setDropTarget(null);
    setDraggingIds(new Set());
    void moveConversations(ids, folderId);
  };

  const scopeTitle =
    scope === 'all'
      ? t('sidebar.allChats')
      : scope === 'starred'
        ? t('board.starred')
        : scope === 'unfiled'
          ? t('sidebar.unfiled')
          : (pathById.get(scope.folderId) ??
            db.folders[scope.folderId]?.name ??
            t('sidebar.unfiled'));

  const hasActiveFilters = immediateQuery.length > 0 || notesOnly || bookmarksOnly;
  const clearFilters = () => {
    setQuery('');
    setNotesOnly(false);
    setBookmarksOnly(false);
  };

  return (
    <div
      className="ax-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ax-board"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ax-board-title"
      >
        <header className="ax-board__header">
          <div className="ax-board__brand">
            <AnexoMark size={26} />
            <h2 id="ax-board-title" className="ax-board__title">
              {t('board.title')}
            </h2>
          </div>
          <div className="ax-board__search">
            <Search className="ax-board__search-icon" size={15} />
            <input
              ref={searchRef}
              className="ax-input ax-board__search-input"
              value={query}
              placeholder={t('board.search')}
              aria-label={t('board.search')}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {serverSearch.isFetching && debouncedQuery ? (
            <span className="ax-board__search-status">{t('board.searching')}</span>
          ) : null}
          <span className="ax-spacer" />
          <button
            type="button"
            className="ax-board-chip ax-board-ai-toggle"
            data-active={aiOpen}
            aria-pressed={aiOpen}
            onClick={() => setAiOpen((value) => !value)}
          >
            <Sparkles size={14} />
            {t('boardAi.title')}
          </button>
          <button
            type="button"
            className="ax-icon-btn"
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className="ax-board__body">
          <SessionBoardRail
            scope={scope}
            total={total}
            starredCount={starredCount}
            unfiledCount={unfiledCount}
            folderRows={folderRows}
            folderCounts={folderCounts}
            dropTarget={dropTarget}
            onSelectScope={setScope}
            onDragOverTarget={dragOverTarget}
            onDragLeaveTarget={dragLeaveTarget}
            onDropOnTarget={dropOnTarget}
          />

          <main className="ax-board__main">
            <div className="ax-board-main__toolbar">
              <div className="ax-board-main__scope">
                <h3 className="ax-board-main__title" title={scopeTitle}>
                  {scopeTitle}
                </h3>
                <span className="ax-badge">{filtered.length}</span>
              </div>
              <div className="ax-board-main__filters">
                {settings.features.notes ? (
                  <button
                    type="button"
                    className="ax-board-chip"
                    data-active={notesOnly}
                    aria-pressed={notesOnly}
                    onClick={() => setNotesOnly((value) => !value)}
                  >
                    <StickyNote size={13} />
                    {t('board.notes')}
                  </button>
                ) : null}
                {settings.features.bookmarks ? (
                  <button
                    type="button"
                    className="ax-board-chip"
                    data-active={bookmarksOnly}
                    aria-pressed={bookmarksOnly}
                    onClick={() => setBookmarksOnly((value) => !value)}
                  >
                    <Bookmark size={13} />
                    {t('board.bookmarks')}
                  </button>
                ) : null}
                {hasActiveFilters ? (
                  <button type="button" className="ax-board-clear" onClick={clearFilters}>
                    {t('board.clearFilters')}
                  </button>
                ) : null}
                {settings.features.bulk ? (
                  <button
                    type="button"
                    className="ax-icon-btn ax-board-main__select"
                    title={selecting ? t('sidebar.cancelSelect') : t('sidebar.select')}
                    aria-label={selecting ? t('sidebar.cancelSelect') : t('sidebar.select')}
                    aria-pressed={selecting}
                    onClick={toggleSelectMode}
                  >
                    {selecting ? <CheckSquare size={15} /> : <Square size={15} />}
                  </button>
                ) : null}
              </div>
            </div>

            {notice ? (
              <div className="ax-board__notice" data-error={notice.error}>
                {notice.text}
              </div>
            ) : null}

            {immediateQuery ? (
              <div className="ax-board__search-note">
                {t('sidebar.searchResults', { query: immediateQuery })}
              </div>
            ) : null}

            {loading && filtered.length === 0 ? (
              <div className="ax-board-grid" aria-label={t('sidebar.loading')}>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <div key={index} className="ax-board-skeleton" />
                ))}
              </div>
            ) : null}

            {error && filtered.length === 0 ? (
              <div className="ax-board-state">
                <div className="ax-empty">{errorMessage(error)}</div>
                <button type="button" className="ax-btn" onClick={retry}>
                  {t('sidebar.retry')}
                </button>
              </div>
            ) : null}

            {!loading && !error && filtered.length === 0 ? (
              <div className="ax-board-empty ax-empty">
                <strong>{t('board.empty')}</strong>
                <span>{t('board.emptyHint')}</span>
              </div>
            ) : null}

            {groups.map((group) => (
              <section key={group.bucket} className="ax-board-group">
                <h3 className="ax-board-group__title">{t(TIME_KEYS[group.bucket])}</h3>
                <div className="ax-board-grid">
                  {group.items.map((conversation) => {
                    const assignedId = db.conversationFolders[conversation.id] ?? null;
                    const folder = assignedId ? (db.folders[assignedId] ?? null) : null;
                    return (
                      <SessionBoardCard
                        key={conversation.id}
                        conversation={conversation}
                        folder={folder}
                        folderPath={folder ? (pathById.get(folder.id) ?? null) : null}
                        noteCount={
                          settings.features.notes ? (noteCounts.get(conversation.id) ?? 0) : 0
                        }
                        bookmarkCount={
                          settings.features.bookmarks
                            ? (bookmarkCounts.get(conversation.id) ?? 0)
                            : 0
                        }
                        selected={selectedIds.has(conversation.id)}
                        selecting={selectionActive}
                        selectionEnabled={settings.features.bulk}
                        menuOpen={moveMenu?.conversationId === conversation.id}
                        dragging={draggingIds.has(conversation.id)}
                        onToggleSelected={(checked) => toggleSelected(conversation.id, checked)}
                        onToggleStar={() =>
                          patch.mutate({
                            id: conversation.id,
                            patch: { isStarred: !conversation.isStarred },
                          })
                        }
                        onOpen={() => openConversation(conversation.id)}
                        onOpenMoveMenu={(anchor) => openMoveMenu(conversation.id, anchor)}
                        onDragStart={(event) => startDrag(event, conversation.id)}
                        onDragEnd={endDrag}
                      />
                    );
                  })}
                </div>
              </section>
            ))}

            {hasNextPage ? (
              <div ref={sentinelRef} className="ax-conv-sentinel">
                {isFetchingNextPage ? t('sidebar.loading') : null}
              </div>
            ) : null}

            {error && filtered.length > 0 ? (
              <button type="button" className="ax-btn" onClick={retry}>
                {t('sidebar.retry')}
              </button>
            ) : null}

            {selectionActive ? (
              <div className="ax-board-bulk">
                <div className="ax-board-bulk__summary">
                  <span>{t('sidebar.selectedCount', { count: selectedIds.size })}</span>
                  {bulkConfirm ? (
                    <span className="ax-board-bulk__confirm">
                      {t('board.confirmDelete', { count: selectedIds.size })}
                    </span>
                  ) : null}
                  <button type="button" className="ax-board-clear" onClick={exitSelection}>
                    {t('common.cancel')}
                  </button>
                </div>
                <div className="ax-board-bulk__actions">
                  <select
                    className="ax-select"
                    value={bulkMoveTarget}
                    disabled={bulkBusy}
                    aria-label={t('sidebar.moveTo')}
                    onChange={(event) => {
                      setBulkMoveTarget(event.target.value);
                      setBulkConfirm(false);
                    }}
                  >
                    <option value="" disabled>
                      {t('sidebar.moveTo')}
                    </option>
                    <option value="unfiled">{t('sidebar.moveToUnfiled')}</option>
                    {folderRows.map(({ folder, fullPath }) => (
                      <option key={folder.id} value={folder.id}>
                        {fullPath}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="ax-btn"
                    disabled={selectedIds.size === 0 || !bulkMoveTarget || bulkBusy}
                    onClick={() => void bulkMove()}
                  >
                    {t('sidebar.bulkMove')}
                  </button>
                  <button
                    type="button"
                    className="ax-btn"
                    disabled={selectedIds.size === 0 || bulkBusy}
                    onClick={() => bulkStar(true)}
                  >
                    {t('sidebar.bulkStar')}
                  </button>
                  <button
                    type="button"
                    className="ax-btn"
                    disabled={selectedIds.size === 0 || bulkBusy}
                    onClick={() => bulkStar(false)}
                  >
                    {t('sidebar.bulkUnstar')}
                  </button>
                  <button
                    type="button"
                    className="ax-btn"
                    disabled={selectedIds.size === 0 || bulkBusy}
                    onClick={bulkArchive}
                  >
                    {t('sidebar.bulkArchive')}
                  </button>
                  <button
                    type="button"
                    className={`ax-btn${bulkConfirm ? ' ax-btn--danger' : ''}`}
                    disabled={selectedIds.size === 0 || bulkBusy}
                    onClick={bulkDelete}
                  >
                    {bulkBusy && bulkAction === 'delete'
                      ? t('sidebar.bulkDeleting')
                      : bulkConfirm
                        ? t('common.confirm')
                        : t('sidebar.bulkDelete')}
                  </button>
                </div>
                {bulkProgress ? (
                  <div className="ax-bulk-bar__notice" role="status" aria-live="polite">
                    <div>
                      {bulkProgress.status === 'running'
                        ? t('sidebar.bulkRunning', {
                            completed: bulkProgress.completed,
                            total: bulkProgress.total,
                          })
                        : bulkProgress.status === 'paused' &&
                            bulkProgress.pausedReason === 'rate_limit'
                          ? t('sidebar.bulkPausedRateLimit', {
                              completed: bulkProgress.completed,
                              total: bulkProgress.total,
                            })
                          : bulkProgress.status === 'stopped'
                            ? t('sidebar.bulkStopped', {
                                completed: bulkProgress.completed,
                                total: bulkProgress.total,
                              })
                            : bulkAction === 'delete'
                              ? t('sidebar.bulkDeleteFailed', {
                                  count: bulkProgress.failedIds.length,
                                })
                              : t('sidebar.bulkFailed', {
                                  count: bulkProgress.failedIds.length,
                                })}
                    </div>
                    {bulkBusy || bulkProgress.failedIds.length > 0 ? (
                      <div className="ax-board-bulk__actions" style={{ marginTop: 4 }}>
                        {bulkProgress.status === 'paused' ? (
                          <button
                            type="button"
                            className="ax-btn ax-btn--primary"
                            onClick={() => bulkHandleRef.current?.resume()}
                          >
                            {t('sidebar.bulkResume')}
                          </button>
                        ) : null}
                        {bulkBusy ? (
                          <button
                            type="button"
                            className="ax-btn"
                            onClick={() => bulkHandleRef.current?.stop()}
                          >
                            {t('common.stop')}
                          </button>
                        ) : null}
                        {!bulkBusy && bulkProgress.failedIds.length > 0 ? (
                          <button type="button" className="ax-btn" onClick={retryBulkFailed}>
                            {t('sidebar.bulkRetryFailed', { count: bulkProgress.failedIds.length })}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </main>

          {aiOpen ? (
            <SessionAiDrawer
              conversations={filtered}
              scopeLabel={scopeTitle}
              onPatchConversation={(id, patchBody) => patch.mutateAsync({ id, patch: patchBody })}
              onDeleteConversation={async (id) => {
                await deleteChat.mutateAsync(id);
              }}
              onClose={() => setAiOpen(false)}
            />
          ) : null}
        </div>

        {moveMenu ? (
          <SessionMoveMenu
            key={moveMenu.conversationId}
            top={moveMenu.top}
            left={moveMenu.left}
            up={moveMenu.up}
            maxHeight={moveMenu.maxHeight}
            folders={folderRows}
            currentFolderId={db.conversationFolders[moveMenu.conversationId] ?? null}
            onChoose={chooseMoveTarget}
            onClose={() => closeMoveMenu(false)}
          />
        ) : null}
      </div>
    </div>
  );
}
