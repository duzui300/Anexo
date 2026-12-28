import type { DragEvent, RefObject } from 'react';
import { buildConversationPath } from '@/chatgpt/origin';
import type { AnexoDb } from '@/data/schema';
import type { BoardScope, DerivedBoardView } from '@/domain/session-board';
import type { BulkActionBarProps } from '@/features/conversations/BulkActionBar';
import { formatConversationError } from '@/features/conversations/format-conversation-error';
import { useBoundedAutoPagination } from '@/features/conversations/use-bounded-auto-pagination';
import type { useBulkConversationActions } from '@/features/conversations/use-bulk-conversation-actions';
import type { useConversationFeed } from '@/features/conversations/use-conversation-feed';
import { t } from '@/i18n';
import type { ConversationSummary, ProjectSummary } from '@/types/chatgpt';
import { useInfiniteScrollSentinel } from '@/ui/use-infinite-scroll-sentinel';
import { TIME_KEYS } from '../sidebar/ConversationSection';
import { SessionBoardCard } from './SessionBoardCard';
import type { SessionBoardRailProps } from './SessionBoardRail';
import type { useSessionBoardDnd } from './use-session-board-dnd';

export type BoardBulkState = ReturnType<typeof useBulkConversationActions>;
export type BoardFeedState = ReturnType<typeof useConversationFeed>;
export type BoardDndState = ReturnType<typeof useSessionBoardDnd>;

export function useBoardPagination(
  feed: BoardFeedState,
  matchCount: number,
  hasClientFilter: boolean,
  resetKey: string,
) {
  const pagination = useBoundedAutoPagination({
    enabled: true,
    hasFilter: hasClientFilter,
    matchCount,
    loadedCount: feed.sourceItems.length,
    hasNextPage: feed.hasNextPage,
    isFetchingNextPage: feed.isFetchingNextPage,
    loading: feed.loading,
    error: feed.error,
    resetKey,
    onLoadMore: feed.loadMore,
    onRetry: feed.retry,
  });
  const sentinelRef = useInfiniteScrollSentinel({
    enabled: pagination.sentinelEnabled,
    busy: feed.isFetchingNextPage,
    triggerKey: feed.sourceItems.length,
    onLoadMore: pagination.onSentinelLoadMore,
  });
  return { ...pagination, sentinelRef };
}

export function buildBoardRailProps(
  scope: BoardScope,
  total: number | null,
  view: DerivedBoardView,
  projects: ProjectSummary[],
  dnd: BoardDndState,
  onSelectScope: (scope: BoardScope) => void,
): SessionBoardRailProps {
  return {
    scope,
    total,
    starredCount: view.starredCount,
    unfiledCount: view.unfiledCount,
    folderRows: view.folderRows,
    folderCounts: view.folderCounts,
    projects,
    projectCounts: view.projectCounts,
    dropTarget: dnd.dropTarget,
    onSelectScope,
    onDragOverTarget: dnd.dragOverTarget,
    onDragLeaveTarget: dnd.dragLeaveTarget,
    onDropOnTarget: dnd.dropOnTarget,
  };
}

export function openBoardConversation(
  id: string,
  currentConversationId: string | null,
  onClose: () => void,
  onError: (message: string) => void,
): void {
  if (id === currentConversationId) {
    onClose();
    return;
  }
  try {
    const targetPath = buildConversationPath(id);
    onClose();
    window.location.assign(targetPath);
  } catch (pathError) {
    onError(pathError instanceof Error ? pathError.message : String(pathError));
  }
}

export function buildBoardBulkBarProps(
  bulk: BoardBulkState,
  folderOptions: { value: string; label: string }[],
  exportEnabled: boolean,
): BulkActionBarProps {
  return {
    variant: 'board',
    selectedCount: bulk.selectedIds.size,
    exportEnabled,
    folderOptions,
    moveTarget: bulk.bulkMoveTarget,
    confirmDelete: bulk.bulkConfirm,
    progress: bulk.bulkProgress,
    action: bulk.bulkAction,
    busy: bulk.bulkBusy,
    exportNotice: bulk.bulkExportNotice,
    exportFetchedCount: bulk.bulkExportFetchedCount,
    onCancel: bulk.exitSelection,
    onMoveTargetChange: (target) => {
      bulk.setBulkMoveTarget(target);
      bulk.setBulkConfirm(false);
    },
    onMove: () => void bulk.bulkMove(),
    onStar: bulk.bulkStar,
    onArchive: bulk.bulkArchive,
    onDelete: bulk.bulkDelete,
    onExportZip: bulk.bulkExportZip,
    onExportPdf: bulk.bulkExportPdf,
    onResume: bulk.resumeBulk,
    onStop: bulk.stopBulk,
    onRetryFailed: bulk.retryBulkFailed,
    onExportFetched: bulk.exportBulkFetched,
  };
}

export interface SessionBoardGridFeed {
  sourceItems: readonly ConversationSummary[];
  total: number | null;
  searchTotal: number | null;
  immediateQuery: string;
  loading: boolean;
  error: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
}

export interface SessionBoardGridPagination {
  autoPaused: boolean;
  sentinelRef: RefObject<HTMLDivElement | null>;
  loadMoreManual: () => void;
  retryManual: () => void;
}

export interface SessionBoardGridDnd {
  draggingIds: ReadonlySet<string>;
  startDrag: (event: DragEvent<HTMLElement>, id: string) => void;
  endDrag: () => void;
}

export interface SessionBoardGridSelection {
  selectionActive: boolean;
  selectedIds: ReadonlySet<string>;
  toggleSelected: (id: string, checked: boolean) => void;
}

