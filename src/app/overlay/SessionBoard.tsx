import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Bookmark, CheckSquare, Search, Sparkles, Square, StickyNote, X } from 'lucide-react';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import { countAssignedConversations, folderDescendantIds } from '@/domain/folder-tree';
import { countByConversationId, listFolderPaths } from '@/domain/session-board';
import { groupByTimeBucket } from '@/domain/time-buckets';
import { formatConversationError } from '@/features/conversations/format-conversation-error';
import {
  useConversationDelete,
  useConversationPatch,
  useProjects,
} from '@/features/conversations/hooks';
import { useBulkConversationActions } from '@/features/conversations/use-bulk-conversation-actions';
import { useConversationFeed } from '@/features/conversations/use-conversation-feed';
import { t } from '@/i18n';
import { useDbStore, useSettings } from '@/stores/db-store';
import { AnexoMark } from '@/ui/AnexoMark';
import { computeFloatingMenuPlacement } from '@/ui/floating-menu-placement';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { useInfiniteScrollSentinel } from '@/ui/use-infinite-scroll-sentinel';
import { TIME_KEYS } from '../sidebar/ConversationSection';
import { SessionAiDrawer } from './SessionAiDrawer';
import {
  SessionBoardCard,
  hasDraggedConversationIds,
  readDraggedIds,
  writeDraggedIds,
  type MoveMenuState,
} from './SessionBoardCard';
import { SessionBoardRail, type BoardScope } from './SessionBoardRail';
import { SessionMoveMenu } from './SessionMoveMenu';

