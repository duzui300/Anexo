import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import { deriveBoardView, type BoardScope } from '@/domain/session-board';
import { BulkActionBar } from '@/features/conversations/BulkActionBar';
import {
  useConversationDelete,
  useConversationPatch,
  useProjects,
} from '@/features/conversations/hooks';
import { useBulkConversationActions } from '@/features/conversations/use-bulk-conversation-actions';
import { useConversationFeed } from '@/features/conversations/use-conversation-feed';
import { t } from '@/i18n';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { SessionAiDrawer } from './SessionAiDrawer';
import {
  buildBoardBulkBarProps,
  buildBoardRailProps,
  openBoardConversation,
  SessionBoardGrid,
  useBoardPagination,
} from './SessionBoardGrid';
import { SessionBoardRail } from './SessionBoardRail';
import {
  getBoardScopeLabels,
  SessionBoardHeader,
  SessionBoardToolbar,
} from './SessionBoardToolbar';
import { SessionMoveMenu } from './SessionMoveMenu';
import { useSessionBoardDnd } from './use-session-board-dnd';
import { useSessionMoveMenu } from './use-session-move-menu';

export function SessionBoard({ onClose }: { onClose: () => void }) {
  const db = useDbStore((state) => state.db);
  const settings = useSettings();
  const currentConversationId = useCurrentConversationId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const clearDropTargetRef = useRef<() => void>(() => {});
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<BoardScope>('all');
  const [notesOnly, setNotesOnly] = useState(false);
  const [bookmarksOnly, setBookmarksOnly] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  const feed = useConversationFeed({ query, enabled: true, debounceMode: 'immediate' });
  const patch = useConversationPatch();
  const deleteChat = useConversationDelete();
  const projectsQuery = useProjects(true);
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const view = useMemo(
    () =>
      deriveBoardView({
        items: feed.items,
        sourceItems: feed.sourceItems,
        projects,
        db,
        scope,
        notesOnly,
        bookmarksOnly,
        labels: getBoardScopeLabels(),
      }),
    [db, feed.items, feed.sourceItems, projects, scope, notesOnly, bookmarksOnly],
  );
  const resetKey = JSON.stringify([scope, notesOnly, bookmarksOnly, feed.immediateQuery]);
  const hasClientFilter = scope !== 'all' || notesOnly || bookmarksOnly;
  const pagination = useBoardPagination(feed, view.filtered.length, hasClientFilter, resetKey);
  const validFolderIds = useMemo(() => Object.keys(db.folders), [db.folders]);
  const bulk = useBulkConversationActions({
    enabled: settings.features.bulk,
    resetKey,
    visibleIds: view.visibleIds,
    validFolderIds,
    initialMoveTarget: '',
    autoEnterSelection: true,
    exitOnComplete: true,
    awaitMove: true,
    resetMoveTargetAfterMove: true,
    onMoveComplete: ({ count, failed }) => {
      setNotice({
        text: failed > 0 ? t('board.moveFailed') : t('board.moved', { count }),
        error: failed > 0,
      });
      clearDropTargetRef.current();
    },
    patchConversation: (input) => patch.mutateAsync(input),
    deleteConversation: (input) => deleteChat.mutateAsync(input),
  });
  const hasBulkRunState = bulk.bulkBusy || bulk.bulkProgress !== null || bulk.bulkAction !== null;
  const dndSelectedIds = useMemo(
    () => (hasBulkRunState ? new Set<string>() : bulk.selectedIds),
    [hasBulkRunState, bulk.selectedIds],
  );
  const dnd = useSessionBoardDnd({
    selectedIds: dndSelectedIds,
    onMoveConversations: (ids, folderId) => {
      const clearSelection =
        !hasBulkRunState &&
        bulk.selectedIds.size > 0 &&
        ids.length === bulk.selectedIds.size &&
        ids.every((id) => bulk.selectedIds.has(id));
      return bulk.moveConversations(ids, folderId, { clearSelection });
    },
  });
  clearDropTargetRef.current = dnd.clearDropTarget;
  const { moveMenu, openMoveMenu, closeMoveMenu, chooseMoveTarget } = useSessionMoveMenu({
    resetKey,
    conversationFolders: db.conversationFolders,
    onMoveConversation: (id, folderId) =>
      bulk.moveConversations([id], folderId, { clearSelection: false }),
  });
  useDialogFocus(dialogRef, onClose, searchRef, () => {
    if (moveMenu) {
      closeMoveMenu(true);
      return true;
    }
    if (aiOpen) {
      setAiOpen(false);
      return true;
    }
    return bulk.bulkBusy;
  });
  useEffect(() => {
    if (!settings.features.notes) setNotesOnly(false);
  }, [settings.features.notes]);
  useEffect(() => {
    if (!settings.features.sidebar) onClose();
  }, [onClose, settings.features.sidebar]);
  useEffect(() => {
    if (!settings.features.bookmarks) setBookmarksOnly(false);
  }, [settings.features.bookmarks]);
  useEffect(() => {
    if (typeof scope !== 'object') return;
    if ('folderId' in scope && !db.folders[scope.folderId]) setScope('all');
    if ('projectId' in scope && projects.length > 0 && !view.projectsById.has(scope.projectId))
      setScope('all');
  }, [db.folders, projects.length, view.projectsById, scope]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const clearFilters = () => {
    setQuery('');
    setNotesOnly(false);
    setBookmarksOnly(false);
  };
  const handleBackdropMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && !bulk.bulkBusy) onClose();
  };
  return (
    <div className="ax-backdrop" onMouseDown={handleBackdropMouseDown}>
      <div
        ref={dialogRef}
        className="ax-board"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ax-board-title"
      >
        <SessionBoardHeader
          searchRef={searchRef}
          query={query}
          isSearching={feed.isSearching}
          aiOpen={aiOpen}
          closeDisabled={bulk.bulkBusy}
          onQueryChange={setQuery}
          onToggleAi={() => setAiOpen((value) => !value)}
          onClose={onClose}
        />
        <div className="ax-board__body">
          <SessionBoardRail
            {...buildBoardRailProps(scope, feed.total, view, projects, dnd, setScope)}
          />
          <main className="ax-board__main">
            <SessionBoardToolbar
              scopeTitle={view.scopeTitle}
              visibleCount={view.filtered.length}
              features={settings.features}
              notesOnly={notesOnly}
              bookmarksOnly={bookmarksOnly}
              hasActiveFilters={feed.immediateQuery.length > 0 || notesOnly || bookmarksOnly}
              selectionActive={bulk.selectionActive}
              notice={notice}
              searchQuery={feed.immediateQuery}
              onToggleNotesOnly={() => setNotesOnly((value) => !value)}
              onToggleBookmarksOnly={() => setBookmarksOnly((value) => !value)}
              onClearFilters={clearFilters}
              onToggleSelectMode={bulk.toggleSelectMode}
            />
            <SessionBoardGrid
              view={view}
              feed={feed}
              pagination={pagination}
              hasClientFilter={hasClientFilter}
              db={db}
              features={settings.features}
              selection={bulk}
              dnd={dnd}
              moveMenuConversationId={moveMenu?.conversationId ?? null}
              onToggleStar={(c) => patch.mutate({ id: c.id, patch: { isStarred: !c.isStarred } })}
              onOpenConversation={(id) =>
                openBoardConversation(id, currentConversationId, onClose, (text) =>
                  setNotice({ text, error: true }),
                )
              }
              onOpenMoveMenu={openMoveMenu}
            />
            {bulk.selectionActive ? (
              <BulkActionBar
                {...buildBoardBulkBarProps(bulk, view.bulkFolderOptions, settings.features.export)}
              />
            ) : null}
          </main>
          {aiOpen ? (
            <SessionAiDrawer
              conversations={view.filtered}
              scopeLabel={view.scopeTitle}
              onPatchConversation={(id, patchBody) => patch.mutateAsync({ id, patch: patchBody })}
              onDeleteConversation={(id) => deleteChat.mutateAsync(id).then(() => undefined)}
              onClose={() => setAiOpen(false)}
            />
          ) : null}
        </div>
        {moveMenu ? (
          <SessionMoveMenu
            key={moveMenu.conversationId}
            {...moveMenu}
            folders={view.folderRows}
            currentFolderId={db.conversationFolders[moveMenu.conversationId] ?? null}
            onChoose={chooseMoveTarget}
            onClose={() => closeMoveMenu(false)}
          />
        ) : null}
      </div>
    </div>
  );
}