export interface SessionBoardGridProps {
  view: DerivedBoardView;
  feed: SessionBoardGridFeed;
  pagination: SessionBoardGridPagination;
  hasClientFilter: boolean;
  db: Pick<AnexoDb, 'folders' | 'conversationFolders'>;
  features: { notes: boolean; bookmarks: boolean; bulk: boolean };
  selection: SessionBoardGridSelection;
  dnd: SessionBoardGridDnd;
  moveMenuConversationId: string | null;
  onToggleStar: (conversation: ConversationSummary) => void;
  onOpenConversation: (id: string) => void;
  onOpenMoveMenu: (id: string, anchor: HTMLElement) => void;
}

export function SessionBoardGrid({
  view,
  feed,
  pagination,
  hasClientFilter,
  db,
  features,
  selection,
  dnd,
  moveMenuConversationId,
  onToggleStar,
  onOpenConversation,
  onOpenMoveMenu,
}: SessionBoardGridProps) {
  const { sentinelRef } = pagination;
  const { loading, error, hasNextPage, isFetchingNextPage } = feed;
  const loadedCount = feed.sourceItems.length;
  const sourceTotal = feed.immediateQuery ? feed.searchTotal : feed.total;
  const visibleCount = view.filtered.length;

  return (
    <>
      {hasNextPage && hasClientFilter && visibleCount > 0 ? (
        <div className="ax-board__partial-note">
          {sourceTotal !== null
            ? t('sidebar.partialLoadedNoteWithTotal', {
                loaded: loadedCount,
                total: sourceTotal,
              })
            : t('sidebar.partialLoadedNote', { loaded: loadedCount })}
        </div>
      ) : null}

      {loading && visibleCount === 0 ? (
        <div className="ax-board-grid" aria-label={t('sidebar.loading')}>
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div key={index} className="ax-board-skeleton" />
          ))}
        </div>
      ) : null}

      {error && visibleCount === 0 ? (
        <div className="ax-board-state">
          <div className="ax-empty">{formatConversationError(error)}</div>
          <button type="button" className="ax-btn" onClick={pagination.retryManual}>
            {t('sidebar.retry')}
          </button>
        </div>
      ) : null}

      {!loading && !error && visibleCount === 0 ? (
        hasNextPage ? (
          <div className="ax-board-empty ax-empty ax-conv-partial-empty">
            <strong>{isFetchingNextPage ? t('sidebar.loading') : t('board.partialEmpty')}</strong>
            <span>
              {sourceTotal !== null
                ? t('sidebar.loadedOfTotal', {
                    loaded: loadedCount,
                    total: sourceTotal,
                  })
                : t('sidebar.loadedCount', { loaded: loadedCount })}
            </span>
            {pagination.autoPaused && !isFetchingNextPage ? (
              <span>{t('sidebar.autoLoadPaused')}</span>
            ) : null}
            {!isFetchingNextPage ? (
              <button
                type="button"
                className="ax-btn ax-conv-load-more"
                onClick={pagination.loadMoreManual}
              >
                {t('sidebar.loadMore')}
              </button>
            ) : null}
          </div>
        ) : (
          <div className="ax-board-empty ax-empty">
            <strong>{t('board.empty')}</strong>
            <span>{t('board.emptyHint')}</span>
          </div>
        )
      ) : null}

      {view.groups.map((group) => (
        <section key={group.bucket} className="ax-board-group">
          <h3 className="ax-board-group__title">{t(TIME_KEYS[group.bucket])}</h3>
          <div className="ax-board-grid">
            {group.items.map((conversation) => {
              const assignedId = db.conversationFolders[conversation.id] ?? null;
              const folder = assignedId ? (db.folders[assignedId] ?? null) : null;
              const projectName = conversation.gizmoId
                ? (view.projectsById.get(conversation.gizmoId)?.name ?? null)
                : null;
              return (
                <SessionBoardCard
                  key={conversation.id}
                  conversation={conversation}
                  folder={folder}
                  folderPath={folder ? (view.pathById.get(folder.id) ?? null) : null}
                  projectName={projectName}
                  noteCount={features.notes ? (view.noteCounts.get(conversation.id) ?? 0) : 0}
                  bookmarkCount={
                    features.bookmarks ? (view.bookmarkCounts.get(conversation.id) ?? 0) : 0
                  }
                  selected={selection.selectedIds.has(conversation.id)}
                  selecting={selection.selectionActive}
                  selectionEnabled={features.bulk}
                  menuOpen={moveMenuConversationId === conversation.id}
                  dragging={dnd.draggingIds.has(conversation.id)}
                  onToggleSelected={(checked) => selection.toggleSelected(conversation.id, checked)}
                  onToggleStar={() => onToggleStar(conversation)}
                  onOpen={() => onOpenConversation(conversation.id)}
                  onOpenMoveMenu={(anchor) => onOpenMoveMenu(conversation.id, anchor)}
                  onDragStart={(event) => dnd.startDrag(event, conversation.id)}
                  onDragEnd={dnd.endDrag}
                />
              );
            })}
          </div>
        </section>
      ))}

      {hasNextPage ? (
        <div ref={sentinelRef} className="ax-conv-sentinel">
          {isFetchingNextPage ? (
            t('sidebar.loading')
          ) : !error && visibleCount > 0 ? (
            <>
              {pagination.autoPaused ? <span>{t('sidebar.autoLoadPaused')}</span> : null}
              <button
                type="button"
                className="ax-btn ax-conv-load-more"
                onClick={pagination.loadMoreManual}
              >
                {t('sidebar.loadMore')}
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {error && visibleCount > 0 ? (
        <button type="button" className="ax-btn" onClick={pagination.retryManual}>
          {t('sidebar.retry')}
        </button>
      ) : null}
    </>
  );
}