export function SessionBoard({ onClose }: { onClose: () => void }) {
  const db = useDbStore((state) => state.db);
  const settings = useSettings();
  const currentConversationId = useCurrentConversationId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const moveTriggerRef = useRef<HTMLElement | null>(null);

  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<BoardScope>('all');
  const [notesOnly, setNotesOnly] = useState(false);
  const [bookmarksOnly, setBookmarksOnly] = useState(false);
  const [draggingIds, setDraggingIds] = useState<Set<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [moveMenu, setMoveMenu] = useState<MoveMenuState | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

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

  const {
    items,
    sourceItems,
    total,
    immediateQuery,
    loading,
    isSearching,
    error,
    hasNextPage,
    isFetchingNextPage,
    loadMore,
    retry,
  } = useConversationFeed({ query, enabled: true, debounceMode: 'immediate' });
  const sentinelRef = useInfiniteScrollSentinel({ enabled: hasNextPage, onLoadMore: loadMore });

  const patch = useConversationPatch();
  const deleteChat = useConversationDelete();
  const projectsQuery = useProjects(true);
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );
  const projectCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const conversation of items) {
      if (!conversation.gizmoId) continue;
      counts[conversation.gizmoId] = (counts[conversation.gizmoId] ?? 0) + 1;
    }
    return counts;
  }, [items]);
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

  const selectedFolderIds = useMemo(
    () =>
      typeof scope === 'object' && 'folderId' in scope
        ? folderDescendantIds(db.folders, scope.folderId)
        : null,
    [db.folders, scope],
  );

  const filtered = useMemo(() => {
    return sourceItems.filter((conversation) => {
      const assigned = db.conversationFolders[conversation.id] ?? null;
      if (scope === 'starred' && !conversation.isStarred) return false;
      if (scope === 'unfiled' && assigned !== null) return false;
      if (typeof scope === 'object') {
        if ('folderId' in scope) {
          if (assigned === null || selectedFolderIds?.has(assigned) !== true) return false;
        } else if (conversation.gizmoId !== scope.projectId) {
          return false;
        }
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

  const selectionResetKey = useMemo(
    () => JSON.stringify([scope, notesOnly, bookmarksOnly, immediateQuery]),
    [scope, notesOnly, bookmarksOnly, immediateQuery],
  );
  const visibleIds = useMemo(() => filtered.map((conversation) => conversation.id), [filtered]);

  const {
    selectionActive,
    selectedIds,
    bulkMoveTarget,
    setBulkMoveTarget,
    bulkConfirm,
    setBulkConfirm,
    bulkProgress,
    bulkAction,
    bulkBusy,
    bulkExportNotice,
    exitSelection,
    toggleSelectMode,
    toggleSelected,
    bulkStar,
    bulkArchive,
    bulkDelete,
    bulkExportZip,
    bulkExportPdf,
    moveConversations,
    bulkMove,
    retryBulkFailed,
    resumeBulk,
    stopBulk,
  } = useBulkConversationActions({
    enabled: settings.features.bulk,
    resetKey: selectionResetKey,
    visibleIds,
    initialMoveTarget: '',
    autoEnterSelection: true,
    exitOnComplete: true,
    awaitMove: true,
    resetMoveTargetAfterMove: true,
    onMoveComplete: ({ count, failed }) => {
      setNotice(
        failed > 0
          ? { text: t('board.moveFailed'), error: true }
          : { text: t('board.moved', { count }), error: false },
      );
      setDropTarget(null);
    },
    patchConversation: (input) => patch.mutateAsync(input),
    deleteConversation: (input) => deleteChat.mutateAsync(input),
  });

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
    if (typeof scope !== 'object') return;
    if ('folderId' in scope && !db.folders[scope.folderId]) setScope('all');
    if ('projectId' in scope && projects.length > 0 && !projectsById.has(scope.projectId)) {
      setScope('all');
    }
  }, [db.folders, projects.length, projectsById, scope]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const groups = useMemo(
    () => groupByTimeBucket(filtered, (conversation) => conversation.updateTime),
    [filtered],
  );

  useEffect(() => {
    setMoveMenu(null);
  }, [scope, notesOnly, bookmarksOnly, immediateQuery]);

  const openMoveMenu = (conversationId: string, anchor: HTMLElement) => {
    if (moveMenu?.conversationId === conversationId) {
      setMoveMenu(null);
      return;
    }

    moveTriggerRef.current = anchor;
    setMoveMenu({
      conversationId,
      ...computeFloatingMenuPlacement(
        anchor.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        { width: 280, flipThreshold: 260, maxHeightCap: 420, align: 'start' },
      ),
    });
  };

  const chooseMoveTarget = (folderId: string | null) => {
    if (!moveMenu) return;
    const conversationId = moveMenu.conversationId;
    closeMoveMenu(true);
    if ((db.conversationFolders[conversationId] ?? null) === folderId) return;
    void moveConversations([conversationId], folderId);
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
          : 'folderId' in scope
            ? (pathById.get(scope.folderId) ??
              db.folders[scope.folderId]?.name ??
              t('sidebar.unfiled'))
            : (projectsById.get(scope.projectId)?.name ?? t('board.projects'));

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
          {isSearching ? (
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
            projects={projects}
            projectCounts={projectCounts}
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
                    title={selectionActive ? t('sidebar.cancelSelect') : t('sidebar.select')}
                    aria-label={selectionActive ? t('sidebar.cancelSelect') : t('sidebar.select')}
                    aria-pressed={selectionActive}
                    onClick={toggleSelectMode}
                  >
                    {selectionActive ? <CheckSquare size={15} /> : <Square size={15} />}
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
                <div className="ax-empty">{formatConversationError(error)}</div>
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
                    const projectName = conversation.gizmoId
                      ? (projectsById.get(conversation.gizmoId)?.name ?? null)
                      : null;
                    return (
                      <SessionBoardCard
                        key={conversation.id}
                        conversation={conversation}
                        folder={folder}
                        folderPath={folder ? (pathById.get(folder.id) ?? null) : null}
                        projectName={projectName}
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
                  {settings.features.export ? (
                    <>
                      <button
                        type="button"
                        className="ax-btn ax-btn--primary"
                        disabled={selectedIds.size === 0 || bulkBusy}
                        onClick={bulkExportZip}
                      >
                        {bulkBusy && bulkAction === 'export-zip'
                          ? t('sidebar.bulkExporting')
                          : t('sidebar.bulkExport')}
                      </button>
                      <button
                        type="button"
                        className="ax-btn"
                        disabled={selectedIds.size === 0 || bulkBusy}
                        onClick={bulkExportPdf}
                      >
                        {bulkBusy && bulkAction === 'export-pdf'
                          ? t('sidebar.bulkExporting')
                          : t('sidebar.exportPdf')}
                      </button>
                    </>
                  ) : null}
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
                {bulkExportNotice ? (
                  <div className="ax-bulk-bar__notice" role="status" aria-live="polite">
                    {bulkExportNotice}
                  </div>
                ) : null}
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
                            onClick={resumeBulk}
                          >
                            {t('sidebar.bulkResume')}
                          </button>
                        ) : null}
                        {bulkBusy ? (
                          <button type="button" className="ax-btn" onClick={stopBulk}>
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
